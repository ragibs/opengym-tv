// opengym-tv: a hands-free TV screen that follows the workout running in openGym.
//
// It reads openGym's watch relay mailbox (GET /api/watch/box), where the openGym app leaves a
// snapshot of the running workout for paired watches. This server is paired like a watch, keeps
// the watch token on its own disk, and never sends anything back: it cannot change a workout.
//
// Screens (TVs) are paired from a phone: the TV shows a short code, the phone's /pair page takes
// that code plus a fresh openGym watch pairing code (Settings → Zepp OS watch → Pair a watch), so
// only someone signed in to openGym can add a screen.
//
// No dependencies: Node 22's own http, fetch and crypto.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { profile, loadFor, weekPlan, planEnabled, planStatus } from './plan.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const OPENGYM_URL = (process.env.OPENGYM_URL || '').replace(/\/+$/, '');
const DATA_DIR = process.env.DATA_DIR || '/data';
const STATE_FILE = path.join(DATA_DIR, 'tv.json');
const BOX_CACHE_MS = 1000;            // several screens polling share one read of the mailbox
const TV_CODE_TTL_MS = 15 * 60 * 1000;
const SCREEN_COOKIE = 'ogtv';
const COOKIE_MAX_AGE = 400 * 24 * 3600; // the longest a browser keeps a cookie
const SCREENS_MAX = 10;

if (!OPENGYM_URL) { console.error('OPENGYM_URL is not set (e.g. https://gym.example.com)'); process.exit(1); }

/* ---------- state on disk: the watch token and the paired screens (hashed) ---------- */
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
function loadState () {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return { token: typeof s.token === 'string' ? s.token : null, screens: Array.isArray(s.screens) ? s.screens : [] };
  } catch { return { token: null, screens: [] }; }
}
let state = loadState();
function saveState () {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE);
}

/* ---------- helpers ---------- */
function cookies (req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const cookieOf = (req, name) => { const c = cookies(req)[name]; return typeof c === 'string' && /^[A-Za-z0-9_-]{20,80}$/.test(c) ? c : null; };
const screenId = req => cookieOf(req, SCREEN_COOKIE);
const isPaired = id => !!id && state.screens.some(s => s.h === sha(id));
const clientIp = req => String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

function send (res, code, body, headers = {}) {
  res.writeHead(code, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers });
  res.end(body);
}
const json = (res, code, obj, headers) => send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json', ...headers });
async function readJson (req, max = 4096) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw new Error('too big'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}
function sendFile (res, file, type) {
  try { send(res, 200, fs.readFileSync(file), { 'Content-Type': type }); } catch { send(res, 404, 'not found'); }
}

/* ---------- pairing a screen ---------- */
const tvCodes = new Map(); // code -> { id: the screen's cookie value, exp }
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// What a screen calls itself: the openGym TV app adds "openGymTV/1.1 (maker model)" to its user
// agent; an Android browser names its model; anything else is left for the phone to name.
function deviceName (req) {
  const ua = String(req.headers['user-agent'] || '');
  let m = /openGymTV\/[\d.]+ \(([^)]{1,60})\)/.exec(ua);
  if (m) return cleanName(m[1]);
  m = /Android [\d.]+; ([^;)]{2,40}?)(?: Build\/|\))/.exec(ua);
  return m && m[1] !== 'K' ? cleanName(m[1]) : null;
}
const cleanName = v => String(v || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || null;
function newTvCode (id, device = null) {
  const now = Date.now();
  for (const [k, v] of tvCodes) if (v.exp <= now || v.id === id) tvCodes.delete(k);
  let code;
  do { code = Array.from(crypto.randomBytes(6), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join(''); } while (tvCodes.has(code));
  tvCodes.set(code, { id, exp: now + TV_CODE_TTL_MS, device });
  return code;
}
// Wrong codes from one address: a pause after 10 in 15 minutes.
const strikes = new Map();
function struckOut (ip) { const s = strikes.get(ip); return !!s && s.n >= 10 && Date.now() - s.t < 15 * 60 * 1000; }
function strike (ip) { const s = strikes.get(ip); const now = Date.now(); strikes.set(ip, !s || now - s.t > 15 * 60 * 1000 ? { n: 1, t: now } : { n: s.n + 1, t: s.t }); }
setInterval(() => { const now = Date.now(); for (const [k, v] of tvCodes) if (v.exp <= now) tvCodes.delete(k); for (const [k, v] of strikes) if (now - v.t > 15 * 60 * 1000) strikes.delete(k); }, 60000).unref();

async function redeemWatchCode (code, name = 'TV screen') {
  const r = await fetch(OPENGYM_URL + '/api/watch/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name }),
  });
  const body = await r.json().catch(() => ({}));
  return r.ok && typeof body.token === 'string' ? body.token : null;
}

/* ---------- is OPENGYM_URL a self-hosted openGym server? ---------- */
// openGym TV needs an openGym server: the phone app on its own ("On this phone only") keeps
// everything on the phone and has no watch mailbox to read. openGym answers GET /api/health with
// { ok, writable }; anything else at that address is not openGym. Checked at start and then every
// minute until there is an answer, since openGym may still be starting.
let opengymStatus = 'checking';
async function checkOpenGym () {
  try {
    const r = await fetch(OPENGYM_URL + '/api/health', { signal: AbortSignal.timeout(8000) });
    const body = await r.json().catch(() => null);
    opengymStatus = body && typeof body === 'object' && typeof body.ok === 'boolean' && typeof body.writable === 'boolean'
      ? (body.ok ? 'ok' : 'openGym answered, but its data is not writable')
      : 'not an openGym server (no openGym answer at /api/health)';
  } catch { opengymStatus = 'unreachable'; }
  if (opengymStatus !== 'ok') console.error(`OPENGYM_URL ${OPENGYM_URL}: ${opengymStatus}. openGym TV needs a self-hosted openGym server.`);
  else console.log(`OPENGYM_URL ${OPENGYM_URL}: openGym server found`);
  return opengymStatus;
}
(async function watchOpenGym () {
  const s = await checkOpenGym();
  if (s !== 'ok') setTimeout(watchOpenGym, 60000).unref();
})();

/* ---------- the workout, from openGym's mailbox ---------- */
let boxCache = { at: 0, value: null };

// The mailbox keeps whichever snapshot reached it last, not the newest one: an upload from the
// phone that was held up and lands after a newer one puts the older workout back (the TV then
// showed set 1 during a rest, and the rest again after a Skip). Every snapshot carries the
// phone's clock when it was made (`now`), so an older one than the newest already seen is set
// aside and the newer one kept, until the phone sends something newer. Not forever: one that
// reached the mailbox ten minutes after the kept one wins anyway, so a phone whose clock was set
// back is followed again after that (a rest is rarely that long).
const STALE_GRACE_MS = 10 * 60 * 1000;
let kept = null;                      // { now, at, value }: the newest snapshot so far
let setAside = 0;                     // the mailbox `at` of the last one set aside (counted once)
// The phone's clock against the server's: each snapshot's `at` − `now` is that difference plus
// however long the upload took, so the smallest one lately is the best guess at the clock alone.
// A late upload no longer stretches the rest countdown by its own delay.
const SKEW_WINDOW_MS = 30 * 60 * 1000;
let skews = [];                       // [{ at, skew }] over the last SKEW_WINDOW_MS
// Counts for /healthz: how many snapshots came, how many arrived out of order, the latest delay.
const relayStats = { snapshots: 0, outOfOrder: 0, slowestUploadMs: 0 };
function phoneNowOf (box) {
  if (!box || typeof box.json !== 'string') return null;
  try { const n = JSON.parse(box.json).now; return typeof n === 'number' && Number.isFinite(n) ? n : null; } catch { return null; }
}
function keepNewest (value) {
  if (value.status !== 'ok' || typeof value.at !== 'number') return value;
  const now = phoneNowOf(value);
  if (now == null) return value;                                    // an older app without `now`
  if (kept && value.at === kept.at) return kept.value;              // nothing new in the mailbox
  if (kept && now < kept.now && value.at - kept.at < STALE_GRACE_MS) {
    if (setAside !== value.at) { setAside = value.at; relayStats.outOfOrder++; }
    return kept.value;
  }
  relayStats.snapshots++;
  const skew = value.at - now;
  skews = skews.filter(s => value.at - s.at < SKEW_WINDOW_MS).concat({ at: value.at, skew });
  relayStats.slowestUploadMs = Math.max(relayStats.slowestUploadMs, skew - Math.min(...skews.map(s => s.skew)));
  kept = { now, at: value.at, value };
  return value;
}
/** Server clock − phone clock, from the quickest upload lately (0 when there's nothing yet). */
const phoneSkew = fallback => (skews.length ? Math.min(...skews.map(s => s.skew)) : fallback);

async function readBox () {
  if (Date.now() - boxCache.at < BOX_CACHE_MS && boxCache.value) return boxCache.value;
  if (!state.token) return { status: 'unpaired' };
  let value;
  try {
    const r = await fetch(OPENGYM_URL + '/api/watch/box', { headers: { Authorization: 'Bearer ' + state.token }, signal: AbortSignal.timeout(8000) });
    if (r.status === 401) value = { status: 'unlinked' }; // unpaired in openGym, signed out everywhere, or 90 days unused
    else if (!r.ok) value = { status: 'error', detail: 'openGym answered ' + r.status };
    else value = { status: 'ok', ...(await r.json()) };
  } catch (e) { value = { status: 'error', detail: 'openGym unreachable' }; }
  value = keepNewest(value);
  boxCache = { at: Date.now(), value };
  return value;
}

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// The snapshot trimmed to what a screen draws. Times move onto the server's clock: the phone's
// `endsAt` is on the phone's clock, and the snapshot's `now` (protocol 2) against the mailbox's
// `at` (when the server stored it) says how far apart the two clocks are.
// A timed set's own clock is never in the snapshot, only its planned seconds. With openGym's
// "Timed holds start by themselves" on (`settings.autoHolds`) it can be worked out, though: the
// hold counts in for 3 s from the moment its rest ran out, or was skipped (lib/auto-holds.js).
// So the last rest seen is remembered: once it is over the snapshot only says there is none.
let restSeen = null;                  // { wid, endsAt, restAt, done }, the times on the phone's clock
/** When the next hold's count-in begins (phone clock), or null when nothing says so. */
function holdFrom (A, settings) {
  if (!settings || settings.autoHolds !== true) return null;
  const wid = A.id || null, restAt = num(A.restAt) || 0;
  const done = A.entries.reduce((n, e) => n + (Array.isArray(e.sets) ? e.sets.filter(s => s.done).length : 0), 0);
  const endsAt = A.rest && num(A.rest.endsAt);
  if (endsAt || A.restPaused === true) { restSeen = { wid, endsAt: endsAt || null, restAt, done }; return endsAt || null; }
  // Not after a set was ticked since that rest: it says nothing about the set after.
  if (!restSeen || restSeen.wid !== wid || restSeen.done !== done) return null;
  // `restAt` moves when the rest is changed by hand (a Skip), not when it runs out.
  return restAt > restSeen.restAt ? restAt : restSeen.endsAt;
}
function view (box) {
  const serverNow = Date.now();
  if (box.status !== 'ok') return { status: box.status, detail: box.detail || null, serverNow };
  let snap = null;
  try { snap = box.json ? JSON.parse(box.json) : null; } catch { snap = null; }
  const A = snap && snap.active;
  if (!A || !Array.isArray(A.entries) || !A.entries.length) {
    // The phone's own answer for today (its watch list), with when it was made: it counts
    // sessions already finished, which a token without the Workouts switch cannot see.
    const r = snap && snap.ready;
    const phoneToday = r && num(snap.now) ? { at: snap.now, name: r.today && typeof r.today.name === 'string' ? r.today.name : '' } : null;
    return { status: 'idle', serverNow, snapAt: num(box.at), phoneToday };
  }
  const skew = num(snap.now) && num(box.at) ? phoneSkew(box.at - snap.now) : 0; // server clock − phone clock
  const onServer = t => (num(t) ? t + skew : null);
  return {
    status: 'active',
    serverNow,
    snapAt: num(box.at),
    unit: A.unit === 'lb' ? 'lb' : 'kg',
    workout: {
      id: A.id || null,
      name: String(A.name || ''),
      start: onServer(A.start),
      pausedAt: onServer(A.pausedAt),
      cur: Math.max(0, Math.min(A.entries.length - 1, num(A.cur) || 0)),
      rest: A.rest && num(A.rest.endsAt) ? { endsAt: onServer(A.rest.endsAt), total: num(A.rest.total) } : null,
      restPaused: A.restPaused === true ? { left: num(A.restLeft) } : null,
      holdFrom: onServer(holdFrom(A, snap.settings)),
      entries: A.entries.map(e => ({
        id: String(e.id),
        name: String(e.name || e.id),
        mode: e.mode === 'time' || e.mode === 'cardio' ? e.mode : 'reps',
        unit: e.unit === 'lb' || e.unit === 'kg' ? e.unit : null,
        group: e.group || null,
        bodyweight: !!e.bodyweight,
        assisted: !!e.assisted,
        perSide: !!e.perSide,
        last: typeof e.last === 'string' ? e.last : null,
        restSec: num(e.restSec),
        sets: (Array.isArray(e.sets) ? e.sets : []).map(s => ({
          w: num(s.w), r: num(s.r), sec: num(s.sec), done: !!s.done, warmup: !!s.warmup,
          ...(s.sides ? { sides: Object.fromEntries(['L', 'R'].map(k => [k, { w: num(s.sides[k]?.w), r: num(s.sides[k]?.r), done: !!s.sides[k]?.done }])) } : {}),
          ...(s.band ? { band: String(s.band) } : {}),
        })),
      })),
    },
  };
}

/* ---------- exercise animations: your openGym server's own, passed through ---------- */
async function proxyOpenGym (req, res, rel) {
  try {
    const headers = req.headers.range ? { Range: req.headers.range } : {};
    const r = await fetch(OPENGYM_URL + '/exercise-media/' + rel, { headers, signal: AbortSignal.timeout(15000) });
    if (!r.ok && r.status !== 206) return send(res, 404, 'not found');
    const out = { 'Cache-Control': 'private, max-age=86400' };
    // fetch unzips a compressed body, so its length is only right when it came unzipped
    const keep = r.headers.get('content-encoding') ? ['content-type'] : ['content-type', 'content-length', 'content-range', 'accept-ranges'];
    for (const h of keep) { const v = r.headers.get(h); if (v) out[h] = v; }
    res.writeHead(r.status, out);
    Readable.fromWeb(r.body).pipe(res);
  } catch { send(res, 502, 'openGym unreachable'); }
}

/* ---------- routes ---------- */
const PAGE = path.join(HERE, 'public');
// Changes when the page's files change: an open screen reloads itself to pick up a new version.
const VERSION = sha(['index.html', 'tv.css', 'tv.js'].map(f => { try { return fs.readFileSync(path.join(PAGE, f), 'utf8'); } catch { return ''; } }).join('|')).slice(0, 12);
// A fingerprint of every file of the app, each hashed on its own: shows that a deployed copy
// matches the source it was made from.
const SOURCE = Object.fromEntries(['server.js', 'plan.js', 'public/index.html', 'public/tv.css', 'public/tv.js', 'public/pair.html', 'public/pair.js', 'public/icon.svg']
  .map(f => { try { return [f, sha(fs.readFileSync(path.join(HERE, f))).slice(0, 12)]; } catch { return [f, 'missing']; } }));
function newScreenCookie (res) {
  const id = crypto.randomBytes(24).toString('base64url');
  res.setHeader('Set-Cookie', `${SCREEN_COOKIE}=${id}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`);
  return id;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/healthz') return json(res, 200, { ok: true, opengym: opengymStatus, relay: relayStats, source: SOURCE, plan: planStatus() });

    // The TV page. A screen without a cookie gets one now, so it can be paired.
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      if (!screenId(req)) newScreenCookie(res);
      return sendFile(res, path.join(PAGE, 'index.html'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && p === '/pair') return sendFile(res, path.join(PAGE, 'pair.html'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && /^\/(tv\.css|tv\.js|pair\.js|icon\.svg)$/.test(p)) {
      const ext = path.extname(p);
      return sendFile(res, path.join(PAGE, p.slice(1)), { '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }[ext]);
    }

    // What the screen should draw now. An unpaired screen gets a code to pair with instead.
    if (req.method === 'GET' && p === '/api/state') {
      const id = screenId(req);
      if (!isPaired(id)) {
        if (!id) return json(res, 401, { status: 'nocookie' });
        const reuse = [...tvCodes].find(([, v]) => v.id === id && v.exp - Date.now() > 60000);
        return json(res, 200, { status: 'pair', code: reuse ? reuse[0] : newTvCode(id, deviceName(req)), serverNow: Date.now() });
      }
      const v = view(await readBox());
      v.version = VERSION;
      // With an openGym API token: how to load each weight, and the week's plan when idle.
      if (planEnabled() && (v.status === 'active' || v.status === 'idle')) {
        const S = await profile();
        if (S && v.status === 'active') {
          for (const e of v.workout.entries) {
            if (e.assisted || e.mode !== 'reps') continue;
            const unit = e.unit || v.unit, band = e.sets.some(x => x.band);
            for (const s of e.sets) {
              const ld = loadFor(S, e.id, s.w, { bodyweight: e.bodyweight, band, unit });
              if (ld) s.load = ld;
              if (s.sides) for (const k of ['L', 'R']) { const l2 = loadFor(S, e.id, s.sides[k].w, { bodyweight: e.bodyweight, band, unit }); if (l2) s.sides[k].load = l2; }
            }
          }
        }
        if (S && v.status === 'idle') {
          const today = String(url.searchParams.get('d') || '');
          const tz = Number(url.searchParams.get('tz'));
          const ph = v.phoneToday;
          // The phone's answer counts only when it was made today on the screen's calendar.
          const phoneIso = ph && Number.isFinite(tz) ? new Date(ph.at - tz * 60000).toISOString().slice(0, 10) : null;
          v.plan = weekPlan(S, today, phoneIso === today ? ph.name : null);
        }
      }
      delete v.phoneToday;
      // The link to openGym is gone: the screen shows a code to pair everything again.
      if (v.status === 'unlinked') {
        const reuse = [...tvCodes].find(([, c]) => c.id === id && c.exp - Date.now() > 60000);
        v.code = reuse ? reuse[0] : newTvCode(id, deviceName(req));
      }
      return json(res, 200, v);
    }

    // The name the TV gave itself, to fill in on the phone (nothing else about the screen).
    if (req.method === 'GET' && p === '/api/pair-info') {
      const entry = tvCodes.get(String(url.searchParams.get('tv') || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
      return json(res, 200, { device: entry && entry.exp > Date.now() ? entry.device : null });
    }

    // The phone's side of pairing: the code the TV shows and a fresh openGym watch code.
    if (req.method === 'POST' && p === '/api/pair') {
      const ip = clientIp(req);
      if (struckOut(ip)) return json(res, 429, { error: 'Too many wrong codes. Wait 15 minutes and try again.' });
      const body = await readJson(req);
      const tv = String(body.tv || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const og = String(body.opengym || '');
      const entry = tvCodes.get(tv);
      if (!entry || entry.exp <= Date.now()) { strike(ip); return json(res, 400, { error: 'That TV code is wrong or expired. Check the code on the TV.' }); }
      if (opengymStatus !== 'ok' && await checkOpenGym() !== 'ok') {
        return json(res, 502, { error: `This screen's server can't find a self-hosted openGym server at its OPENGYM_URL: ${opengymStatus}. openGym TV only works with one; openGym kept on the phone alone has nothing to pair with.` });
      }
      const name = cleanName(body.name) || entry.device || 'TV screen';
      const token = await redeemWatchCode(og, name);
      if (!token) { strike(ip); return json(res, 400, { error: 'openGym did not accept that pairing code. Make a new one and try again.' }); }
      tvCodes.delete(tv);
      state.token = token; // a fresh code proves the owner is here; its token replaces the old one
      state.screens = state.screens.filter(s => s.h !== sha(entry.id)).concat({ h: sha(entry.id), name, created: Date.now() }).slice(-SCREENS_MAX);
      saveState();
      boxCache = { at: 0, value: null };
      return json(res, 200, { ok: true, name, screens: state.screens.length });
    }

    // Exercise animations from your openGym server, for paired screens only.
    const m = /^\/media\/(clip|still)\/([A-Za-z0-9_-]{1,40})$/.exec(p);
    if (req.method === 'GET' && m) {
      if (!isPaired(screenId(req))) return send(res, 403, 'not paired');
      const [, kind, id] = m;
      return proxyOpenGym(req, res, kind === 'clip' ? `clip/${id}.mp4` : `still/${id}.webp`);
    }

    send(res, 404, 'not found');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, 'error');
  }
});

server.listen(PORT, () => console.log(`opengym-tv on :${PORT}, following ${OPENGYM_URL}, ${state.screens.length} screen(s) paired, token ${state.token ? 'set' : 'not set'}`));

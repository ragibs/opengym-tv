// What a read-only openGym API token adds to the screen: how to load the bar (per side and which
// plates) and the week's plan under the idle clock.
//
// The token (OPENGYM_TOKEN, made in openGym under Settings → Integrations → API tokens with
// "Plans & routines: See" and everything else Off) reads GET /api/token/data. It never sees the
// workout in progress: that still comes from the watch mailbox. The rules below are openGym's own
// (frontend/src/lib plates.ts, bar.ts, history/day-plan.ts, queue.ts, day-pick.ts), kept to what
// the screen shows, so the TV says what the app says.

const OPENGYM_URL = (process.env.OPENGYM_URL || '').replace(/\/+$/, '');
const TOKEN = (process.env.OPENGYM_TOKEN || '').trim();
const REV_CHECK_MS = 20 * 1000;   // a revision check every 20 s at most (openGym allows 120 reads a minute)

export const planEnabled = () => !!TOKEN && /^ogt_[A-Za-z0-9_-]{20,}$/.test(TOKEN);

/* ---------- the profile, as the token may read it ---------- */
let doc = { state: null, rev: -1, checked: 0, error: null };
let pending = null;

async function get (p) {
  const r = await fetch(OPENGYM_URL + p, { headers: { Authorization: 'Bearer ' + TOKEN }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) { const e = new Error('openGym answered ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

/** The scoped profile, read again only when its revision moved. null without a token. */
export async function profile () {
  if (!planEnabled()) return null;
  if (Date.now() - doc.checked < REV_CHECK_MS) return doc.state;
  if (!pending) pending = (async () => {
    try {
      const { rev } = await get('/api/token/data/rev');
      if (rev !== doc.rev || !doc.state) {
        const d = await get('/api/token/data');
        doc = { state: d.state && typeof d.state === 'object' ? d.state : null, rev: d.rev, checked: Date.now(), error: null };
      } else doc.checked = Date.now();
    } catch (e) {
      // Keep the last good copy; a revoked or expired token shows nothing new.
      doc = { ...doc, checked: Date.now(), error: e.status === 401 || e.status === 403 ? 'token refused' : 'openGym unreachable' };
      if (e.status === 401 || e.status === 403) doc.state = null;
    } finally { pending = null; }
  })();
  await pending;
  return doc.state;
}
export const planStatus = () => (planEnabled() ? (doc.error || (doc.state ? 'ok' : 'not read yet')) : 'no token');

/* ---------- equipment: openGym's catalogue, the loading-relevant part ---------- */
// Exercise ids by equipment, from openGym's catalogue (frontend/src/lib/exercises-data.js), only
// the kinds that decide loading. Your own exercises carry their equipment in the profile. Bands
// are told by their sets (a set with a band names it).
const EQ_IDS = {
  "weighted": "1172 3554 6068 6075 6069 6072 6061 6059 6063 5988 6047 6053 6073 6044 6050 7276 6077 6065 6051 6074 6057 6052 6067 6060 6048 6070 6064 6041 6055 6076 6054 6042 6046 6056 6049 6045 6058 6043 6066 6071 3345 8882 0641 3317 3307 2731 2527 2526 2525 10677 10676 8891 0830 2127 4102 2987 3643 4129 4128 0832 1250 0831 4252 4127 2130 3670 0833 1310 1603 3282 3283 3182 2135 0834 5818 7411 5529 2986 4181 0866 2754 5035 0835 5068 1184 3641 0836 3644 0837 1042 2408 1043 2409 4432 4431 0838 4429 0839 3286 3312 3290 1062 0840 4185 8076 0841 0842 3910 0843 0844 0846 0845 2371 4155 5483 5023 0848 4154 4234 4233 4232 5484 10539 4231 4092 4623 0849 0850 4158 4430 3587 0851 0852 0853 0854 2410 4175 0855 11716 3313 4101 3642 0856 1754 1755 1767 1188 0859",
  "ez barbell": "1506 5450 4130 4422 1747 3986 3989 4189 4187 3010 1748 1820 4188 1344 5308 1682 3990 5579 5309 1749 4190 0445 1627 0446 0447 5240 0448 2186 0449 0450 5873 6406 0451 0452 1458 0453 6364 0454 1628 6365 1226 2900 6268 7114 6358 6361 2404 2432 2741 2348",
  "barbell": "4721 11093 0023 5659 5226 4841 7620 4061 4173 3530 4203 9932 1610 5663 4857 3730 0024 6797 0025 3174 6813 3185 4201 10560 4070 4069 4068 4414 0026 1509 1316 7565 0027 3991 3721 3992 2407 4962 10049 9930 2336 3729 0028 1515 1516 1517 0029 4981 6271 0030 3328 10092 0031 5883 3723 0032 0966 0967 6692 4199 6034 5702 4126 1518 0033 0034 10115 0035 1255 0036 0037 0038 9516 4178 10110 6584 1370 3724 9696 3727 0039 3871 3399 4382 4390 4397 4409 0041 0040 0042 3311 3728 5287 0043 1461 1462 0878 1545 1409 2964 3562 0044 0045 0046 9694 10195 1520 1521 10107 1522 1523 1524 1436 10106 1060 3873 7237 0047 1719 3722 5853 3988 0048 0049 0050 4344 1173 3987 10857 5706 0051 1525 0052 0053 5451 4401 6270 1410 2811 1435 1868 6329 0054 1720 4424 4423 0055 0056 0057 10588 0058 0059 3654 8798 0061 0060 3186 1526 0062 0063 5633 1527 0064 0065 0066 0067 1061 0068 2914 3725 2928 0069 1411 1412 5013 5014 5010 5011 5577 3017 7621 5660 4856 4848 4851 1751 5701 1528 1529 5662 1530 1531 0070 0071 0072 0073 1448 0022 4339 1514 0074 0075 0076 0078 0077 4116 4448 0079 1497 2187 0080 5091 0118 1256 3917 1257 1317 2509 1721 0081 0082 2683 0084 0083 0085 1532 2799 2800 0086 0087 0088 1371 1718 0089 3726 0090 4411 1045 0091 0092 4016 0094 0093 5632 0095 0096 0098 0097 1756 4850 0099 4349 4854 0100 1533 1534 1535 1536 0101 4338 1537 1538 1539 3030 2810 2809 10047 3593 0102 3184 4362 2361 2798 2797 2359 1540 1541 4064 5476 11789 0103 0104 9410 0105 1372 0106 1456 2414 0107 0108 1162 1165 0109 0110 0111 5668 5328 4862 0112 1629 1457 0113 6262 6263 10054 0114 1542 0115 1543 0116 5669 2918 0117 4107 4864 3731 1063 3305 0120 0119 0121 2990 5823 3310 5912 3308 3309 3316 0122 2413 4340 1258 5224 0124 1544 0123 0126 0125 4866 8991 7552 2915 5670 0127 1446 2343 2992 0248 5696 2341 2338 2342 2339 2340 5192 2354 2357 0455 0458 3194 1851 9607 4964 1420 0562 3237 0574 0589 5017 0648 5188 4966 1200 4219 4218 5911 0776 2362 0786 2360 0788 2733 2734 2729 2735 1199 4803 4804 5910",
  "olympic barbell": "5122 5190 5705 3183 5704 5075 0636 0637",
  "sled machine": "10193 1383 1384 2908 2907 2901 5143 2909 9939 2563 4428 2904 2906 5193 2905 2830 2902 2903 4119 2224 3616 1425 3617 0738 0739 1464 1463 0740 1575 10198 6734 1391 0741 0742 1992 7593 0743 2345 2334 10764 0744 1392 1579 1583 8660 4327 4100 8702",
  "smith machine": "3856 0746 5225 4179 0747 0748 11303 0749 5316 1359 11762 1050 1164 0750 0751 6606 0752 0753 0754 6038 4546 9042 1594 6465 9041 1595 1433 3281 1519 0755 5142 2919 0756 3110 0757 10116 0758 0759 9385 3874 1183 2952 0884 0760 1434 0885 1683 1625 1752 1626 0761 2671 1360 0886 1393 4171 0762 5825 0763 1394 1361 2745 0764 4370 1395 0765 10863 1426 0766 0767 3945 0768 0769 0770 1596 11053 8800 0771 0772 0773 0774 1224 11879 1597 6796 7374 3142 1396 11568 0775 1308 1309 5223 1598",
  "trap bar": "4842 4104 0811 4105 2912 4166 7287 3652 5304 4103",
};
const EQ_OF = new Map();
for (const [eq, ids] of Object.entries(EQ_IDS)) for (const id of ids.split(' ')) EQ_OF.set(id, eq);

const BAR_EQ = new Set(['barbell', 'olympic barbell', 'ez barbell', 'smith machine', 'trap bar']);
const SINGLE_EQ = new Set(['weighted', 'sled machine']);
const DEFAULT_BAR = {
  kg: { barbell: 20, 'olympic barbell': 20, 'ez barbell': 10, 'smith machine': 9, 'trap bar': 25 },
  lb: { barbell: 45, 'olympic barbell': 45, 'ez barbell': 25, 'smith machine': 20, 'trap bar': 55 },
};
const PLATE_SIZES = { kg: [25, 20, 15, 10, 5, 2.5, 2, 1.5, 1.25, 1, 0.5], lb: [45, 35, 25, 15, 10, 5, 2.5, 1.25, 1, 0.5] };
const UNCOMMON = { kg: new Set([2, 1.5, 1, 0.5]), lb: new Set([15, 1.25, 1, 0.5]) };
const DEFAULT_PAIRS = 6;

const numOf = v => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const unitOf = S => (S?.unit === 'lb' ? 'lb' : 'kg');
const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v);

function eqOf (S, id) {
  const own = Array.isArray(S?.customEx) ? S.customEx.find(c => c && String(c.id) === id) : null;
  if (own && typeof own.eq === 'string') return own.eq;
  return EQ_OF.get(id);
}

const loadKindOf = v => { const k = isMap(v) ? v.kind : v; return k === 'pairs' || k === 'single' || k === 'none' ? k : null; };

/** plates.ts loadKindFor: your choice wins, else bar → pairs, band → none, belt/sled/body weight → single. */
function loadKindFor (S, id, bodyweight, band) {
  const own = loadKindOf(S?.loadKind?.[id]);
  if (own) return own;
  const eq = eqOf(S, id);
  if (BAR_EQ.has(eq)) return 'pairs';
  if (band || eq === 'band' || eq === 'resistance band') return 'none';
  if (SINGLE_EQ.has(eq) || bodyweight) return 'single';
  return 'none';
}

/** plates.ts baseWeightFor with bar.ts barTypeWeight: your bar for this exercise, your bar for the type, the built-in. */
function baseWeightFor (S, id) {
  const own = S?.barWeights?.[id];
  if (typeof own === 'number' && own >= 0) return own;
  const eq = eqOf(S, id);
  if (!BAR_EQ.has(eq)) return 0;
  const mine = S?.barDefaults?.[unitOf(S)]?.[eq];
  if (typeof mine === 'number' && Number.isFinite(mine) && mine > 0) return mine;
  return DEFAULT_BAR[unitOf(S)][eq] ?? 0;
}

/** plates.ts inventoryFor: your plates for the unit, else the standard set, six pairs of each. */
function inventoryFor (S) {
  const unit = unitOf(S);
  const entry = S?.plates?.[unit];
  const own = isMap(entry) ? Object.entries(entry).filter(([k]) => numOf(k) > 0) : [];
  const out = [];
  if (own.length) {
    for (const [k, v] of own) { const w = numOf(k), n = Math.floor(numOf(v)); if (w > 0 && n > 0) out.push({ w, n }); }
  } else for (const w of PLATE_SIZES[unit]) if (!UNCOMMON[unit].has(w)) out.push({ w, n: DEFAULT_PAIRS });
  return out.sort((a, b) => b.w - a.w);
}

const Q = 4;
const q = w => Math.round(w * Q);
/** plates.ts plateStack: greedy when it lands exactly, else the fewest plates that do, else the closest below. */
function plateStack (weight, inv) {
  const requested = Math.max(0, numOf(weight));
  const target = Math.floor(requested * Q);
  if (target === 0) return { plates: [], missing: requested };
  const items = (inv || []).filter(p => p.w > 0 && p.n > 0).sort((a, b) => b.w - a.w);
  const greedy = [];
  let left = target;
  for (const p of items) {
    const unit = q(p.w);
    let k = Math.min(p.n, Math.floor(left / unit));
    while (k-- > 0) { greedy.push(p.w); left -= unit; }
  }
  const all = items.reduce((sum, p) => sum + q(p.w) * p.n, 0);
  if (left === 0 || target >= all) return { plates: greedy, missing: requested - (target - left) / Q };
  const n = items.length, INF = 1e9;
  const f = Array.from({ length: n + 1 }, () => new Int32Array(target + 1).fill(INF));
  f[n][0] = 0;
  for (let i = n - 1; i >= 0; i--) {
    const unit = q(items[i].w), cap = items[i].n;
    for (let s = 0; s <= target; s++) {
      let best = f[i + 1][s];
      for (let k = 1; k <= cap && k * unit <= s; k++) { const v = f[i + 1][s - k * unit]; if (v + k < best) best = v + k; }
      f[i][s] = best;
    }
  }
  let sum = target;
  while (sum > 0 && f[0][sum] >= INF) sum--;
  const plates = [];
  let s = sum;
  for (let i = 0; i < n; i++) {
    const unit = q(items[i].w), cap = items[i].n;
    for (let k = Math.min(cap, Math.floor(s / unit)); k >= 0; k--) {
      if (f[i + 1][s - k * unit] + k === f[i][s]) { for (let j = 0; j < k; j++) plates.push(items[i].w); s -= k * unit; break; }
    }
  }
  return { plates, missing: requested - sum / Q };
}

/**
 * The load line for a weight on an exercise, or null when there is nothing to load (cables,
 * dumbbells, pin machines, no weight, another unit than the profile's plates).
 *   → { kind: 'pairs'|'single', perSide, plates: [w…], missing, barOnly, underBar?, bar }
 */
export function loadFor (S, id, weight, { bodyweight = false, band = false, unit = null } = {}) {
  if (!S) return null;
  if (unit && unit !== unitOf(S)) return null;
  const kind = loadKindFor(S, String(id), bodyweight, band);
  if (kind !== 'pairs' && kind !== 'single') return null;
  const w = numOf(weight);
  if (!(w > 0)) return null;
  const b = Math.max(0, numOf(baseWeightFor(S, String(id))));
  if (w <= b) return { kind, barOnly: true, ...(w < b ? { underBar: true } : {}), bar: b, perSide: 0, plates: [], missing: 0 };
  const perSide = Math.round(((w - b) / (kind === 'pairs' ? 2 : 1)) * 100) / 100;
  const inv = inventoryFor(S);
  const stock = kind === 'single' ? inv.map(p => ({ ...p, n: p.n * 2 })) : inv;
  const { plates, missing } = plateStack(perSide, stock);
  return { kind, barOnly: false, bar: b, perSide, plates, missing: Math.round(missing * 100) / 100 };
}

/* ---------- the week's plan (history/day-plan.ts with queue.ts and day-pick.ts) ---------- */
const isoOf = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d); };
const weekStartOf = S => (S?.weekStart === 0 || S?.weekStart === 6 ? S.weekStart : 1);
function weekKey (iso, ws) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() - ws + 7) % 7)); return isoOf(d); }

function dayPickList (S, iso) {
  const ov = isMap(S.dayPlan) ? S.dayPlan[iso] : undefined;
  if (typeof ov !== 'string' || !ov || ov === 'rest') return null;
  const raw = isMap(S.dayPlanIds) ? S.dayPlanIds[iso] : undefined;
  if (!Array.isArray(raw) || raw[0] !== ov) return null;
  const ids = [...new Set(raw.filter(x => typeof x === 'string' && x && x !== 'rest'))];
  return ids.length > 1 ? ids : null;
}
function dayPick (S, iso) {
  const list = dayPickList(S, iso);
  if (list) return list;
  const ov = isMap(S.dayPlan) ? S.dayPlan[iso] : undefined;
  return typeof ov === 'string' && ov && ov !== 'rest' ? [ov] : [];
}
const dayPicks = S => Object.keys(isMap(S.dayPlan) ? S.dayPlan : {}).map(iso => [iso, dayPick(S, iso)]).filter(([, ids]) => ids.length > 0);

const routineIdsOf = w => (Array.isArray(w.routineIds) ? w.routineIds : (w.routineId ? [w.routineId] : []));
const namesRoutine = (w, name) => {
  if (!name) return false;
  const n = String(w.name || '');
  return n === name || n.startsWith(name + ' + ') || n.endsWith(' + ' + name) || n.includes(' + ' + name + ' + ');
};
function queueOf (S) {
  const qu = S.queue;
  if (!isMap(qu) || !Array.isArray(qu.ids)) return null;
  if (qu.strict === true && !(qu.since > 0)) return null;
  const ids = qu.ids.filter((id, i) => qu.ids.indexOf(id) === i && S.routines.some(r => r.id === id));
  if (!ids.length) return null;
  const startsOn = typeof qu.startsOn === 'string' ? qu.startsOn : (qu.since > 0 ? isoOf(new Date(qu.since)) : null);
  if (!startsOn) return null;
  return { ...qu, ids, startsOn };
}
function loopIds (S) {
  const r = S.rotation;
  if (!isMap(r) || !r.id || !Array.isArray(r.sequence)) return new Set();
  const qu = queueOf(S);
  const inCharge = qu ? qu.rotationId === r.id : S.scheduleMode === 'rotation';
  return new Set(inCharge ? r.sequence.filter(id => typeof id === 'string' && id !== 'rest') : []);
}
const countsFor = (S, qu, w, id, today) => routineIdsOf(w).includes(id)
  && ((qu.since > 0 && (w.start ?? 0) >= qu.since)
    || (qu.strict !== true && String(w.d || '') >= qu.startsOn && String(w.d || '') <= today && namesRoutine(w, S.routines.find(r => r.id === id)?.name)));
const isDone = (S, qu, id, today) => S.workouts.some(w => w && countsFor(S, qu, w, id, today));
const queueRemaining = (S, today) => { const qu = queueOf(S); return qu ? qu.ids.filter(id => !isDone(S, qu, id, today)) : []; };
const activePins = (S, remaining, today) => dayPicks(S).filter(([iso]) => iso >= today)
  .flatMap(([iso, ids]) => ids.filter(id => remaining.includes(id)).map(id => ({ iso, id })));
function nextOn (S, remaining, on, today) {
  const pins = activePins(S, remaining, today);
  const here = pins.find(p => p.iso === on);
  if (here) return here.id;
  return remaining.find(id => !pins.some(p => p.id === id)) ?? null;
}
function queueNext (S, iso, today) {
  const qu = queueOf(S);
  if (!qu) return null;
  const on = today > qu.startsOn ? today : qu.startsOn;
  if (iso !== on) return null;
  return nextOn(S, queueRemaining(S, today), on, today);
}
function queueLiveOn (S, iso, today) {
  const qu = queueOf(S);
  return !!qu && iso === (today > qu.startsOn ? today : qu.startsOn) && queueRemaining(S, today).length > 0;
}
function pinState (S, id, today, iso) {
  const qu = queueOf(S);
  if (!qu || !id || !qu.ids.includes(id)) return null;
  if (!isDone(S, qu, id, today)) return 'open';
  if (!iso || iso < today) return 'done';
  const from = weekKey(iso, weekStartOf(S));
  return S.workouts.some(w => w && String(w.d || '') >= from && String(w.d || '') <= iso && routineIdsOf(w).includes(id)) ? 'done' : 'open';
}
function effectiveRoutineIds (S, iso, today) {
  const ov = S.dayPlan?.[iso];
  if (ov === 'rest') return [];
  const list = dayPickList(S, iso);
  if (list) {
    const left = list.filter(id => S.routines.some(r => r.id === id) && pinState(S, id, today, iso) !== 'done');
    if (left.length) return left;
  }
  const pin = pinState(S, ov, today, iso);
  if (!pin && ov && S.routines.some(r => r.id === ov)) return [ov];
  const wd = new Date(iso + 'T12:00:00').getDay();
  const loop = loopIds(S);
  const weekday = [].concat(S.week?.[wd] || []).filter(id => S.routines.some(r => r.id === id) && !loop.has(id));
  const qn = pin === 'open' ? ov : queueNext(S, iso, today);
  const own = qn || queueLiveOn(S, iso, today) ? weekday.filter(id => !S.queue.ids.includes(id)) : weekday;
  return qn ? [qn, ...own] : own;
}

const archived = r => r && (r.archived === true || (typeof r.folder === 'string' && /^\s*archiv/i.test(r.folder)));
const sessionName = (S, ids) => ids.map(id => S.routines.find(r => r.id === id)).filter(r => r && !archived(r) && (r.ex || []).length)
  .map(r => String(r.name || '').trim()).filter(Boolean).join(' + ');

/**
 * Today and the next training days for the idle screen, as the app plans them.
 * `today` is the screen's own date (YYYY-MM-DD): the server's clock may sit in another zone.
 * `todayFromPhone` is the phone's own answer for today when its snapshot is from today: it counts
 * finished sessions the token cannot see without the Workouts switch.
 *   → { days: [{ iso, name }] }  first is today (name '' = rest), then up to two more within a week
 */
export function weekPlan (S0, today, todayFromPhone = null) {
  if (!S0 || !/^\d{4}-\d{2}-\d{2}$/.test(today || '')) return null;
  const S = { ...S0, routines: Array.isArray(S0.routines) ? S0.routines : [], workouts: Array.isArray(S0.workouts) ? S0.workouts : [], week: isMap(S0.week) || Array.isArray(S0.week) ? S0.week : {}, dayPlan: isMap(S0.dayPlan) ? S0.dayPlan : {} };
  const days = [];
  let first = '';
  try { first = sessionName(S, effectiveRoutineIds(S, today, today)); } catch { first = ''; }
  days.push({ iso: today, name: typeof todayFromPhone === 'string' ? todayFromPhone : first });
  for (let i = 1; i <= 7 && days.length < 3; i++) {
    const iso = addDays(today, i);
    let name = '';
    try { name = sessionName(S, effectiveRoutineIds(S, iso, today)); } catch { name = ''; }
    if (name) days.push({ iso, name });
  }
  return { days };
}

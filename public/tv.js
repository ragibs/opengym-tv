// The TV screen: asks the server what openGym is doing every 2 seconds and draws it.
// Nothing here is interactive: the screen follows the phone and watch on its own.
(function () {
  'use strict';
  var POLL_MS = 2000, POLL_SLOW_MS = 5000;
  var $ = function (id) { return document.getElementById(id); };
  var offset = 0;          // server clock − this TV's clock, ms
  var data = null;         // the last answer
  var version = null;
  var failures = 0;
  var shownClip = null;    // the exercise id whose clip is on screen
  var shownEntryKey = null;

  /* ---------- formatting ---------- */
  function mmss (sec) {
    sec = Math.max(0, Math.round(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var ss = (s < 10 ? '0' : '') + s;
    return h ? h + ':' + (m < 10 ? '0' : '') + m + ':' + ss : m + ':' + ss;
  }
  function trimNum (n) { return Math.round(n * 100) / 100 + ''; }
  function title (s) { return String(s).replace(/(^|[\s(-])([a-z])/g, function (_, a, b) { return a + b.toUpperCase(); }); }
  function esc (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function serverNow () { return Date.now() + offset; }
  function isoDate (plus) { var d = new Date(); d.setDate(d.getDate() + plus); return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate(); }

  // The big line: "40 lb × 10", "15 reps", "45 lb · 0:30".
  function targetHtml (e, s, unit) {
    var u = e.unit || unit;
    var weight = s.w != null && s.w > 0 ? trimNum(s.w) + '<small>' + u + '</small>' : null;
    if (e.bodyweight) weight = s.w > 0 ? '+' + trimNum(s.w) + '<small>' + u + '</small>' : null;
    if (e.mode === 'time') {
      var hold = s.sec != null ? mmss(s.sec) : null;
      return [weight, hold].filter(Boolean).join('<span class="x">·</span>') || 'Hold';
    }
    if (e.mode === 'cardio') return weight || 'Cardio';
    var reps = s.r != null ? trimNum(s.r) : null;
    if (weight && reps) return weight + '<span class="x">×</span>' + reps;
    if (reps) return reps + '<small>reps</small>';
    return weight || '—';
  }
  // How to load it, from openGym's own loading rules (the server reads them with an API token):
  // "70 lb per side  [45] [25]", "Empty bar", "Load 50 lb  [45] [5]" for a belt or a sled.
  function loadHtml (ld, u) {
    if (!ld) return '';
    if (ld.barOnly) return ld.underBar ? '<span class="head">Under the bar</span><span class="note">' + trimNum(ld.bar) + ' ' + u + ' bar</span>' : '<span class="head"><b>Empty bar</b></span><span class="note">' + trimNum(ld.bar) + ' ' + u + '</span>';
    var head = '<span class="head">' + (ld.kind === 'pairs' ? '<b>' + trimNum(ld.perSide) + '</b>' + u + ' per side' : 'Load <b>' + trimNum(ld.perSide) + '</b>' + u) + '</span>';
    var same = ld.plates.length === 1 && ld.plates[0] === ld.perSide;   // "25 per side" is already one 25
    // Round plates, the heavier the bigger (a 45 lb or 25 kg plate is the full size).
    var full = u === 'kg' ? 25 : 45;
    var plates = ld.plates.length && !same ? '<span class="plates">' + ld.plates.map(function (w) {
      var d = 4.4 + 3.6 * Math.sqrt(Math.min(1, w / full));
      return '<span class="plate" style="--d:' + d.toFixed(2) + 'vh">' + trimNum(w) + '</span>';
    }).join('') + '</span>' : '';
    var notes = [];
    if (ld.kind === 'pairs' && ld.bar > 0) notes.push('on a ' + trimNum(ld.bar) + ' ' + u + ' bar');
    if (ld.missing > 0) notes.push('your plates can\u2019t make the last ' + trimNum(ld.missing) + ' ' + u + ' a side');
    return head + plates + (notes.length ? '<span class="note">' + esc(notes.join(' · ')) + '</span>' : '');
  }

  function plainTarget (e, s, unit) { var d = document.createElement('div'); d.innerHTML = targetHtml(e, s, unit).replace(/</g, ' <'); return d.textContent.trim().replace(/\s+/g, '\u00a0'); } // never split "30 lb × 8" over two lines

  // Shrinks an element's text until it fits on its line.
  function fit (el) {
    el.style.fontSize = '';
    var size = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth + 1 && size > 20) { size *= 0.92; el.style.fontSize = size + 'px'; }
  }

  /* ---------- QR code (byte mode, error correction M, versions 1 to 9) ----------
     Enough for the pairing link. Follows ISO/IEC 18004: data and Reed-Solomon codewords
     interleaved by block, function patterns, and the mask with the lowest penalty. */
  var QR_EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22];   // EC codewords per block, level M
  var QR_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5];         // blocks, level M
  function qrRawModules (v) {
    var r = (16 * v + 128) * v + 64;
    if (v >= 2) { var n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; }
    return r;
  }
  function gfMul (x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; }
    return z & 0xff;
  }
  function rsDivisor (deg) {
    var d = []; for (var i = 0; i < deg - 1; i++) d.push(0); d.push(1);
    var root = 1;
    for (i = 0; i < deg; i++) {
      for (var j = 0; j < d.length; j++) { d[j] = gfMul(d[j], root); if (j + 1 < d.length) d[j] ^= d[j + 1]; }
      root = gfMul(root, 0x02);
    }
    return d;
  }
  function rsRemainder (data, div) {
    var r = div.map(function () { return 0; });
    data.forEach(function (b) {
      var f = b ^ r.shift(); r.push(0);
      for (var i = 0; i < r.length; i++) r[i] ^= gfMul(div[i], f);
    });
    return r;
  }
  function makeQR (text) {
    var bytes = Array.prototype.slice.call(new TextEncoder().encode(text));
    var ver = 1, cap;
    for (; ver <= 9; ver++) {
      cap = Math.floor(qrRawModules(ver) / 8) - QR_EC[ver] * QR_BLOCKS[ver];
      if (4 + 8 + bytes.length * 8 <= cap * 8) break;
    }
    if (ver > 9) return null;
    // data bits: byte mode, length, bytes, terminator, padding
    var bits = [];
    function put (val, n) { for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4); put(bytes.length, 8); bytes.forEach(function (b) { put(b, 8); });
    put(0, Math.min(4, cap * 8 - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xec; bits.length < cap * 8; pad ^= 0xec ^ 0x11) put(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) { var b = 0; for (var k = 0; k < 8; k++) b = (b << 1) | bits[i + k]; data.push(b); }
    // blocks, error correction, interleaving
    var nb = QR_BLOCKS[ver], ecl = QR_EC[ver], raw = Math.floor(qrRawModules(ver) / 8);
    var nShort = nb - raw % nb, shortLen = Math.floor(raw / nb), div = rsDivisor(ecl), blocks = [];
    for (i = 0, k = 0; i < nb; i++) {
      var dat = data.slice(k, k + shortLen - ecl + (i < nShort ? 0 : 1));
      k += dat.length;
      var blk = dat.concat(rsRemainder(dat, div));
      if (i < nShort) blk.splice(shortLen - ecl, 0, 0);
      blocks.push(blk);
    }
    var cw = [];
    for (i = 0; i < blocks[0].length; i++) blocks.forEach(function (blk, j) { if (i !== shortLen - ecl || j >= nShort) cw.push(blk[i]); });
    // the matrix
    var size = ver * 4 + 17, m = [], fn = [];
    for (i = 0; i < size; i++) { m.push(new Array(size).fill(false)); fn.push(new Array(size).fill(false)); }
    function set (x, y, dark) { m[y][x] = dark; fn[y][x] = true; }
    for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var x = c[0] + dx, y = c[1] + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    });
    if (ver > 1) {
      var na = Math.floor(ver / 7) + 2, step = Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2, pos = [6];
      for (var p = size - 7; pos.length < na; p -= step) pos.splice(1, 0, p);
      pos.forEach(function (ay, a) {
        pos.forEach(function (ax, b) {
          if ((a === 0 && b === 0) || (a === 0 && b === na - 1) || (a === na - 1 && b === 0)) return;
          for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        });
      });
    }
    function format (mask) {
      var d = mask, r = d; // level M is 00
      for (var i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      var f = ((d << 10) | r) ^ 0x5412, bit = function (i) { return ((f >>> i) & 1) === 1; };
      for (i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true);
    }
    format(0);
    if (ver >= 7) {
      var r = ver; for (i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      var vb = (ver << 12) | r;
      for (i = 0; i < 18; i++) { var on = ((vb >>> i) & 1) === 1, a1 = size - 11 + i % 3, b1 = Math.floor(i / 3); set(a1, b1, on); set(b1, a1, on); }
    }
    for (var right = size - 1, n = 0; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var v = 0; v < size; v++) for (var j = 0; j < 2; j++) {
        var x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
        if (!fn[y][x] && n < cw.length * 8) { m[y][x] = ((cw[n >>> 3] >>> (7 - (n & 7))) & 1) === 1; n++; }
      }
    }
    var masks = [
      function (x, y) { return (x + y) % 2 === 0; }, function (x, y) { return y % 2 === 0; },
      function (x) { return x % 3 === 0; }, function (x, y) { return (x + y) % 3 === 0; },
      function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
      function (x, y) { return x * y % 2 + x * y % 3 === 0; },
      function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; },
      function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; }];
    function applyMask (k) { for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) if (!fn[y][x] && masks[k](x, y)) m[y][x] = !m[y][x]; }
    // the penalty: runs of five or more, 2×2 blocks, and the balance of dark and light
    function penalty () {
      var s = 0, dark = 0, x, y, run;
      for (y = 0; y < size; y++) for (x = 0, run = 1; x < size; x++) {
        if (m[y][x]) dark++;
        if (x > 0 && m[y][x] === m[y][x - 1]) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else run = 1;
      }
      for (x = 0; x < size; x++) for (y = 1, run = 1; y < size; y++) {
        if (m[y][x] === m[y - 1][x]) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else run = 1;
      }
      for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) s += 3;
      return s + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
    }
    var best = 0, bestScore = Infinity;
    for (k = 0; k < 8; k++) { applyMask(k); format(k); var sc = penalty(); if (sc < bestScore) { bestScore = sc; best = k; } applyMask(k); }
    applyMask(best); format(best);
    return m;
  }
  // The QR code as an SVG: dark modules on white, with the four-module quiet zone.
  function qrSvg (text) {
    var m = makeQR(text);
    if (!m) return '';
    var n = m.length, q = 4, d = '';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (m[y][x]) d += 'M' + (x + q) + ' ' + (y + q) + 'h1v1h-1z';
    return '<svg viewBox="0 0 ' + (n + 2 * q) + ' ' + (n + 2 * q) + '" shape-rendering="crispEdges" role="img" aria-label="QR code for the pairing page">' +
      '<rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }

  /* ---------- where the workout is ---------- */
  function isDone (s) { return s.sides ? s.sides.L.done && s.sides.R.done : s.done; }
  // The set to do next in an exercise: the first not done; -1 when all are.
  function nextSetIdx (e) { for (var i = 0; i < e.sets.length; i++) if (!isDone(e.sets[i])) return i; return -1; }
  // The exercise after `cur` with a set left, else null.
  function nextEntry (W, from) {
    for (var i = from + 1; i < W.entries.length; i++) if (nextSetIdx(W.entries[i]) >= 0) return i;
    return null;
  }

  // A hold that starts by itself (openGym's "Timed holds start by themselves"): 3 seconds to get
  // ready from when the rest ended, then its planned time. null when no such hold is running. At
  // the end it stays on 0:00 for a moment, until the phone says the set is done.
  var COUNT_IN = 3, DEFAULT_HOLD = 45, HOLD_OVER = 5;
  function holdClock (W, f, s) {
    if (W.holdFrom == null || W.pausedAt || f.mode !== 'time' || f.group || !s || s.done) return null;
    var t = (serverNow() - W.holdFrom) / 1000, sec = s.sec > 0 ? s.sec : DEFAULT_HOLD;
    if (t < 0 || t >= COUNT_IN + sec + HOLD_OVER) return null;
    if (t < COUNT_IN) return { ready: true, left: Math.ceil(COUNT_IN - t), part: 1 };
    var left = Math.max(0, COUNT_IN + sec - t);
    return { ready: false, left: Math.ceil(left), part: left / sec };
  }

  /* ---------- screens ---------- */
  function show (id) {
    ['pair', 'idle', 'trouble', 'live'].forEach(function (s) { $(s).hidden = s !== id; });
  }

  function drawPair (code, again) {
    show('pair');
    $('pair-eyebrow').textContent = again ? 'openGym unpaired this screen. Pair it again' : 'Pair this screen';
    var shown = $('pair-code');
    var c = String(code || '').slice(0, 6);
    if (shown.getAttribute('data-code') !== c) {
      shown.setAttribute('data-code', c);
      shown.setAttribute('aria-label', c.split('').join(' '));
      shown.innerHTML = (c || '      ').split('').map(function (ch) { return '<span>' + esc(ch.trim() || '\u00b7') + '</span>'; }).join('');
    }
    $('pair-url').textContent = location.host + '/pair';
    var qr = $('pair-qr');
    if (c && qr.getAttribute('data-code') !== c) {
      qr.setAttribute('data-code', c);
      qr.innerHTML = qrSvg(location.origin + '/pair?tv=' + encodeURIComponent(c));
    }
  }

  function drawIdle () {
    show('idle');
    var d = new Date();
    $('idle-clock').textContent = d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
    $('idle-date').textContent = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    // The week's plan, as openGym has it: today, then the next training days.
    var plan = data && data.plan, el = $('idle-plan');
    var html = plan && plan.days && plan.days.length ? plan.days.map(function (x, i) {
      var label = i === 0 ? 'Today' : (x.iso === isoDate(1) ? 'Tomorrow' : new Date(x.iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short' }));
      return '<span' + (x.name ? '' : ' class="rest"') + '>' + esc(label) + '<b>' + esc(x.name || 'Rest') + '</b></span>';
    }).join('') : '';
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
    el.hidden = !html;
    setClip(null);
  }

  // The exercise's animation, from your openGym server (passed through this one).
  function setClip (id, upNext) {
    var frame = $('media-frame');
    $('media-tag').hidden = !upNext;
    if (id === shownClip) return;
    shownClip = id;
    var old = Array.prototype.slice.call(frame.children);
    old.forEach(function (el) { el.classList.add('leaving'); setTimeout(function () { el.remove(); }, 450); });
    if (!id) return;
    var el = document.createElement('video');
    el.muted = true; el.loop = true; el.autoplay = true; el.playsInline = true;
    el.setAttribute('muted', ''); el.setAttribute('playsinline', '');
    el.poster = '/media/still/' + encodeURIComponent(id);
    el.src = '/media/clip/' + encodeURIComponent(id);
    el.addEventListener('canplay', function () { el.play().catch(function () {}); });
    el.addEventListener('error', function () {
      // No animation for this exercise (one of your own): its name instead.
      if (el.parentNode !== frame) return;
      var n = document.createElement('div');
      n.className = 'noclip';
      var ex = data && data.workout && data.workout.entries.filter(function (e) { return e.id === id; })[0];
      n.textContent = ex ? title(ex.name) : '';
      frame.replaceChild(n, el);
    });
    el.classList.add('leaving');
    frame.appendChild(el);
    requestAnimationFrame(function () { requestAnimationFrame(function () { el.classList.remove('leaving'); }); });
  }

  function drawLive (d) {
    show('live');
    var W = d.workout, unit = d.unit;
    var cur = W.cur;
    var e = W.entries[cur];
    var si = nextSetIdx(e);
    // The current exercise is finished but the phone hasn't moved on: look at the next one.
    var nx = nextEntry(W, cur);
    var focusIdx = si >= 0 ? cur : (nx != null ? nx : cur);
    var f = W.entries[focusIdx];
    var fsi = nextSetIdx(f);
    var allDone = si < 0 && nx == null;

    $('workout-name').textContent = W.name || 'Workout';
    $('paused-chip').hidden = !W.pausedAt;

    // rest: running on the phone, or held (paused)
    var restLeft = W.rest ? (W.rest.endsAt - serverNow()) / 1000 : null;
    var resting = (restLeft != null && restLeft > 0) || !!W.restPaused;
    var hold = !resting && !allDone ? holdClock(W, f, f.sets[fsi]) : null;
    $('work').hidden = resting || !!hold;
    $('rest').hidden = !resting && !hold;

    // media: the exercise being done, or during a rest the one coming up
    setClip(f.id, resting && focusIdx !== cur);

    // the exercise
    var key = W.id + '|' + focusIdx;
    if (key !== shownEntryKey) {
      shownEntryKey = key;
      ['ex-name', 'target', 'set-line'].forEach(function (id) { var el = $(id) || document.querySelector('.' + id); if (!el) return; el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter'); });
    }
    $('ex-count').textContent = 'Exercise ' + (focusIdx + 1) + ' of ' + W.entries.length;
    $('ex-name').textContent = title(f.name);
    var work = f.sets.filter(function (s) { return !s.warmup; });
    var showIdx = fsi >= 0 ? fsi : f.sets.length - 1;
    var row = f.sets[showIdx] || { w: null, r: null };
    // A per-side set: the numbers of the side to do next (left first, as the app does).
    var side = row.sides ? (!row.sides.L.done ? 'L' : (!row.sides.R.done ? 'R' : null)) : null;
    var s = side ? { w: row.sides[side].w != null ? row.sides[side].w : row.w, r: row.sides[side].r, sec: row.sec, warmup: row.warmup, band: row.band, load: row.sides[side].w != null ? row.sides[side].load : row.load } : row;
    if (allDone) {
      $('set-label').innerHTML = '<b>All sets done</b>';
    } else if (s.warmup) {
      $('set-label').innerHTML = '<b>Warm-up</b>';
    } else {
      var n = f.sets.slice(0, showIdx + 1).filter(function (x) { return !x.warmup; }).length;
      $('set-label').innerHTML = 'Set <b>' + n + '</b> of ' + work.length;
    }
    $('dots').innerHTML = f.sets.map(function (x, i) {
      var c = [isDone(x) ? 'done' : '', i === fsi ? 'now' : '', x.warmup ? 'warm' : ''].filter(Boolean).join(' ');
      return '<li' + (c ? ' class="' + c + '"' : '') + '></li>';
    }).join('');
    var tgt = $('target'), html = targetHtml(f, s, unit);
    if (tgt.dataset.h !== html) { tgt.dataset.h = html; tgt.innerHTML = html; fit(tgt); }
    var ldEl = $('load'), ldHtml = allDone ? '' : loadHtml(s.load, f.unit || unit);
    if (ldEl.dataset.h !== ldHtml) { ldEl.dataset.h = ldHtml; ldEl.innerHTML = ldHtml; }
    ldEl.hidden = !ldHtml;
    var tags = [];
    if (side) tags.push('<span class="hot">' + (side === 'L' ? 'Left side' : 'Right side') + '</span>');
    else if (f.perSide) tags.push('<span class="hot">Both sides, total</span>');
    if (f.bodyweight) tags.push('<span>Bodyweight</span>');
    if (s.warmup) tags.push('<span>Warm-up</span>');
    if (f.group) tags.push('<span>Superset</span>');
    if (s.band) tags.push('<span>' + esc(s.band) + '</span>');
    $('tags').innerHTML = tags.join('');
    $('last').textContent = f.last ? 'Last time: ' + f.last : '';

    // the rest
    if (hold) {
      $('clock-label').textContent = hold.ready ? 'Get ready' : 'Hold';
      $('countdown').textContent = hold.ready ? hold.left : mmss(hold.left);
      $('countdown').classList.toggle('held', hold.ready);
      $('rest-fill').style.transform = 'scaleX(' + hold.part + ')';
      $('rest-next').innerHTML = '<b>' + esc(title(f.name)) + '</b> · ' + $('set-label').textContent + ' · ' + esc(plainTarget(f, s, unit));
      $('rest-load').hidden = true;
    }
    if (resting) {
      $('clock-label').textContent = 'Rest';
      var total = W.rest && W.rest.total ? W.rest.total : null;
      var left = W.restPaused ? (W.restPaused.left || 0) : restLeft;
      $('countdown').textContent = mmss(left);
      $('countdown').classList.toggle('held', !!W.restPaused);
      $('rest-fill').style.transform = 'scaleX(' + (total ? Math.max(0, Math.min(1, left / total)) : 1) + ')';
      $('rest-next').innerHTML = allDone ? '<b>That was the last set.</b>'
        : 'Next: <b>' + esc(title(f.name)) + '</b> · ' + esc(plainTarget(f, s, unit));
      // Rest is when the bar gets loaded: the plates for the next set.
      var rl = $('rest-load'), rlHtml = allDone ? '' : loadHtml(s.load, f.unit || unit);
      if (rl.dataset.h !== rlHtml) { rl.dataset.h = rlHtml; rl.innerHTML = rlHtml; }
      rl.hidden = !rlHtml;
    }

    // up next: the exercise after the one in focus
    var after = nextEntry(W, focusIdx);
    $('up-next').innerHTML = after != null ? (resting ? 'After that: <b>' : 'Up next: <b>') + esc(title(W.entries[after].name)) + '</b>' : (allDone ? '' : 'Last exercise');

    // elapsed and progress
    if (W.start) $('elapsed').textContent = mmss(((W.pausedAt || serverNow()) - W.start) / 1000);
    var tot = 0, done = 0;
    W.entries.forEach(function (x) { x.sets.forEach(function (y) { tot++; if (isDone(y)) done++; }); });
    $('progress-fill').style.width = (tot ? (done / tot) * 100 : 0) + '%';
  }

  function draw () {
    var d = data;
    if (!d) return;
    if (d.status === 'pair') return drawPair(d.code, false);
    if (d.status === 'unlinked') return drawPair(d.code, true);
    if (d.status === 'active') return drawLive(d);
    if (d.status === 'idle' || d.status === 'unpaired') return drawIdle();
    show('trouble');
    $('trouble-title').textContent = "Can't reach openGym";
    $('trouble-detail').textContent = (d.detail || 'Trying again') + '…';
  }

  /* ---------- the loop ---------- */
  function poll () {
    var sent = Date.now();
    // The screen's own date and zone: the week's plan is by this calendar, not the server's.
    fetch('/api/state?d=' + isoDate(0) + '&tz=' + new Date().getTimezoneOffset(), { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) {
        if (r.status === 401) {
          // No pairing cookie. Over plain http (not localhost) the browser never keeps one, so
          // reloading would only loop: say what's needed instead.
          if (!window.isSecureContext) {
            show('trouble');
            $('trouble-title').textContent = 'This screen needs HTTPS';
            $('trouble-detail').textContent = 'Open it at an https:// address. See "Home network only" in docs/DEPLOY.md.';
            throw new Error('insecure');
          }
          location.reload(); throw new Error('no cookie');
        }
        return r.json();
      })
      .then(function (d) {
        var now = Date.now();
        if (d.serverNow) offset = d.serverNow - (sent + now) / 2;
        if (d.version) { if (version && version !== d.version) { location.reload(); return; } version = d.version; }
        data = d; failures = 0;
        $('offline').hidden = true;
        draw();
      })
      .catch(function (e) { failures++; if (failures >= 3 && !(e && e.message === 'insecure')) $('offline').hidden = false; })
      .then(function () { setTimeout(poll, failures ? POLL_SLOW_MS : POLL_MS); });
  }

  // Between answers the clocks keep moving: the rest countdown and the elapsed time.
  setInterval(function () { if (data && (data.status === 'active' || data.status === 'idle')) draw(); }, 250);

  // Keep the screen on where the browser allows it (the TV app keeps it on regardless).
  function wake () { if (navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(function () {}); }
  document.addEventListener('visibilitychange', wake);
  wake();
  poll();
})();

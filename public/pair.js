(function () {
  'use strict';
  var f = document.getElementById('f'), go = document.getElementById('go'), msg = document.getElementById('msg');
  var tv = document.getElementById('tv'), og = document.getElementById('og'), name = document.getElementById('name');
  // The name the TV gave itself (its model), filled in unless you typed one already.
  var typed = false;
  name.addEventListener('input', function () { typed = true; });
  function suggest () {
    var code = tv.value.trim();
    if (code.length < 6 || typed) return;
    fetch('/api/pair-info?tv=' + encodeURIComponent(code)).then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.device && !typed) name.value = d.device; }).catch(function () {});
  }
  tv.addEventListener('input', suggest);
  // A code read off the TV may arrive in the address (/pair?tv=ABC123).
  var q = new URLSearchParams(location.search).get('tv');
  if (q) { tv.value = q; suggest(); og.focus(); } else tv.focus();
  function say (text, kind) { msg.textContent = text; msg.className = 'msg ' + (kind || ''); }
  f.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var a = tv.value.trim(), b = og.value.trim();
    if (!a || !b) return say('Enter both codes.', 'bad');
    go.disabled = true; say('Pairing…');
    fetch('/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tv: a, opengym: b, name: name.value.trim() }) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        if (x.ok) { say('Paired “' + (x.d.name || 'TV') + '”. The TV switches over in a moment.', 'ok'); f.reset(); typed = false; }
        else say(x.d.error || 'That didn\u2019t work. Try again.', 'bad');
      })
      .catch(function () { say('Couldn\u2019t reach the TV server. Check your connection.', 'bad'); })
      .then(function () { go.disabled = false; });
  });
})();

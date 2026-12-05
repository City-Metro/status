(function () {
  var q = new URLSearchParams(location.search);
  var preview = q.has('preview');

  function dest() {
    try {
      var u = new URL(q.get('from'));
      var h = u.hostname;
      if (u.protocol === 'https:' && (h === 'citymetro.xyz' || h.slice(-13) === '.citymetro.xyz') && h !== location.hostname) return u.href;
    } catch (e) {}
    return 'https://citymetro.xyz/';
  }
  function fmt(iso) {
    return new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  }
  function $(id) { return document.getElementById(id); }

  function render(s) {
    var maint = s.kind === 'maintenance';
    $('title').textContent = maint ? 'Scheduled maintenance' : 'We’re fixing a problem';
    $('lead').textContent = maint
      ? (s.title ? s.title + '. ' : '') + 'City Metro is being updated. This page checks every 30 seconds and sends you back when service returns.'
      : 'Some City Metro services are unavailable. Our team is working on it. This page checks every 30 seconds and sends you back when service returns.';
    if (s.since) { $('since').textContent = fmt(s.since); $('k-since').textContent = maint ? 'Started' : 'Began'; $('details').hidden = false; }
    var hasUntil = !!s.until;
    $('k-until').hidden = !hasUntil; $('until').hidden = !hasUntil;
    if (hasUntil) $('until').textContent = fmt(s.until);
    if (s.statusUrl) { $('status-link').href = s.statusUrl; $('status-link').hidden = false; }
  }
  function check() {
    fetch('/api/status', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (s) {
        if (!s.down && !preview) { location.replace(dest()); return; }
        render(s);
      })
      .catch(function () {});
  }
  check();
  setInterval(check, 30000);
})();

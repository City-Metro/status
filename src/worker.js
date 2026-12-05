// City Metro maintenance Worker. One file, no KV, no database, no dashboard.
// Paste into the Cloudflare dashboard editor (Workers & Pages > your Worker > Edit code).
//
//   maintenance.citymetro.xyz   serves the maintenance page and /api/status
//   /resources?key=...          table of Better Stack resources (ID and name), private
//   every other routed host     checks Better Stack, redirects during an outage,
//                               otherwise passes straight through to the origin
//
// Better Stack is the only source of truth:
//   - any unresolved incident older than 10 minutes  -> redirect
//   - any maintenance status report active right now  -> redirect
//
// Variables and secrets (Settings > Variables and secrets):
//   BETTERSTACK_TOKEN           secret, Better Stack Uptime API token
//   BETTERSTACK_STATUS_PAGE_ID  status page where maintenances are scheduled
//   RESOURCES_KEY               secret, any long random string, unlocks /resources
//   MAINTENANCE_HOST            default maintenance.citymetro.xyz
//   ASSET_BASE                  where logo.png and hero.svg live, default https://citymetro.xyz
//   STATUS_URL                  optional public status page link
//   EXCLUDE_HOSTS               optional, comma-separated hosts that never redirect

const INCIDENT_MIN_AGE_MS = 10 * 60 * 1000;
const CACHE_SECONDS = 30;
const API = 'https://uptime.betterstack.com/api/v2';

// ---------- Better Stack ----------

async function bsGet(url, env) {
  const r = await fetch(url, {
    headers: { Authorization: 'Bearer ' + env.BETTERSTACK_TOKEN },
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error('Better Stack ' + r.status);
  return r.json();
}

async function bsAll(path, env) {
  let url = API + path;
  let rows = [];
  for (let n = 0; n < 5 && url; n++) {
    const j = await bsGet(url, env);
    rows = rows.concat(j.data || []);
    url = j.pagination && j.pagination.next;
  }
  return rows;
}

async function readState(env) {
  const now = Date.now();
  const out = { down: false, kind: null, title: null, since: null, until: null, statusUrl: env.STATUS_URL || null };

  const [incidents, reports] = await Promise.all([
    bsGet(API + '/incidents?per_page=50', env).then((j) => j.data || []).catch(() => []),
    env.BETTERSTACK_STATUS_PAGE_ID
      ? bsGet(API + '/status-pages/' + env.BETTERSTACK_STATUS_PAGE_ID + '/status-reports?per_page=50', env).then((j) => j.data || []).catch(() => [])
      : Promise.resolve([]),
  ]);

  // Maintenance wins, since it has a friendly title and an end time.
  const m = reports
    .map((r) => r.attributes || {})
    .filter((a) => a.report_type === 'maintenance' && a.starts_at && Date.parse(a.starts_at) <= now && (!a.ends_at || Date.parse(a.ends_at) > now))
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0];
  if (m) return { ...out, down: true, kind: 'maintenance', title: m.title || null, since: m.starts_at, until: m.ends_at || null };

  const i = incidents
    .map((r) => r.attributes || {})
    .filter((a) => a.started_at && !a.resolved_at && now - Date.parse(a.started_at) > INCIDENT_MIN_AGE_MS)
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))[0];
  // Incident names are internal monitor names, so they are never shown publicly.
  if (i) return { ...out, down: true, kind: 'incident', since: i.started_at };
  return out;
}

async function getState(env, ctx) {
  const cache = caches.default;
  const key = new Request('https://cache.internal/city-metro-status');
  const hit = await cache.match(key);
  if (hit) return hit.json();

  let state;
  try {
    state = await readState(env);
  } catch (e) {
    return { down: false }; // fail open: never lock riders out because Better Stack is unreachable
  }
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(state), { headers: { 'Cache-Control': 'max-age=' + CACHE_SECONDS } })));
  return state;
}

// ---------- Resource table (private) ----------

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function resourcesPage(env, url) {
  if (!env.RESOURCES_KEY || url.searchParams.get('key') !== env.RESOURCES_KEY) {
    return new Response('Not found', { status: 404 });
  }
  const rows = [];
  try {
    const monitors = await bsAll('/monitors?per_page=100', env);
    monitors.forEach((m) => {
      const a = m.attributes || {};
      rows.push(['Monitor', m.id, a.pronounceable_name || a.url || '', a.monitor_type || '', a.status || '']);
    });
    if (env.BETTERSTACK_STATUS_PAGE_ID) {
      const res = await bsAll('/status-pages/' + env.BETTERSTACK_STATUS_PAGE_ID + '/resources?per_page=100', env);
      res.forEach((r) => {
        const a = r.attributes || {};
        rows.push(['Status page resource', r.id, a.public_name || '', a.resource_type || '', a.resource_id != null ? 'monitor ' + a.resource_id : '']);
      });
    }
  } catch (e) {
    return new Response('Better Stack request failed: ' + e.message, { status: 502 });
  }

  const body = rows.map((r) => '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('');
  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Better Stack resources</title><style>' +
    'body{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;margin:32px auto;max-width:960px;padding:0 24px;color:#111;background:#fff}' +
    'h1{font-size:28px;letter-spacing:-0.02em}table{border-collapse:collapse;width:100%;font-size:15px}' +
    'th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #e6e6e6}th{color:#6b6b6b;font-weight:500}' +
    '.w{overflow-x:auto}</style></head><body><h1>Better Stack resources</h1>' +
    '<div class="w"><table><thead><tr><th>Source</th><th>ID</th><th>Name</th><th>Type</th><th>Status or linked monitor</th></tr></thead><tbody>' + body + '</tbody></table></div></body></html>';
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}

// ---------- Maintenance page ----------

function page(base) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="robots" content="noindex">
<title>City Metro Transit | Service update</title>
<link rel="icon" href="${base}/logo.png" type="image/png">
<style>
  :root { --ink:#111; --muted:#6b6b6b; --line:#e6e6e6; --link:#0b57d0; }
  * { box-sizing:border-box; }
  html, body { margin:0; background:#fff; color:var(--ink); }
  body { font-family:"Helvetica Neue", Helvetica, Arial, sans-serif; -webkit-font-smoothing:antialiased; min-height:100vh; display:flex; flex-direction:column; }
  header, main, footer { width:100%; max-width:960px; margin:0 auto; padding-left:24px; padding-right:24px; }
  header { padding-top:28px; }
  header img { height:40px; width:auto; display:block; }
  main { flex:1; padding-top:64px; padding-bottom:48px; }
  h1 { font-size:clamp(34px, 6vw, 56px); line-height:1.05; font-weight:700; letter-spacing:-0.02em; margin:0 0 16px; max-width:14em; }
  .lead { font-size:19px; line-height:1.5; color:var(--muted); margin:0 0 32px; max-width:34em; }
  dl { margin:0 0 32px; display:grid; grid-template-columns:max-content 1fr; gap:10px 28px; font-size:16px; border-top:1px solid var(--line); padding-top:20px; max-width:34em; }
  dt { color:var(--muted); }
  dd { margin:0; }
  .links { display:flex; flex-wrap:wrap; gap:20px; font-size:16px; }
  a { color:var(--link); text-decoration:none; }
  a:hover { text-decoration:underline; }
  a:focus-visible { outline:2px solid var(--link); outline-offset:3px; }
  .hero { margin-top:56px; }
  .hero img { width:100%; height:auto; display:block; }
  footer { padding-top:20px; padding-bottom:28px; font-size:14px; color:var(--muted); border-top:1px solid var(--line); }
  [hidden] { display:none !important; }
</style>
</head>
<body>
<header><img src="${base}/logo.png" alt="City Metro Transit"></header>

<main>
  <h1 id="title">We’ll be right back.</h1>
  <p class="lead" id="lead">City Metro is down for scheduled maintenance. This page updates on its own and sends you back as soon as service returns.</p>

  <dl id="details" hidden>
    <dt id="k-since">Started</dt><dd id="since"></dd>
    <dt id="k-until" hidden>Expected back</dt><dd id="until" hidden></dd>
  </dl>

  <div class="links">
    <a id="status-link" href="#" hidden>View service status</a>
    <a href="mailto:hello@citymetro.xyz">Email hello@citymetro.xyz</a>
  </div>

  <div class="hero"><img src="${base}/hero.svg" alt=""></div>
</main>

<footer>City Metro Transit, Lego City County</footer>

<script>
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
    return new Date(iso).toLocaleString([], { weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short' });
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
    fetch('/api/status', { cache:'no-store' })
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
</script>
</body>
</html>`;
}

// ---------- Entry ----------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const maintenanceHost = env.MAINTENANCE_HOST || 'maintenance.citymetro.xyz';
    // *.workers.dev counts as the maintenance host so you can test before adding routes.
    const isMaintenance = url.hostname === maintenanceHost || url.hostname.endsWith('.workers.dev');

    if (isMaintenance) {
      if (url.pathname === '/api/status') {
        const s = await getState(env, ctx);
        return new Response(JSON.stringify(s), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
      }
      if (url.pathname === '/resources') return resourcesPage(env, url);
      const base = (env.ASSET_BASE || 'https://citymetro.xyz').replace(/\/$/, '');
      return new Response(page(base), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
    }

    // Every other routed site: only gate page loads, never assets or API calls.
    const isPage = request.method === 'GET' && (request.headers.get('Accept') || '').includes('text/html');
    const excluded = (env.EXCLUDE_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean);
    if (!isPage || excluded.includes(url.hostname)) return fetch(request);

    const state = await getState(env, ctx);
    if (!state.down) return fetch(request);

    const target = 'https://' + maintenanceHost + '/?from=' + encodeURIComponent(url.href);
    return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store' } });
  },
};

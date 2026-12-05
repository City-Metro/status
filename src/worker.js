// City Metro maintenance Worker. One Worker, no KV, no database, no dashboard.
//
//   maintenance.citymetro.xyz   serves public/ (page, logo.png, hero.svg) and /api/status
//   /resources?key=...          private table: Better Stack resources matched to City Metro names
//   every other routed host     checks Better Stack, redirects during an outage,
//                               otherwise passes straight through to the origin
//
// Better Stack is the only source of truth:
//   - any unresolved incident older than 10 minutes  -> redirect
//   - any maintenance status report active right now  -> redirect

import { RESOURCES } from './resources.js';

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

  const rows = []; // [source, id, betterStackName, type, detail]
  try {
    const monitors = await bsAll('/monitors?per_page=100', env);
    monitors.forEach((m) => {
      const a = m.attributes || {};
      rows.push(['Monitor', String(m.id), a.pronounceable_name || a.url || '', a.monitor_type || '', a.status || '']);
    });
    if (env.BETTERSTACK_STATUS_PAGE_ID) {
      const res = await bsAll('/status-pages/' + env.BETTERSTACK_STATUS_PAGE_ID + '/resources?per_page=100', env);
      res.forEach((r) => {
        const a = r.attributes || {};
        rows.push(['Status page resource', String(r.id), a.public_name || '', a.resource_type || '', a.resource_id != null ? 'monitor ' + a.resource_id : '']);
      });
    }
  } catch (e) {
    return new Response('Better Stack request failed: ' + e.message, { status: 502 });
  }

  const seen = new Set(rows.map((r) => r[1]));
  const body = rows
    .map((r) => {
      const hit = RESOURCES[r[1]];
      const match = hit ? esc(hit.name) + (hit.host ? ' <span class="m">(' + esc(hit.host) + ')</span>' : '') : '<span class="m">Not mapped yet</span>';
      return '<tr>' + r.map((c) => '<td>' + esc(c) + '</td>').join('') + '<td>' + match + '</td></tr>';
    })
    .join('');

  // Mapped IDs that Better Stack no longer returns, so stale entries are easy to spot.
  const stale = Object.keys(RESOURCES)
    .filter((id) => !seen.has(id))
    .map((id) => '<li>' + esc(id) + ': ' + esc(RESOURCES[id].name) + '</li>')
    .join('');

  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Better Stack resources</title><style>' +
    'body{font-family:"Helvetica Neue",Helvetica,Arial,sans-serif;margin:32px auto;max-width:1100px;padding:0 24px;color:#111;background:#fff}' +
    'h1{font-size:28px;letter-spacing:-0.02em}h2{font-size:18px;margin-top:32px}table{border-collapse:collapse;width:100%;font-size:15px}' +
    'th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #e6e6e6}th{color:#6b6b6b;font-weight:500}.m{color:#6b6b6b}' +
    '.w{overflow-x:auto}</style></head><body><h1>Better Stack resources</h1>' +
    '<div class="w"><table><thead><tr><th>Source</th><th>Better Stack ID</th><th>Better Stack name</th><th>Type</th><th>Status or linked monitor</th><th>City Metro</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
    (stale ? '<h2>Mapped but not found in Better Stack</h2><ul>' + stale + '</ul>' : '') +
    '</body></html>';
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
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
      return env.ASSETS.fetch(request);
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

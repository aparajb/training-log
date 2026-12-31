// Push reminders for small home-screen web apps.
// Stores one KV key per subscription (sub:<id>) and sends due reminders from a 5-minute cron.
import { sendPush } from './push.js';
import { dueReminders } from './schedule.js';
import { parseSubscribe, validId, validDate } from './validate.js';

const STALE_MS = 45 * 24 * 3600 * 1000;
const MAX_BODY = 4096;

const apps = env => { try { return JSON.parse(env.APPS || '{}'); } catch (e) { return {}; } };
const keyOf = id => `sub:${id}`;

async function idOf(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function getSub(env, id) { return env.REMINDERS.get(keyOf(id), 'json'); }
async function putSub(env, id, sub) {
  await env.REMINDERS.put(keyOf(id), JSON.stringify(sub), { metadata: { app: sub.app, lastSeen: sub.lastSeen } });
}
async function listSubs(env) {
  const out = []; let cursor;
  do {
    const r = await env.REMINDERS.list({ prefix: 'sub:', cursor });
    out.push(...r.keys); cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out;
}

function json(data, status, origin) {
  const h = { 'Content-Type': 'application/json' };
  if (origin) Object.assign(h, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
  return new Response(JSON.stringify(data), { status, headers: h });
}

// A new subscription for `app` only fits under the cap after evicting stale ones
async function makeRoom(env, app) {
  const cap = +env.MAX_SUBS_PER_APP || 5, now = Date.now();
  const mine = (await listSubs(env)).filter(k => k.metadata && k.metadata.app === app);
  if (mine.length < cap) return true;
  const stale = mine.filter(k => !k.metadata.lastSeen || now - k.metadata.lastSeen > STALE_MS);
  await Promise.all(stale.map(k => env.REMINDERS.delete(k.name)));
  return mine.length - stale.length < cap;
}

async function handle(request, env) {
  const url = new URL(request.url), origin = request.headers.get('Origin') || '';
  const appsMap = apps(env), origins = new Set(Object.values(appsMap));

  if (request.method === 'OPTIONS') {
    if (!origins.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Origin': origin, Vary: 'Origin',
      'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  if (request.method !== 'POST') return json({ error: 'not found' }, 404);
  if (!origins.has(origin)) return json({ error: 'origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'json only' }, 415, origin);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'too large' }, 413, origin);
  let body; try { body = JSON.parse(raw); } catch (e) { return json({ error: 'bad json' }, 400, origin); }

  if (url.pathname === '/subscribe') {
    const req = parseSubscribe(body, appsMap);
    if (!req) return json({ error: 'invalid' }, 400, origin);
    if (appsMap[req.app] !== origin) return json({ error: 'origin' }, 403, origin);
    const id = await idOf(req.endpoint), old = await getSub(env, id), now = Date.now();
    if (!old && !(await makeRoom(env, req.app))) return json({ error: 'full' }, 429, origin);
    // Keep send history for reminders that still exist, so a settings change never repeats today's push
    const ids = new Set(req.reminders.map(r => r.id)), lastSent = {};
    if (old && old.lastSent) for (const [k, v] of Object.entries(old.lastSent)) if (ids.has(k)) lastSent[k] = v;
    const sub = { ...req, doneDate: old ? old.doneDate || null : null, lastSent, created: old ? old.created : now, lastSeen: now };
    await putSub(env, id, sub);
    return json({ id }, 200, origin);
  }

  // The rest act on an existing subscription by id
  if (!validId(body.id)) return json({ error: 'invalid' }, 400, origin);
  const sub = await getSub(env, body.id);
  if (!sub) return json({ error: 'unknown' }, 404, origin);
  if (appsMap[sub.app] !== origin) return json({ error: 'origin' }, 403, origin);

  if (url.pathname === '/done') {
    if (!validDate(body.date) || typeof body.done !== 'boolean') return json({ error: 'invalid' }, 400, origin);
    if (body.done) sub.doneDate = body.date;
    else if (sub.doneDate === body.date) sub.doneDate = null;
    sub.lastSeen = Date.now();
    await putSub(env, body.id, sub);
    return json({ ok: true }, 200, origin);
  }
  if (url.pathname === '/unsubscribe') {
    await env.REMINDERS.delete(keyOf(body.id));
    return json({ ok: true }, 200, origin);
  }
  if (url.pathname === '/test') {
    const status = await sendPush(env, sub, { app: sub.app, kind: 'test', reminder: 'test' }, { ttl: 300 });
    if (status === 404 || status === 410) await env.REMINDERS.delete(keyOf(body.id));
    return json({ status }, 200, origin);
  }
  return json({ error: 'not found' }, 404, origin);
}

async function tick(env, now) {
  for (const k of await listSubs(env)) {
    const sub = await env.REMINDERS.get(k.name, 'json');
    if (!sub) continue;
    const due = dueReminders(sub, now);
    if (!due.length) continue;
    let changed = false, gone = false;
    for (const { reminder: r, date } of due) {
      const payload = { app: sub.app, kind: r.id, reminder: r.id, ...(r.title ? { title: r.title } : {}), ...(r.body ? { body: r.body } : {}) };
      const status = await sendPush(env, sub, payload);
      console.log(`push ${sub.app} ${r.id} ${date} -> ${status}`);
      if (status >= 200 && status < 300) { sub.lastSent = { ...(sub.lastSent || {}), [r.id]: date }; changed = true; }
      else if (status === 404 || status === 410) { gone = true; break; }
      // 429, 5xx, network error: leave lastSent alone so the next tick in the window retries
    }
    if (gone) await env.REMINDERS.delete(k.name);
    else if (changed) await putSub(env, k.name.slice(4), sub);
  }
}

export default {
  fetch: (request, env) => handle(request, env).catch(e => { console.log('error', e && e.stack); return json({ error: 'server' }, 500); }),
  scheduled: (event, env, ctx) => ctx.waitUntil(tick(env, event.scheduledTime)),
};

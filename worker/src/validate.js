import { b64uToBytes } from './push.js';
import { validTz } from './schedule.js';

export const PUSH_HOSTS = ['web.push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com'];
const MAX_REMINDERS = 6;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function bytesLen(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+=*$/.test(s)) return null;
  try { return b64uToBytes(s.replace(/=+$/, '')); } catch (e) { return null; }
}

export function validEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let u;
  try { u = new URL(endpoint); } catch (e) { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.includes(u.hostname);
}

export function validKeys(keys) {
  if (!keys || typeof keys !== 'object') return false;
  const p = bytesLen(keys.p256dh), a = bytesLen(keys.auth);
  return !!p && p.length === 65 && p[0] === 4 && !!a && a.length === 16;
}

const text = (v, max) => v === undefined || (typeof v === 'string' && v.length <= max);

export function validReminders(list) {
  if (!Array.isArray(list) || list.length > MAX_REMINDERS) return false;
  const ids = new Set();
  return list.every(r => r && typeof r === 'object'
    && typeof r.id === 'string' && /^[a-z0-9-]{1,20}$/.test(r.id) && !ids.has(r.id) && ids.add(r.id)
    && typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5][05]$/.test(r.time)
    && Array.isArray(r.days) && r.days.length > 0 && r.days.length <= 7 && r.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)
    && (r.skipIfDone === undefined || typeof r.skipIfDone === 'boolean')
    && text(r.title, 60) && text(r.body, 160));
}

// Returns a clean subscribe request or null
export function parseSubscribe(body, apps) {
  if (!body || typeof body !== 'object') return null;
  const { app, subscription: s, tz, reminders = [] } = body;
  if (typeof app !== 'string' || !Object.prototype.hasOwnProperty.call(apps, app)) return null;
  if (!s || !validEndpoint(s.endpoint) || !validKeys(s.keys) || !validTz(tz) || !validReminders(reminders)) return null;
  return {
    app, tz, endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth },
    reminders: reminders.map(r => ({ id: r.id, time: r.time, days: [...new Set(r.days)].sort(), skipIfDone: !!r.skipIfDone,
      ...(r.title ? { title: r.title } : {}), ...(r.body ? { body: r.body } : {}) })),
  };
}

export const validId = id => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id);
export const validDate = d => typeof d === 'string' && DATE.test(d);

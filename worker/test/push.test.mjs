// Run from the repo root: node --test worker/test
import test from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, vapidJwt, b64uToBytes, bytesToB64u } from '../src/push.js';
import { dueReminders, localParts } from '../src/schedule.js';
import { validEndpoint, validKeys, parseSubscribe, validReminders } from '../src/validate.js';

// RFC 8291 Appendix A
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

test('aes128gcm matches the RFC 8291 example', async () => {
  const out = await encrypt(RFC.plaintext, { p256dh: RFC.uaPublic, auth: RFC.auth },
    { salt: RFC.salt, asPublic: RFC.asPublic, asPrivate: RFC.asPrivate });
  assert.equal(bytesToB64u(out), RFC.body);
});

test('random-key encryption has the right header layout', async () => {
  const out = await encrypt('{}', { p256dh: RFC.uaPublic, auth: RFC.auth });
  assert.equal(new DataView(out.buffer).getUint32(16), 4096);
  assert.equal(out[20], 65);
  assert.equal(out[21], 4);
  assert.equal(out.length, 16 + 4 + 1 + 65 + 3 + 16);
});

test('VAPID JWT verifies with the public key and has the right claims', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = bytesToB64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  const priv = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;
  const now = Date.UTC(2026, 11, 31);
  const jwt = await vapidJwt('https://web.push.apple.com', 'mailto:test@example.com', pub, priv, now);
  const [h, c, s] = jwt.split('.');
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, b64uToBytes(s), new TextEncoder().encode(`${h}.${c}`));
  assert.ok(ok);
  const claims = JSON.parse(new TextDecoder().decode(b64uToBytes(c)));
  assert.deepEqual(claims, { aud: 'https://web.push.apple.com', exp: now / 1000 + 12 * 3600, sub: 'mailto:test@example.com' });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(b64uToBytes(h))), { typ: 'JWT', alg: 'ES256' });
});

test('endpoint host allowlist', () => {
  assert.ok(validEndpoint('https://web.push.apple.com/QabcDEF'));
  assert.ok(validEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(validEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
  assert.ok(!validEndpoint('http://web.push.apple.com/x'));
  assert.ok(!validEndpoint('https://evil.web.push.apple.com/x'));
  assert.ok(!validEndpoint('https://web.push.apple.com.evil.com/x'));
  assert.ok(!validEndpoint('https://web.push.apple.com:8443/x'));
  assert.ok(!validEndpoint('https://user@web.push.apple.com/x'));
  assert.ok(!validEndpoint('https://example.com/x'));
  assert.ok(!validEndpoint(42));
});

test('subscription keys and reminders are checked', () => {
  assert.ok(validKeys({ p256dh: RFC.uaPublic, auth: RFC.auth }));
  assert.ok(!validKeys({ p256dh: RFC.auth, auth: RFC.auth }));
  assert.ok(!validKeys({ p256dh: RFC.uaPublic, auth: RFC.uaPublic }));
  assert.ok(validReminders([{ id: 'morning', time: '06:30', days: [1, 2] }]));
  assert.ok(!validReminders([{ id: 'morning', time: '06:32', days: [1] }]));
  assert.ok(!validReminders([{ id: 'morning', time: '24:00', days: [1] }]));
  assert.ok(!validReminders([{ id: 'a', time: '06:30', days: [7] }]));
  assert.ok(!validReminders([{ id: 'a', time: '06:30', days: [1] }, { id: 'a', time: '07:00', days: [1] }]));
  assert.ok(!validReminders(Array.from({ length: 7 }, (_, i) => ({ id: `r${i}`, time: '06:30', days: [1] }))));
  const apps = { 'training-log': 'https://example.github.io' };
  const sub = { endpoint: 'https://web.push.apple.com/x', keys: { p256dh: RFC.uaPublic, auth: RFC.auth } };
  assert.ok(parseSubscribe({ app: 'training-log', subscription: sub, tz: 'Australia/Sydney' }, apps));
  assert.equal(parseSubscribe({ app: 'other', subscription: sub, tz: 'Australia/Sydney' }, apps), null);
  assert.equal(parseSubscribe({ app: 'training-log', subscription: sub, tz: 'Not/AZone' }, apps), null);
  assert.equal(parseSubscribe({ app: 'toString', subscription: sub, tz: 'UTC' }, apps), null);
});

// Scheduling. 2026-12-31 is a Thursday. Sydney is UTC+11 in summer.
const TZ = 'Australia/Sydney';
const at = (iso) => Date.parse(iso); // UTC instant
const base = () => ({
  tz: TZ, doneDate: null, lastSent: {},
  reminders: [
    { id: 'morning', time: '06:30', days: [1, 2, 3, 4, 5, 6], skipIfDone: false },
    { id: 'evening', time: '19:00', days: [1, 2, 3, 4, 5, 6], skipIfDone: true },
  ],
});
const ids = (sub, now) => dueReminders(sub, now).map(d => d.reminder.id);

test('local time parts', () => {
  assert.deepEqual(localParts(at('2026-12-30T19:30:00Z'), TZ), { date: '2026-12-31', dow: 4, minutes: 6 * 60 + 30 });
  assert.equal(localParts(at('2026-12-30T13:00:00Z'), TZ).minutes, 0); // midnight is 0, not 24:00
});

test('sends on time, while late within 30 min, not after', () => {
  const s = base();
  assert.deepEqual(ids(s, at('2026-12-30T19:25:00Z')), []);          // 06:25
  assert.deepEqual(ids(s, at('2026-12-30T19:30:00Z')), ['morning']); // 06:30
  assert.deepEqual(ids(s, at('2026-12-30T19:55:00Z')), ['morning']); // 06:55, 25 min late
  assert.deepEqual(ids(s, at('2026-12-30T20:00:00Z')), []);          // 07:00, 30 min late
  assert.deepEqual(ids(s, at('2026-12-30T20:05:00Z')), []);          // 07:05, 35 min late
});

test('never twice in a day', () => {
  const s = base(); s.lastSent.morning = '2026-12-31';
  assert.deepEqual(ids(s, at('2026-12-30T19:35:00Z')), []);
  s.lastSent.morning = '2026-12-30'; // yesterday
  assert.deepEqual(ids(s, at('2026-12-30T19:35:00Z')), ['morning']);
});

test('evening is skipped once today is done', () => {
  const s = base();
  assert.deepEqual(ids(s, at('2026-12-31T08:00:00Z')), ['evening']); // 19:00
  s.doneDate = '2026-12-31';
  assert.deepEqual(ids(s, at('2026-12-31T08:00:00Z')), []);
  s.doneDate = '2026-12-30';
  assert.deepEqual(ids(s, at('2026-12-31T08:00:00Z')), ['evening']);
  s.doneDate = '2026-12-31'; // done never blocks a reminder without skipIfDone
  assert.deepEqual(ids(s, at('2026-12-30T19:30:00Z')), ['morning']);
});

test('wrong weekday', () => {
  // Sunday 2027-01-03 06:30 Sydney
  assert.deepEqual(ids(base(), at('2027-01-02T19:30:00Z')), []);
});

test('DST change day uses local wall-clock time', () => {
  // Sydney leaves DST on Sun 2027-04-04 (03:00 → 02:00). Monday after: UTC+10.
  const s = base();
  assert.deepEqual(ids(s, at('2027-04-04T20:30:00Z')), ['morning']); // Mon 06:30 AEST
  assert.deepEqual(ids(s, at('2027-04-04T19:30:00Z')), []);          // Mon 05:30 AEST
  // Spring forward Sun 2026-10-04 (02:00 → 03:00): Monday is UTC+11
  assert.deepEqual(ids(s, at('2026-10-04T19:30:00Z')), ['morning']);
});

// Web Push sending with Web Crypto only: VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291).

const enc = new TextEncoder();

export function b64uToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
export function bytesToB64u(bytes) {
  let s = '';
  for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// Raw uncompressed P-256 public key (65 bytes) + optional private scalar → JWK
function p256Jwk(pub, d) {
  const jwk = { kty: 'EC', crv: 'P-256', x: bytesToB64u(pub.slice(1, 33)), y: bytesToB64u(pub.slice(33, 65)), ext: true };
  if (d) jwk.d = bytesToB64u(d);
  return jwk;
}

// RFC 8291. `ua` = subscription keys { p256dh, auth } (base64url). `fixed` lets tests pin salt and the sender key.
export async function encrypt(payload, ua, fixed = {}) {
  const uaPub = b64uToBytes(ua.p256dh), auth = b64uToBytes(ua.auth);
  const salt = fixed.salt ? b64uToBytes(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));

  let asPriv, asPub;
  if (fixed.asPublic) {
    asPub = b64uToBytes(fixed.asPublic);
    asPriv = await crypto.subtle.importKey('jwk', p256Jwk(asPub, b64uToBytes(fixed.asPrivate)), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPriv = pair.privateKey;
    asPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPriv, 256));

  const ikm = await hkdf(auth, ecdh, concat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const plain = concat(typeof payload === 'string' ? enc.encode(payload) : payload, new Uint8Array([2])); // 0x02 = last record
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));

  const rs = 4096, header = new Uint8Array(16 + 4 + 1);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs);
  header[20] = asPub.length;
  return concat(header, asPub, cipher);
}

// RFC 8292 VAPID JWT, ES256 (Web Crypto signs in the raw r||s form JWS wants)
export async function vapidJwt(audience, subject, publicKey, privateKey, now = Date.now()) {
  const key = await crypto.subtle.importKey('jwk', p256Jwk(b64uToBytes(publicKey), b64uToBytes(privateKey)),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = o => bytesToB64u(enc.encode(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `${unsigned}.${bytesToB64u(sig)}`;
}

// Send one push. Returns the push service's HTTP status (0 on network error).
export async function sendPush(env, sub, payload, { ttl = 1800 } = {}) {
  try {
    const aud = new URL(sub.endpoint).origin;
    const jwt = await vapidJwt(aud, env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    const body = await encrypt(JSON.stringify(payload), sub.keys);
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: 'normal',
      },
      body,
    });
    return res.status;
  } catch (e) {
    console.log('push error', e && e.message);
    return 0;
  }
}

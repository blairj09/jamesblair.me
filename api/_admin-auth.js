import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { clientIp, redis, storageReady } from './_redis.js';

// One admin session for every private tool on the site (poll admin, writing
// desk, and whatever comes next). /api/admin signs people in with a passkey,
// or with the admin key as a fallback, and sets this cookie. Tools only need
// isSiteAdmin(req).
//
// Env:
//   ADMIN_KEY             fallback sign-in key (falls back to POLL_ADMIN_KEY)
//   ADMIN_SESSION_SECRET  optional cookie signing secret. Change it to sign
//                         out every browser at once. Defaults to the key.
export const cookieName = '__Host-site-admin';
export const passkeyLifetime = 14 * 24 * 60 * 60;
export const keyLifetime = 12 * 60 * 60;

const hash = (value) => createHash('sha256').update(value).digest('hex');
export const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length < 512 &&
  timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

export const adminKey = () => process.env.ADMIN_KEY || process.env.POLL_ADMIN_KEY || '';
const sessionSecret = () => process.env.ADMIN_SESSION_SECRET || adminKey();
const sign = (value, secret) => createHmac('sha256', secret).update('site-admin\0' + value).digest('base64url');

export function readCookie(req, name) {
  const pair = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='));
  return pair ? pair.slice(name.length + 1) : '';
}

// Cookie value: <method>.<expires>.<signature>, method is "passkey" or "key".
export function adminSession(req) {
  const secret = sessionSecret();
  if (!secret) return null;
  const [method, expires, signature, extra] = readCookie(req, cookieName).split('.');
  if (extra !== undefined || !['passkey', 'key'].includes(method) || !/^\d{10}$/.test(expires || '')) return null;
  if (Number(expires) <= Math.floor(Date.now() / 1000)) return null;
  if (!same(signature, sign(method + '.' + expires, secret))) return null;
  return { method, expires: Number(expires) };
}

export const isSiteAdmin = (req) => adminSession(req) !== null;

export function sessionCookie(method) {
  const lifetime = method === 'passkey' ? passkeyLifetime : keyLifetime;
  const expires = String(Math.floor(Date.now() / 1000) + lifetime);
  const value = `${method}.${expires}.${sign(method + '.' + expires, sessionSecret())}`;
  return `${cookieName}=${value}; Path=/; Max-Age=${lifetime}; Secure; HttpOnly; SameSite=Strict`;
}

export const clearSessionCookie = () => `${cookieName}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`;


// Wrong admin keys from one address, counted across every route that takes the key
// (the /admin/ sign-in and the instructor headers used by scripts/live-deck.mjs).
// Ten in 15 minutes pauses key checks from that address.
const failLimit = 10;
const failWindow = 15 * 60;
const failKey = (req) => 'site:admin:fails:' + clientIp(req);

export async function keyLockedOut(req) {
  if (!storageReady()) return false;
  try {
    return Number(await redis(['GET', failKey(req)]) || 0) >= failLimit;
  } catch {
    return false;
  }
}

export async function noteKeyFailure(req) {
  if (!storageReady()) return;
  try {
    if (Number(await redis(['INCR', failKey(req)])) === 1) await redis(['EXPIRE', failKey(req), failWindow]);
  } catch {}
}

// The keys an instructor script may send: the site admin key, and POLL_ADMIN_KEY
// while older shells still export that name.
export const instructorKeys = () => [...new Set([adminKey(), process.env.POLL_ADMIN_KEY || ''])].filter(Boolean);

// 'ok', 'wrong' or 'locked'. A wrong key is counted and answered a little slowly.
export async function checkKey(req, provided, accepted = [adminKey()]) {
  if (await keyLockedOut(req)) return 'locked';
  const value = typeof provided === 'string' ? provided.trim() : '';
  if (value && accepted.some((k) => k && same(value, k))) return 'ok';
  await noteKeyFailure(req);
  await new Promise((resolve) => setTimeout(resolve, 600));
  return 'wrong';
}

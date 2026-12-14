import { randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import {
  adminKey, adminSession, clearSessionCookie, readCookie, same, sessionCookie,
} from './_admin-auth.js';

// Site admin sign-in: passkeys first, the admin key as a way back in.
// Passkeys and sign-in history live in the same Upstash Redis as the polls.
//
// GET  ?action=session            { signedIn, method, passkeys, configured }
// POST ?action=signin             { key } -> 12 hour session
// POST ?action=passkey-options    -> WebAuthn request options (anyone)
// POST ?action=passkey-signin     { credential } -> 14 day session
// POST ?action=signout
// Signed in only:
// GET  ?action=passkeys           { passkeys, history }
// POST ?action=register-options   -> WebAuthn creation options
// POST ?action=register           { credential, name }
// POST ?action=passkey-rename     { id, name }
// POST ?action=passkey-delete     { id }
const rpID = process.env.ADMIN_RP_ID || 'jamesblair.me';
const origins = (process.env.ADMIN_ORIGINS || 'https://www.jamesblair.me,https://jamesblair.me').split(',');
const passkeysKey = 'site:admin:passkeys';
const historyKey = 'site:admin:history';
const challengeCookie = '__Secure-site-admin-challenge';
const challengeTtl = 300;
const maxPasskeys = 20;
// Every passkey belongs to the one admin account.
const userID = new TextEncoder().encode('jamesblair.me-admin');

function bodyOf(req) {
  const input = req.body;
  if (!input) return {};
  try {
    const parsed = typeof input === 'string' ? JSON.parse(input) : input;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && JSON.stringify(parsed).length < 20000 ? parsed : {};
  } catch {
    return {};
  }
}

const storageReady = () => Boolean((process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
  (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN));

async function redis(command) {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  const response = await fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(command), signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Storage unavailable');
  const data = await response.json();
  if (data.error) throw new Error('Storage command failed');
  return data.result;
}

async function allPasskeys() {
  const out = [];
  for (const raw of await redis(['HVALS', passkeysKey]) || []) {
    try { out.push(JSON.parse(raw)); } catch {}
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

const publicPasskey = ({ id, name, createdAt, lastUsedAt, backedUp }) => ({ id, name, createdAt, lastUsedAt, backedUp });
const cleanName = (value, fallback) => {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return name || fallback;
};

function deviceHint(req) {
  const agent = String(req.headers['user-agent'] || '');
  const os = /iPhone|iPad/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'macOS'
    : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'Unknown device';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome'
    : /Safari\//.test(agent) ? 'Safari' : '';
  return browser ? `${browser} on ${os}` : os;
}

// Best effort: a storage outage must never stop a sign-in.
async function remember(req, method, detail) {
  if (!storageReady()) return;
  const entry = { at: Date.now(), method, detail: detail || '', device: deviceHint(req),
    place: [req.headers['x-vercel-ip-city'], req.headers['x-vercel-ip-country']].filter(Boolean).map(decodeURIComponent).join(', ') };
  try {
    await redis(['LPUSH', historyKey, JSON.stringify(entry)]);
    await redis(['LTRIM', historyKey, 0, 24]);
  } catch {}
}

async function history() {
  const rows = await redis(['LRANGE', historyKey, 0, 24]) || [];
  return rows.map((row) => { try { return JSON.parse(row); } catch { return null; } }).filter(Boolean);
}

// Challenges are single use: stored under a random id that rides in a
// short-lived cookie, and deleted when read.
async function newChallenge(res, purpose, challenge) {
  const id = randomBytes(18).toString('base64url');
  await redis(['SET', 'site:admin:challenge:' + id, purpose + ':' + challenge, 'EX', challengeTtl]);
  res.setHeader('Set-Cookie', `${challengeCookie}=${id}; Path=/api/admin; Max-Age=${challengeTtl}; Secure; HttpOnly; SameSite=Strict`);
}

async function takeChallenge(req, purpose) {
  const id = readCookie(req, challengeCookie);
  if (!/^[\w-]{24}$/.test(id)) return '';
  const stored = await redis(['GETDEL', 'site:admin:challenge:' + id]);
  return typeof stored === 'string' && stored.startsWith(purpose + ':') ? stored.slice(purpose.length + 1) : '';
}

const clearChallenge = `${challengeCookie}=; Path=/api/admin; Max-Age=0; Secure; HttpOnly; SameSite=Strict`;

async function tooManyFailures(req) {
  if (!storageReady()) return false;
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  try {
    const count = await redis(['GET', 'site:admin:fails:' + ip]);
    return Number(count || 0) >= 10;
  } catch {
    return false;
  }
}

async function noteFailure(req) {
  if (!storageReady()) return;
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  try {
    const key = 'site:admin:fails:' + ip;
    if (Number(await redis(['INCR', key])) === 1) await redis(['EXPIRE', key, 15 * 60]);
  } catch {}
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const fail = (status, error) => res.status(status).json({ error });
  const action = req.query?.action;
  const key = adminKey();
  if (!key) return fail(503, 'Admin sign-in is not configured. Set ADMIN_KEY in Vercel.');
  const session = adminSession(req);

  if (req.method === 'GET' && action === 'session') {
    let passkeys = 0;
    if (storageReady()) { try { passkeys = Number(await redis(['HLEN', passkeysKey])) || 0; } catch {} }
    return res.status(200).json({ signedIn: Boolean(session), method: session?.method || null,
      expiresAt: session ? session.expires * 1000 : null, passkeys, passkeysReady: storageReady() });
  }
  if (req.method === 'GET' && action === 'passkeys') {
    if (!session) return fail(401, 'Sign in first.');
    if (!storageReady()) return res.status(200).json({ passkeys: [], history: [] });
    try {
      return res.status(200).json({ passkeys: (await allPasskeys()).map(publicPasskey), history: await history() });
    } catch {
      return fail(503, 'Passkey storage is unavailable right now.');
    }
  }
  if (req.method !== 'POST') return fail(405, 'Method not allowed.');
  if (!origins.includes(req.headers.origin)) return fail(403, 'Open the admin page on jamesblair.me.');
  const input = bodyOf(req);

  if (action === 'signout') {
    res.setHeader('Set-Cookie', clearSessionCookie());
    return res.status(200).json({ signedIn: false });
  }

  if (action === 'signin') {
    if (await tooManyFailures(req)) return fail(429, 'Too many wrong keys. Try again in 15 minutes.');
    if (!same(typeof input.key === 'string' ? input.key.trim() : '', key)) {
      await noteFailure(req);
      await new Promise((resolve) => setTimeout(resolve, 600));
      return fail(401, 'That admin key is not correct.');
    }
    await remember(req, 'key');
    res.setHeader('Set-Cookie', sessionCookie('key'));
    return res.status(200).json({ signedIn: true, method: 'key' });
  }

  if (!storageReady()) return fail(503, 'Passkeys need the site storage. Use the admin key for now.');

  try {
    if (action === 'passkey-options') {
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', timeout: challengeTtl * 1000 });
      await newChallenge(res, 'signin', options.challenge);
      return res.status(200).json(options);
    }

    if (action === 'passkey-signin') {
      const response = input.credential;
      const expected = await takeChallenge(req, 'signin');
      res.setHeader('Set-Cookie', clearChallenge);
      if (!expected) return fail(400, 'That sign-in took too long. Try again.');
      if (!response || typeof response.id !== 'string' || response.id.length > 1400) return fail(400, 'Invalid passkey response.');
      const raw = await redis(['HGET', passkeysKey, response.id]);
      if (!raw) {
        await noteFailure(req);
        return fail(401, 'This passkey is not registered for this site. Sign in with the admin key, then add it.');
      }
      const stored = JSON.parse(raw);
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response, expectedChallenge: expected, expectedOrigin: origins, expectedRPID: rpID, requireUserVerification: true,
          credential: { id: stored.id, publicKey: Buffer.from(stored.publicKey, 'base64url'), counter: stored.counter, transports: stored.transports },
        });
      } catch {
        verification = { verified: false };
      }
      if (!verification.verified) {
        await noteFailure(req);
        return fail(401, 'That passkey could not be verified.');
      }
      stored.counter = verification.authenticationInfo.newCounter;
      stored.lastUsedAt = Date.now();
      await redis(['HSET', passkeysKey, stored.id, JSON.stringify(stored)]);
      await remember(req, 'passkey', stored.name);
      res.setHeader('Set-Cookie', [clearChallenge, sessionCookie('passkey')]);
      return res.status(200).json({ signedIn: true, method: 'passkey' });
    }

    // Everything below changes which passkeys can sign in, so it needs a session.
    if (!session) return fail(401, 'Sign in first.');

    if (action === 'register-options') {
      const existing = await allPasskeys();
      if (existing.length >= maxPasskeys) return fail(400, 'Remove an old passkey before adding another.');
      const options = await generateRegistrationOptions({
        rpName: 'jamesblair.me', rpID, userID, userName: 'admin', userDisplayName: 'jamesblair.me admin',
        attestationType: 'none', timeout: challengeTtl * 1000,
        excludeCredentials: existing.map(({ id, transports }) => ({ id, transports })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      await newChallenge(res, 'register', options.challenge);
      return res.status(200).json(options);
    }

    if (action === 'register') {
      const expected = await takeChallenge(req, 'register');
      res.setHeader('Set-Cookie', clearChallenge);
      if (!expected) return fail(400, 'Adding the passkey took too long. Try again.');
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: input.credential, expectedChallenge: expected, expectedOrigin: origins, expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        verification = { verified: false };
      }
      if (!verification.verified) return fail(400, 'That passkey could not be verified.');
      const { credential, credentialBackedUp, credentialDeviceType } = verification.registrationInfo;
      const record = {
        id: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter,
        transports: credential.transports || [], backedUp: credentialBackedUp, deviceType: credentialDeviceType,
        name: cleanName(input.name, deviceHint(req)), createdAt: Date.now(), lastUsedAt: null,
      };
      await redis(['HSET', passkeysKey, record.id, JSON.stringify(record)]);
      return res.status(201).json({ passkey: publicPasskey(record) });
    }

    if (action === 'passkey-rename' || action === 'passkey-delete') {
      if (typeof input.id !== 'string' || !input.id || input.id.length > 1400) return fail(400, 'Invalid passkey.');
      const raw = await redis(['HGET', passkeysKey, input.id]);
      if (!raw) return fail(404, 'That passkey is already gone.');
      if (action === 'passkey-delete') {
        await redis(['HDEL', passkeysKey, input.id]);
        return res.status(200).json({ ok: true });
      }
      const record = JSON.parse(raw);
      record.name = cleanName(input.name, record.name);
      await redis(['HSET', passkeysKey, record.id, JSON.stringify(record)]);
      return res.status(200).json({ passkey: publicPasskey(record) });
    }
    return fail(400, 'Unknown admin action.');
  } catch {
    return fail(503, 'Passkey storage is unavailable right now. The admin key still works.');
  }
}

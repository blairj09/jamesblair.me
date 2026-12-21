import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import admin from '../../api/admin.js';
import pollAdmin, { isAdmin } from '../../api/poll-admin.js';
import polls from '../../api/polls.js';
import rooms from '../../api/poll-room.js';
import { isSiteAdmin } from '../../api/_admin-auth.js';
import { redisHarness } from '../polls/redis-harness.mjs';
import { softAuthenticator } from './authenticator.mjs';

const origin = 'https://www.jamesblair.me';
const key = 'test-instructor-key';

// A tiny browser: keeps cookies between calls like the real one would.
function browser() {
  const jar = new Map();
  const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  async function call(handler, method, action, body, headers = {}) {
    const result = { headers: {} };
    const res = {
      setHeader(name, value) { result.headers[name] = value; },
      status(value) { result.status = value; return res; },
      json(value) { result.body = value; return res; },
    };
    await handler({ method, body, query: { action }, headers: { origin, cookie: cookie(), 'user-agent': 'Mozilla/5.0 (Macintosh; Mac OS X) Safari/605', ...headers } }, res);
    for (const line of [].concat(result.headers['Set-Cookie'] || [])) {
      const [pair, ...attributes] = line.split(';');
      const [name, ...value] = pair.split('=');
      if (attributes.some((a) => a.trim() === 'Max-Age=0')) jar.delete(name); else jar.set(name, value.join('='));
    }
    return result;
  }
  return { call, cookie, jar, request: () => ({ headers: { cookie: cookie() } }) };
}

describe('site admin sign-in without storage', () => {
  const saved = { ...process.env };
  before(() => {
    for (const name of ['UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_TOKEN', 'ADMIN_KEY', 'ADMIN_SESSION_SECRET']) delete process.env[name];
    process.env.POLL_ADMIN_KEY = key;
  });
  after(() => {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  });

  test('the admin key still works when passkey storage is down', async () => {
    const b = browser();
    assert.equal((await b.call(admin, 'POST', 'signin', { key: 'wrong' })).status, 401);
    const ok = await b.call(admin, 'POST', 'signin', { key });
    assert.equal(ok.status, 200);
    assert.ok(isSiteAdmin(b.request()));
    const session = await b.call(admin, 'GET', 'session');
    assert.deepEqual([session.body.signedIn, session.body.method, session.body.passkeysReady], [true, 'key', false]);
    assert.equal((await b.call(admin, 'POST', 'passkey-options', {})).status, 503);
  });

  test('rejects forged, expired and cross-site requests', async () => {
    const b = browser();
    b.jar.set('__Host-site-admin', `passkey.${Math.floor(Date.now() / 1000) + 999}.forged`);
    assert.equal(isSiteAdmin(b.request()), false);
    b.jar.set('__Host-site-admin', `key.1000000000.x`);
    assert.equal(isSiteAdmin(b.request()), false);
    assert.equal((await b.call(admin, 'POST', 'signin', { key }, { origin: 'https://evil.example' })).status, 403);
  });

  test('changing ADMIN_SESSION_SECRET signs every browser out', async () => {
    const b = browser();
    await b.call(admin, 'POST', 'signin', { key });
    process.env.ADMIN_SESSION_SECRET = 'rotated';
    assert.equal(isSiteAdmin(b.request()), false);
    delete process.env.ADMIN_SESSION_SECRET;
  });
});

describe('poll admin on the shared session', () => {
  const saved = { ...process.env };
  // The poll admin wants storage configured; these calls never reach it.
  before(() => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://poll-test.invalid';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-only';
    process.env.POLL_ADMIN_KEY = key;
  });
  after(() => {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  });

  test('the shared session opens the poll admin, and signing out closes both', async () => {
    const b = browser();
    await b.call(admin, 'POST', 'signin', { key });
    assert.ok(isAdmin(b.request(), key));
    assert.equal((await b.call(pollAdmin, 'GET', 'session')).body.signedIn, true);
    await b.call(pollAdmin, 'POST', 'signout', {});
    assert.equal(isSiteAdmin(b.request()), false);
  });

  test('the poll admin no longer takes a key, so every key sign-in goes through /admin/', async () => {
    const b = browser();
    assert.equal((await b.call(pollAdmin, 'POST', 'signin', { key })).status, 401);
    assert.equal((await b.call(admin, 'GET', 'session')).body.signedIn, false);
  });

});

describe('passkeys', { skip: process.env.POLL_TEST_REDIS !== '1' }, () => {
  let redis;
  before(async () => { redis = await redisHarness(); });
  after(async () => { await redis.close(); });

  test('register with a key session, then sign in with only the passkey', async () => {
    const device = softAuthenticator();
    const stranger = browser();
    assert.equal((await stranger.call(admin, 'POST', 'register-options', {})).status, 401);

    const setup = browser();
    await setup.call(admin, 'POST', 'signin', { key });
    const options = await setup.call(admin, 'POST', 'register-options', {});
    assert.equal(options.status, 200);
    assert.equal(options.body.rp.id, 'jamesblair.me');
    assert.equal(options.body.authenticatorSelection.userVerification, 'required');
    const added = await setup.call(admin, 'POST', 'register', { credential: device.register(options.body), name: 'Test Mac' });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.passkey.name, 'Test Mac');
    assert.equal(added.body.passkey.backedUp, true);

    // The challenge is single use.
    assert.equal((await setup.call(admin, 'POST', 'register', { credential: device.register(options.body) })).status, 400);

    const fresh = browser();
    const request = await fresh.call(admin, 'POST', 'passkey-options', {});
    const signedIn = await fresh.call(admin, 'POST', 'passkey-signin', { credential: device.signIn(request.body) });
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    const session = await fresh.call(admin, 'GET', 'session');
    assert.deepEqual([session.body.method, session.body.passkeys], ['passkey', 1]);
    assert.ok(isAdmin(fresh.request(), key));

    const list = await fresh.call(admin, 'GET', 'passkeys');
    assert.equal(list.body.passkeys[0].name, 'Test Mac');
    assert.ok(list.body.passkeys[0].lastUsedAt);
    assert.deepEqual(list.body.history.map((row) => row.method), ['passkey', 'key']);
    assert.equal(list.body.passkeys[0].publicKey, undefined);
  });

  test('rejects a replayed assertion, the wrong origin and an unknown passkey', async () => {
    const device = softAuthenticator();
    const setup = browser();
    await setup.call(admin, 'POST', 'signin', { key });
    const options = await setup.call(admin, 'POST', 'register-options', {});
    await setup.call(admin, 'POST', 'register', { credential: device.register(options.body) });

    const b = browser();
    const first = await b.call(admin, 'POST', 'passkey-options', {});
    const assertion = device.signIn(first.body);
    assert.equal((await b.call(admin, 'POST', 'passkey-signin', { credential: assertion })).status, 200);
    const second = await b.call(admin, 'POST', 'passkey-options', {});
    assert.equal((await b.call(admin, 'POST', 'passkey-signin', { credential: assertion })).status, 401, 'old challenge');

    const phish = browser();
    const phishOptions = await phish.call(admin, 'POST', 'passkey-options', {});
    assert.equal((await phish.call(admin, 'POST', 'passkey-signin',
      { credential: device.signIn(phishOptions.body, 'https://jamesblair.me.evil.example') })).status, 401);

    const unknown = browser();
    const unknownOptions = await unknown.call(admin, 'POST', 'passkey-options', {});
    assert.equal((await unknown.call(admin, 'POST', 'passkey-signin',
      { credential: softAuthenticator().signIn(unknownOptions.body) })).status, 401);
    assert.equal(second.status, 200);
  });

  test('rename and remove', async () => {
    const device = softAuthenticator();
    const b = browser();
    await b.call(admin, 'POST', 'signin', { key });
    const options = await b.call(admin, 'POST', 'register-options', {});
    const { body } = await b.call(admin, 'POST', 'register', { credential: device.register(options.body) });
    assert.equal(body.passkey.name, 'Safari on macOS');
    const renamed = await b.call(admin, 'POST', 'passkey-rename', { id: body.passkey.id, name: '  Work   laptop ' });
    assert.equal(renamed.body.passkey.name, 'Work laptop');
    assert.equal((await b.call(admin, 'POST', 'passkey-delete', { id: body.passkey.id })).status, 200);

    const later = browser();
    const request = await later.call(admin, 'POST', 'passkey-options', {});
    assert.equal((await later.call(admin, 'POST', 'passkey-signin', { credential: device.signIn(request.body) })).status, 401);
  });

  test('ten wrong keys from one address pause key sign-in there', async () => {
    const b = browser();
    const from = { 'x-forwarded-for': '203.0.113.9' };
    for (let i = 0; i < 10; i++) await b.call(admin, 'POST', 'signin', { key: 'nope' + i }, from);
    assert.equal((await b.call(admin, 'POST', 'signin', { key }, from)).status, 429);
    assert.equal((await b.call(admin, 'POST', 'signin', { key }, { 'x-forwarded-for': '203.0.113.10' })).status, 200);
  });

  test('wrong instructor keys on the poll routes count toward the same lockout', async () => {
    const b = browser();
    const from = { 'x-forwarded-for': '203.0.113.20' };
    const create = { action: 'create', question: 'Pick one', options: ['A', 'B'] };
    for (let i = 0; i < 5; i++) {
      assert.equal((await b.call(polls, 'POST', undefined, create, { ...from, 'x-poll-admin': 'nope' + i })).status, 401);
      assert.equal((await b.call(rooms, 'POST', undefined, { title: 'Room', polls: ['a'.repeat(24)] }, { ...from, 'x-poll-admin': 'nope' + i })).status, 401);
    }
    assert.equal((await b.call(polls, 'POST', undefined, create, { ...from, 'x-poll-admin': key })).status, 429);
    assert.equal((await b.call(admin, 'POST', 'signin', { key }, from)).status, 429);
    assert.equal((await b.call(polls, 'POST', undefined, create, { 'x-forwarded-for': '203.0.113.21', 'x-poll-admin': key })).status, 201);
  });

  test('the polls page creates polls with the admin session instead of a key', async () => {
    const b = browser();
    const create = { action: 'create', question: 'Pick one', options: ['A', 'B'] };
    const site = { host: 'www.jamesblair.me' };
    const signedOut = await b.call(polls, 'POST', undefined, create, site);
    assert.deepEqual([signedOut.status, signedOut.body.code], [401, 'SIGN_IN']);
    await b.call(admin, 'POST', 'signin', { key });
    const made = await b.call(polls, 'POST', undefined, create, site);
    assert.equal(made.status, 201);
    assert.match(made.body.hostToken, /^[a-f0-9]{64}$/);
    // The session only counts on this site's own pages.
    assert.equal((await b.call(polls, 'POST', undefined, create, { ...site, origin: 'https://evil.example' })).status, 401);
  });
});

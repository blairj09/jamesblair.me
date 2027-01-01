import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import polls from '../../api/polls.js';
import rooms from '../../api/poll-room.js';
import presenter from '../../api/poll-presenter.js';
import adminApi from '../../api/poll-admin.js';
import siteAdmin from '../../api/admin.js';
import { redisHarness } from './redis-harness.mjs';

const admin = 'test-instructor-key';
const origin = 'https://www.jamesblair.me';

async function call(handler, method, body, { query = {}, headers = {} } = {}) {
  const result = { headers: {} };
  const res = {
    setHeader(key, value) { result.headers[key] = value; },
    status(value) { result.status = value; return res; },
    json(value) { result.body = value; return res; },
    send(value) { result.body = value; return res; },
  };
  await handler({ method, body, headers, query }, res);
  return result;
}

describe('hosted presenter with any set of review polls', { skip: process.env.POLL_TEST_REDIS !== '1' }, () => {
  let redis;
  let room;
  let cookie;
  const made = {};
  const act = (action, body) => call(presenter, 'POST', body, { query: { room: room.id, action }, headers: { origin, cookie } });

  before(async () => {
    redis = await redisHarness();
    for (const [slug, correct] of [['method', 1], ['p-value', 0]]) {
      made[slug] = (await call(polls, 'POST', { action: 'create', question: slug + '?', options: ['A', 'B'], correct },
        { headers: { 'x-poll-admin': admin } })).body;
    }
    room = (await call(rooms, 'POST', { title: 'Review', polls: [made.method.id, made['p-value'].id] },
      { headers: { 'x-poll-admin': admin } })).body;
    const code = 'c'.repeat(36);
    const provision = await call(presenter, 'POST', {
      code, roomToken: room.hostToken, deck: '<!doctype html><aside id="live-panel"></aside>',
      polls: Object.fromEntries(Object.entries(made).map(([slug, p]) => [slug, { id: p.id, hostToken: p.hostToken }])),
      follow: { 'type-i': 'p-value' },
    }, { query: { room: room.id, action: 'provision' }, headers: { 'x-poll-admin': admin } });
    assert.equal(provision.status, 200, JSON.stringify(provision.body));
    const signin = await call(presenter, 'POST', { code }, { query: { room: room.id, action: 'signin' }, headers: { origin } });
    cookie = signin.headers['Set-Cookie'].split(';')[0];
  });
  after(async () => { if (redis) await redis.close(); });

  test('rejects follow slides that point at unknown polls', async () => {
    const bad = await call(presenter, 'POST', {
      code: 'd'.repeat(36), roomToken: room.hostToken, deck: '<!doctype html><aside id="live-panel"></aside>',
      polls: { method: { id: made.method.id, hostToken: made.method.hostToken } }, follow: { extra: 'missing' },
    }, { query: { room: room.id, action: 'provision' }, headers: { 'x-poll-admin': admin } });
    assert.equal(bad.status, 400);
  });
  test('slides drive the room, follow slides keep their poll, and reveal scores it', async () => {
    assert.equal((await act('slide', { slide: 'method' })).body.pollSlug, 'method');
    const follow = (await act('slide', { slide: 'type-i' })).body;
    assert.equal(follow.pollSlug, 'p-value');
    assert.equal(follow.current, made['p-value'].id);
    assert.equal((await act('slide', { slide: 'start' })).body.pollSlug, '');
    await act('slide', { slide: 'p-value' });
    const voter = 'student-browser-0000000009';
    await call(rooms, 'POST', { name: 'Kai' }, { query: { id: room.id, action: 'join' }, headers: { 'x-poll-voter': voter } });
    await call(polls, 'POST', { option: 0 }, { query: { id: made['p-value'].id }, headers: { 'x-poll-voter': voter } });
    const revealed = await act('control', { poll: 'p-value', operation: 'reveal' });
    assert.equal(revealed.body.revealed, true);
    assert.equal((await act('results', { poll: 'p-value' })).body.correct, 0);
    const board = (await call(rooms, 'GET', null, { query: { id: room.id, board: '1' } })).body.leaderboard;
    assert.equal(board[0].name, 'Kai');
    assert.ok(board[0].score >= 99);
  });
  test('a public deck provisions without a stored copy and runs on admin sign-in alone', async () => {
    const text = (await call(polls, 'POST', { action: 'create', type: 'text', question: 'One word?' },
      { headers: { 'x-poll-admin': admin } })).body;
    const open = (await call(rooms, 'POST', { title: 'Talk', polls: [text.id] }, { headers: { 'x-poll-admin': admin } })).body;
    const provision = await call(presenter, 'POST', {
      code: 'e'.repeat(36), roomToken: open.hostToken, polls: { words: { id: text.id, hostToken: text.hostToken } },
    }, { query: { room: open.id, action: 'provision' }, headers: { 'x-poll-admin': admin } });
    assert.equal(provision.status, 200, JSON.stringify(provision.body));
    const page = await call(presenter, 'GET', null, { query: { room: open.id }, headers: {} });
    assert.match(String(page.body), /Instructor sign-in/);
    const signin = await call(siteAdmin, 'POST', { key: admin }, { query: { action: 'signin' }, headers: { origin } });
    const adminCookie = signin.headers['Set-Cookie'].split(';')[0];
    const run = (action, body) => call(presenter, 'POST', body, { query: { room: open.id, action }, headers: { origin, cookie: adminCookie } });
    assert.equal((await run('slide', { slide: 'words' })).body.pollSlug, 'words');
    assert.equal((await call(presenter, 'POST', { slide: 'words' }, { query: { room: open.id, action: 'slide' }, headers: { origin } })).status, 403);
    assert.equal((await run('control', { poll: 'words', operation: 'display', display: 'pie' })).status, 400);
    assert.equal((await run('control', { poll: 'words', operation: 'display', display: 'cloud' })).status, 200);
    const result = (await run('results', { poll: 'words' })).body;
    assert.equal(result.type, 'text');
    assert.equal(result.display, 'cloud');
  });
  test('the hosted page gives every deck script the response nonce', async () => {
    const page = await call(presenter, 'GET', null, { query: { room: room.id }, headers: { cookie } });
    const csp = page.headers['Content-Security-Policy'];
    const nonce = csp.match(/nonce-([\w-]+)/)[1];
    assert.match(csp, /'strict-dynamic'/);
    assert.ok(String(page.body).includes('<aside id="live-panel">'));
    const linked = await call(presenter, 'POST', {
      code: 'f'.repeat(36), roomToken: room.hostToken,
      deck: '<!doctype html><script src="/stat-121/polls/live-deck.js" defer></script><script>1</script>',
      polls: { method: { id: made.method.id, hostToken: made.method.hostToken } },
    }, { query: { room: room.id, action: 'provision' }, headers: { 'x-poll-admin': admin } });
    assert.equal(linked.status, 200);
    const html = String((await call(presenter, 'GET', null, { query: { room: room.id }, headers: { cookie } })).body);
    assert.equal((html.match(/<script nonce="[\w-]+"/g) || []).length, 2);
    assert.ok(nonce);
  });
});

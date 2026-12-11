import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import polls from '../../api/polls.js';
import rooms from '../../api/poll-room.js';
import presenter from '../../api/poll-presenter.js';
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
    assert.equal(board[0].score, 15);
  });
});

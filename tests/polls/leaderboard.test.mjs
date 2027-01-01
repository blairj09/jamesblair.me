import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import polls from '../../api/polls.js';
import rooms from '../../api/poll-room.js';
import adminApi from '../../api/poll-admin.js';
import siteAdmin from '../../api/admin.js';
import { cleanName } from '../../api/_poll-names.js';
import { pointsFor } from '../../api/_leaderboard.js';
import { redisHarness } from './redis-harness.mjs';

const admin = 'test-instructor-key';
const student = (n) => `student-browser-${String(n).padStart(10, '0')}`;
const hash = (value) => createHash('sha256').update(value).digest('hex');

async function call(handler, method, body, { query = {}, headers = {} } = {}) {
  const result = { headers: {} };
  const res = {
    setHeader(key, value) { result.headers[key] = value; },
    status(value) { result.status = value; return res; },
    json(value) { result.body = value; return res; },
  };
  await handler({ method, body, headers, query }, res);
  return result;
}

describe('leaderboard scoring rules', () => {
  test('gives 100 at once, 50 at the limit, and 0 for wrong answers', () => {
    assert.equal(pointsFor(true, 0, 60), 100);
    assert.equal(pointsFor(true, 36000, 60), 70);
    assert.equal(pointsFor(true, 60000, 60), 50);
    assert.equal(pointsFor(true, 600000, 60), 50);
    assert.equal(pointsFor(false, 0, 60), 0);
  });
  test('accepts ordinary names and blocks offensive or malformed ones', () => {
    for (const name of ['Cassidy', 'Hitchcock', 'Ana Lee', 'Mr. Bean', 'Team 7']) assert.ok(cleanName(name).name, name);
    for (const name of ['x', 'f u c k', 'B1tch', '<script>', 'a'.repeat(21), 'Big Dick']) assert.ok(cleanName(name).error, name);
    assert.equal(cleanName('  Ana   Lee ').name, 'Ana Lee');
    assert.equal(cleanName('ANA lee').key, cleanName('Ana Lee').key);
  });
});

describe('review leaderboard on real Redis', { skip: process.env.POLL_TEST_REDIS !== '1' }, () => {
  let redis;
  let room;
  let q1;
  let q2;
  let clock = 1_800_000_000_000;
  const realNow = Date.now;
  const join = (n, name) => call(rooms, 'POST', { name }, { query: { id: room.id, action: 'join' }, headers: { 'x-poll-voter': student(n) } });
  const vote = (poll, n, option) => call(polls, 'POST', { option }, { query: { id: poll.id }, headers: { 'x-poll-voter': student(n) } });
  const show = (poll) => call(rooms, 'PATCH', { current: poll ? poll.id : '' }, { query: { id: room.id }, headers: { 'x-room-host': room.hostToken } });
  const reveal = (poll, revealed = true) => call(polls, 'PATCH', { revealed }, { query: { id: poll.id }, headers: { 'x-poll-host': poll.hostToken } });
  const board = (n) => call(rooms, 'GET', null, { query: { id: room.id, board: '1' }, headers: n ? { 'x-poll-voter': student(n) } : {} });

  before(async () => {
    redis = await redisHarness();
    Date.now = () => clock;
    const create = (question, correct, limit) => call(polls, 'POST',
      { action: 'create', question, options: ['A', 'B', 'C'], correct, limit }, { headers: { 'x-poll-admin': admin } });
    q1 = (await create('First?', 1, 20)).body;
    q2 = (await create('Second?', 2)).body;
    const made = await call(rooms, 'POST', { title: 'Final review', polls: [q1.id, q2.id] }, { headers: { 'x-poll-admin': admin } });
    assert.equal(made.status, 201);
    room = made.body;
  });
  after(async () => { Date.now = realNow; if (redis) await redis.close(); });

  test('rejects invalid scoring settings when creating a poll', async () => {
    for (const extra of [{ correct: 3 }, { correct: -1 }, { correct: '1' }, { limit: 2 }]) {
      const result = await call(polls, 'POST', { action: 'create', question: 'Q?', options: ['A', 'B'], ...extra },
        { headers: { 'x-poll-admin': admin } });
      assert.equal(result.status, 400);
    }
  });
  test('players register unique, moderated names', async () => {
    assert.equal((await join(1, 'Ada')).status, 200);
    assert.equal((await join(2, 'ada')).status, 409);
    assert.equal((await join(2, 'Sh1t head')).status, 400);
    assert.equal((await join(2, 'Grace')).status, 200);
    assert.equal((await join(3, 'Linus')).status, 200);
    assert.equal((await join(1, 'Ada L')).body.me.name, 'Ada L');
    assert.equal((await join(4, 'Ada')).status, 200, 'a renamed player frees the old name');
    assert.equal((await board()).body.players, 4);
  });
  test('scores correct answers by speed and hides them until reveal', async () => {
    await show(q1);
    clock += 2000; await vote(q1, 1, 1);    // correct after 2 s of a 20 s limit
    clock += 8000; await vote(q1, 2, 1);    // correct after 10 s
    await vote(q1, 3, 0);                   // wrong
    const before = await board(1);
    assert.equal(before.body.me.score, 0);
    assert.equal((await call(polls, 'GET', null, { query: { id: q1.id }, headers: { 'x-poll-voter': student(1) } })).body.correct, undefined);
    await reveal(q1);
    const read = (await call(polls, 'GET', null, { query: { id: q1.id }, headers: { 'x-poll-voter': student(1) } })).body;
    assert.equal(read.correct, 1);
    assert.equal(read.points, 95);
    const after = (await board(2)).body;
    assert.deepEqual(after.leaderboard.map((p) => [p.name, p.score]), [['Ada L', 95], ['Grace', 75], ['Ada', 0], ['Linus', 0]]);
    assert.equal(after.me.rank, 2);
    assert.equal(after.leaderboard[0].voter, undefined, 'public board hides player IDs');
  });
  test('revealing twice does not double count', async () => {
    await reveal(q1, false);
    await reveal(q1, true);
    assert.equal((await board(1)).body.me.score, 95);
  });
  test('keeps the first time a question was shown when it is shown again', async () => {
    await show(q2);
    clock += 30000;
    await show(q1);
    await show(q2);
    await vote(q2, 3, 2);                   // 30 s into a 60 s default limit
    await reveal(q2);
    const top = (await board()).body.leaderboard;
    assert.deepEqual(top.slice(0, 3).map((p) => [p.name, p.score]), [['Ada L', 95], ['Grace', 75], ['Linus', 75]]);
    assert.equal(top[1].name, 'Grace', 'ties go to the faster total answer time');
  });
  test('admin can rename and remove players and reset scores', async () => {
    const origin = 'https://www.jamesblair.me';
    const signin = await call(siteAdmin, 'POST', { key: admin }, { query: { action: 'signin' }, headers: { origin } });
    const cookie = signin.headers['Set-Cookie'].split(';')[0];
    const act = (action, body) => call(adminApi, 'POST', body, { query: { action }, headers: { origin, cookie } });
    const list = await call(adminApi, 'GET', null, { query: { action: 'list' }, headers: { cookie } });
    const listed = list.body.rooms.find((r) => r.id === room.id);
    const grace = listed.players.find((p) => p.name === 'Grace');
    assert.equal(grace.score, 75);
    assert.equal(list.body.polls.find((p) => p.id === q1.id).correct, 1);
    assert.equal((await act('player-rename', { room: room.id, voter: grace.voter, name: 'Ada L' })).status, 409);
    assert.equal((await act('player-rename', { room: room.id, voter: grace.voter, name: 'Fuuck' })).status, 400);
    assert.equal((await act('player-rename', { room: room.id, voter: grace.voter, name: 'Grace H' })).status, 200);
    assert.equal((await board(2)).body.me.name, 'Grace H');
    assert.equal((await act('player-remove', { room: room.id, voter: grace.voter })).status, 200);
    const removed = (await board(2)).body;
    assert.equal(removed.me, undefined);
    assert.equal(removed.removed, true);
    assert.equal((await join(2, 'Grace again')).status, 403);
    assert.equal((await join(5, 'Grace')).status, 200, 'the removed name is free again');
    assert.equal((await act('scores-reset', { room: room.id })).status, 200);
    assert.ok((await board()).body.leaderboard.every((p) => p.score === 0));
    const q1After = (await call(polls, 'GET', null, { query: { id: q1.id }, headers: { 'x-poll-voter': student(1) } })).body;
    assert.equal(q1After.total, 0);
    assert.equal(q1After.revealed, false);
    clock += 5000;
    await show(q1);
    await call(polls, 'PATCH', { open: true }, { query: { id: q1.id }, headers: { 'x-poll-host': q1.hostToken } });
    await vote(q1, 1, 1);
    await reveal(q1);
    assert.equal((await board(1)).body.me.score, 100, 'a reset question is timed from when it is shown again');
  });
});

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import polls from '../../api/polls.js';
import rooms from '../../api/poll-room.js';
import presenter from '../../api/poll-presenter.js';
import adminApi from '../../api/poll-admin.js';
import siteAdmin from '../../api/admin.js';
import { cleanAnswer } from '../../api/_text-answers.js';
import { readDeck } from '../../scripts/live-deck.mjs';
import { redisHarness } from './redis-harness.mjs';

const admin = 'test-instructor-key';
const origin = 'https://www.jamesblair.me';
const student = (n) => `text-browser-${String(n).padStart(10, '0')}`;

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

describe('free-text answers', () => {
  test('groups answers that differ only in case, spacing, or punctuation', () => {
    assert.deepEqual(cleanAnswer('  Standard   Error! '), { text: 'Standard Error!', key: 'standard error' });
    assert.equal(cleanAnswer('standard error').key, cleanAnswer('Standard Error.').key);
  });
  test('rejects empty, long, markup, and offensive answers', () => {
    for (const value of ['', '   ', '!!!', 'x'.repeat(41), '<b>hi</b>', 'sh1t', 'what the fuck', 42]) {
      assert.ok(cleanAnswer(value).error, String(value));
    }
    for (const value of ['p-value', 'Hello there', 'Sample size n = 30', 'Cassidy']) assert.ok(cleanAnswer(value).text, value);
  });
  test('review decks can mark a slide as a text question', () => {
    const deck = `<div id="live-panel"></div>
      <article class="slide" id="warmup"><form data-poll data-poll-type="text"><legend>One word for statistics?</legend></form></article>
      <article class="slide" id="q1"><form data-poll><legend>Pick</legend><button class="choice">A</button><button class="choice" data-correct>B</button></form></article>`;
    const { polls: found, problems } = readDeck(deck);
    assert.deepEqual(problems, []);
    assert.equal(found[0].type, 'text');
    assert.equal(found[0].question, 'One word for statistics?');
    assert.equal(found[1].correct, 1);
  });
});

describe('free-text polls on real Redis', { skip: process.env.POLL_TEST_REDIS !== '1' }, () => {
  let redis;
  let poll;
  let cookie;
  const answer = (n, text) => call(polls, 'POST', { text }, { query: { id: poll.id }, headers: { 'x-poll-voter': student(n) } });
  const read = (n, host) => call(polls, 'GET', null, { query: { id: poll.id },
    headers: { ...(n ? { 'x-poll-voter': student(n) } : {}), ...(host ? { 'x-poll-host': poll.hostToken } : {}) } });
  const act = (action, body) => call(adminApi, 'POST', body, { query: { action }, headers: { origin, cookie } });

  before(async () => {
    redis = await redisHarness();
    const made = await call(polls, 'POST', { action: 'create', type: 'text', question: 'One word for this class?' },
      { headers: { 'x-poll-admin': admin } });
    assert.equal(made.status, 201);
    poll = made.body;
    const signin = await call(siteAdmin, 'POST', { key: admin }, { query: { action: 'signin' }, headers: { origin } });
    cookie = signin.headers['Set-Cookie'].split(';')[0];
  });
  after(async () => { if (redis) await redis.close(); });

  test('creates a text poll with no choices and no scoring', async () => {
    assert.equal(poll.type, 'text');
    assert.equal(poll.options, undefined);
    assert.equal(poll.scored, false);
    const bad = await call(polls, 'POST', { action: 'create', type: 'text', question: '' }, { headers: { 'x-poll-admin': admin } });
    assert.equal(bad.status, 400);
  });
  test('takes one answer per student and groups matching answers', async () => {
    assert.equal((await answer(1, 'Fun')).status, 200);
    assert.equal((await answer(2, 'fun!')).status, 200);
    assert.equal((await answer(3, 'Hard')).status, 200);
    assert.equal((await answer(4, 'damn hard')).status, 400);
    assert.equal((await answer(1, 'Changed my mind')).body.alreadyVoted, true);
    const choice = await call(polls, 'POST', { option: 0 }, { query: { id: poll.id }, headers: { 'x-poll-voter': student(5) } });
    assert.equal(choice.status, 400);
    const mine = (await read(2)).body;
    assert.equal(mine.answer, 'fun!');
    assert.equal(mine.total, 3);
  });
  test('keeps the cloud hidden until it is revealed', async () => {
    assert.equal((await read()).body.words, undefined);
    const host = (await read(null, true)).body;
    assert.deepEqual(host.words.map((w) => [w.text, w.count]), [['Fun', 2], ['Hard', 1]]);
    await call(polls, 'PATCH', { revealed: true }, { query: { id: poll.id }, headers: { 'x-poll-host': poll.hostToken } });
    assert.equal((await read()).body.words.length, 2);
  });
  test('the instructor can switch between a bar chart and a word cloud', async () => {
    assert.equal((await read()).body.display, 'bars');
    const host = { 'x-poll-host': poll.hostToken };
    assert.equal((await call(polls, 'PATCH', { display: 'pie' }, { query: { id: poll.id }, headers: host })).status, 400);
    assert.equal((await call(polls, 'PATCH', { display: 'cloud' }, { query: { id: poll.id }, headers: host })).status, 200);
    assert.equal((await read()).body.display, 'cloud');
    assert.equal((await act('update', { id: poll.id, display: 'bars' })).status, 200);
    assert.equal((await read()).body.display, 'bars');
  });
  test('the instructor can hide a word from the cloud and bring it back', async () => {
    assert.equal((await act('text-hide', { id: poll.id, word: 'hard', hidden: true })).status, 200);
    assert.deepEqual((await read()).body.words.map((w) => w.text), ['Fun']);
    const listed = (await call(adminApi, 'GET', null, { query: { action: 'list' }, headers: { cookie } })).body.polls
      .find((p) => p.id === poll.id);
    assert.deepEqual(listed.words.map((w) => [w.text, w.hidden]), [['Fun', false], ['Hard', true]]);
    assert.equal((await act('text-hide', { id: poll.id, word: 'nothing', hidden: true })).status, 404);
    await act('text-hide', { id: poll.id, word: 'hard', hidden: false });
    assert.equal((await read()).body.words.length, 2);
  });
  test('works inside a review room without touching the leaderboard', async () => {
    const room = (await call(rooms, 'POST', { title: 'Warmup', polls: [poll.id] }, { headers: { 'x-poll-admin': admin } })).body;
    await call(rooms, 'POST', { name: 'Ada' }, { query: { id: room.id, action: 'join' }, headers: { 'x-poll-voter': student(6) } });
    await call(rooms, 'PATCH', { current: poll.id }, { query: { id: room.id }, headers: { 'x-room-host': room.hostToken } });
    assert.equal((await answer(6, 'Fun')).status, 200);
    await call(polls, 'PATCH', { revealed: false }, { query: { id: poll.id }, headers: { 'x-poll-host': poll.hostToken } });
    await call(polls, 'PATCH', { revealed: true }, { query: { id: poll.id }, headers: { 'x-poll-host': poll.hostToken } });
    const me = (await call(rooms, 'GET', null, { query: { id: room.id }, headers: { 'x-poll-voter': student(6) } })).body.me;
    assert.equal(me.score, 0);
  });
  test('clearing votes removes every answer and hidden mark', async () => {
    await act('text-hide', { id: poll.id, word: 'hard', hidden: true });
    assert.equal((await act('reset', { id: poll.id })).status, 200);
    const host = (await read(null, true)).body;
    assert.equal(host.total, 0);
    assert.ok(!Array.isArray(host.words) || host.words.length === 0);
    assert.equal((await read(1)).body.answer, undefined);
  });

  test('a signed-in instructor can start a deck without the admin key', async () => {
    const deck = { title: 'Lesson', polls: [
      { slide: 'one', type: 'text', question: 'First?', display: 'cloud' }, { slide: 'two', type: 'text', question: 'Second?' }] };
    const refused = await call(adminApi, 'POST', deck, { query: { action: 'deck-start' }, headers: { origin } });
    assert.equal(refused.status, 401);
    const foreign = await call(adminApi, 'POST', deck, { query: { action: 'deck-start' }, headers: { origin: 'https://evil.example', cookie } });
    assert.equal(foreign.status, 403);
    assert.equal((await act('deck-start', { title: 'Lesson', polls: [] })).status, 400);
    const made = await act('deck-start', deck);
    assert.equal(made.status, 201);
    const present = (action, body, headers = { origin, cookie }) =>
      call(presenter, 'POST', body, { query: { action, room: made.body.room }, headers });
    assert.equal((await present('slide', { slide: 'one' }, { origin })).status, 403);
    const slide = await present('slide', { slide: 'one' });
    assert.equal(slide.body.pollSlug, 'one');
    const state = await call(rooms, 'GET', null, { query: { id: made.body.room } });
    const vote = (voter, text) => call(polls, 'POST', { text }, { query: { id: state.body.current }, headers: { 'x-poll-voter': voter } });
    // One phone, several answers: the lesson page sends each under its own id.
    assert.equal((await vote(student(1) + '-1', 'hopeful')).status, 200);
    assert.equal((await vote(student(1) + '-2', 'busy')).status, 200);
    assert.equal((await vote(student(2) + '-1', 'Hopeful')).status, 200);
    const results = await present('results', { poll: 'one' });
    assert.equal(results.body.display, 'cloud');
    assert.equal(results.body.total, 3);
    assert.deepEqual(results.body.words.map((w) => [w.key, w.count]), [['hopeful', 2], ['busy', 1]]);
    assert.equal((await present('control', { poll: 'one', operation: 'reveal' })).status, 200);
    assert.equal((await vote(student(3) + '-1', 'late')).status, 409);
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readDeck } from '../../scripts/stat-121-review.mjs';

test('reads polls, answers, and follow slides from a review deck', () => {
  const html = `<div id="live-panel"></div>
    <article class="slide" id="q1"><form class="poll" data-poll data-poll-question="Short &amp; sweet?" data-poll-limit="45">
      <legend>Long question</legend>
      <button type="button" class="choice">Yes</button><button type="button" class="choice" data-correct>No <b>way</b></button>
    </form></article>
    <article class="slide" id="q1-answer" data-poll-follow="q1"><p>Because…</p></article>
    <article class="slide" id="intro"><h2>Hi</h2></article>`;
  const deck = readDeck(html);
  assert.deepEqual(deck.polls, [{ slide: 'q1', question: 'Short & sweet?', options: ['Yes', 'No way'], correct: 1, limit: 45 }]);
  assert.deepEqual(deck.follow, { 'q1-answer': 'q1' });
  assert.deepEqual(deck.problems, []);
});

test('the Fall 2026 final review deck parses with one answer per poll', () => {
  const { polls, problems } = readDeck(readFileSync('stat-121/fall-2026/final-review/index.html', 'utf8'));
  assert.equal(polls.length, 16);
  assert.deepEqual(problems, []);
});

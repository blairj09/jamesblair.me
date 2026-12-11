import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readDeck } from '../../scripts/live-deck.mjs';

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

test('reads polls from any deck whose slides carry class="slide" and an id', () => {
  const html = `<script src="/stat-121/polls/live-deck.js" defer></script>
    <section id="cover" class="slide t-dark"><h1>Talk</h1></section>
    <section class="slide t-paper" data-title="Poll" id="ai-use"><div class="slide__inner">
      <form data-poll><legend>Used AI?</legend><button type="button" class="choice">Yes</button><button type="button" class="choice">No</button></form>
    </div></section>
    <div class="slide" id="words"><form data-poll data-poll-type="text"><legend>One word?</legend></form></div>
    <div class="slide__inner" id="not-a-slide"><form data-poll><legend>Ignored</legend></form></div>`;
  const deck = readDeck(html);
  assert.deepEqual(deck.polls.map((poll) => [poll.slide, poll.type || 'choice', poll.correct]),
    [['ai-use', 'choice', null], ['words', 'text', null]]);
  assert.deepEqual(deck.problems, ['ai-use: no choice is marked data-correct (opinion poll, not scored)']);
});

test('flags a deck that does not load the live poll script', () => {
  const { problems } = readDeck('<section class="slide" id="a"><form data-poll><legend>Q</legend><button class="choice" data-correct>A</button><button class="choice">B</button></form></section>');
  assert.ok(problems.some((problem) => problem.includes('live-deck.js')));
});

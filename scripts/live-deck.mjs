#!/usr/bin/env node
// Run live class polls from any HTML slide deck on jamesblair.me.
//
//   node scripts/live-deck.mjs check <deck.html>
//   POLL_ADMIN_KEY=… node scripts/live-deck.mjs start <deck.html> --title "Monday · Sampling"
//   POLL_ADMIN_KEY=… node scripts/live-deck.mjs link <room id>
//
// `start` creates one poll per slide that has a poll form and a room that the
// class joins once (one QR code that follows the slides). Choice polls with a
// data-correct answer are scored for the room's leaderboard; the rest are
// opinion polls.
//
// Public decks (any deck in the repo that is not in a drafts/ folder) are run
// from their own page: open the printed link while signed in to poll admin.
// Private decks (drafts, or --private) are uploaded sealed and opened through a
// one-time hosted presenter link, so answers never sit on a public page. `link`
// prints a fresh private link. Room tokens are kept in .stat-121-review/ (git-ignored).
//
// Deck markup it reads (see stat-121/polls/live-deck.js, which the deck must load):
//   <section|article|div class="slide" id="slug"> … <form data-poll [data-poll-question="Short text"] [data-poll-limit="45"]>
//     <legend>Question</legend> <button class="choice" [data-correct]>Answer</button> …
//   <form data-poll data-poll-type="text"><legend>Question</legend></form> asks for a short typed answer
//     instead, shown as a bar chart or word cloud. Text questions earn no points.
//   <… class="slide" id="answer-slide" data-poll-follow="slug"> keeps that poll live on another slide.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { relative, resolve, sep } from 'node:path';

const site = process.env.STAT121_SITE || 'https://www.jamesblair.me';
const stateDir = new URL('../.stat-121-review/', import.meta.url);

const decode = (html) => html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const clip = (text, max) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text);

export function readDeck(html) {
  const polls = [];
  const follow = {};
  // Each slide runs from its opening tag to the next slide's opening tag.
  const opens = [...html.matchAll(/<(?:article|section|div)\b[^>]*>/g)]
    .filter(([tag]) => /\bclass="(?:[^"]*\s)?slide(?:\s[^"]*)?"/.test(tag) && attr(tag, 'id'));
  for (const [index, match] of opens.entries()) {
    const open = match[0];
    const article = html.slice(match.index, opens[index + 1]?.index ?? html.length);
    const slide = attr(open, 'id');
    const followed = attr(open, 'data-poll-follow');
    if (followed) { follow[slide] = followed; continue; }
    const form = article.match(/<form\b[^>]*\bdata-poll\b[^>]*>[\s\S]*?<\/form>/)?.[0];
    if (!form) continue;
    const formTag = form.match(/<form\b[^>]*>/)[0];
    const choices = [...form.matchAll(/<button\b([^>]*class="[^"]*\bchoice\b[^"]*"[^>]*)>([\s\S]*?)<\/button>/g)];
    const question = decode(attr(formTag, 'data-poll-question') || form.match(/<legend[^>]*>([\s\S]*?)<\/legend>/)?.[1] || '');
    const options = choices.map(([, , text]) => clip(decode(text), 120));
    const correct = choices.findIndex(([, tag]) => /\bdata-correct\b/.test(tag));
    const limit = Number(attr(formTag, 'data-poll-limit')) || undefined;
    if (attr(formTag, 'data-poll-type') === 'text') {
      polls.push({ slide, type: 'text', question: clip(question, 240), options: [], correct: null,
        ...(attr(formTag, 'data-poll-display') === 'cloud' ? { display: 'cloud' } : {}) });
      continue;
    }
    polls.push({ slide, question: clip(question, 240), options, correct: correct >= 0 ? correct : null, limit });
  }
  const problems = [];
  for (const poll of polls) {
    if (!poll.question) problems.push(`${poll.slide}: no question (add a <legend> or data-poll-question)`);
    if (poll.type === 'text') continue;
    if (poll.options.length < 2 || poll.options.length > 6) problems.push(`${poll.slide}: needs 2 to 6 choices`);
    if (new Set(poll.options.map((o) => o.toLowerCase())).size !== poll.options.length) problems.push(`${poll.slide}: two choices have the same text`);
    if (poll.correct === null) problems.push(`${poll.slide}: no choice is marked data-correct (opinion poll, not scored)`);
  }
  for (const [slide, target] of Object.entries(follow)) {
    if (!polls.some((poll) => poll.slide === target)) problems.push(`${slide}: data-poll-follow names "${target}", which has no poll`);
  }
  if (!html.includes('/stat-121/polls/live-deck.js') && !html.includes('id="live-panel"')) {
    problems.push('deck does not load /stat-121/polls/live-deck.js, so it has no live poll controls');
  }
  return { polls, follow, problems };
}

async function request(path, { method = 'GET', headers = {}, body } = {}) {
  const response = await fetch(new URL(path, site), {
    method, signal: AbortSignal.timeout(15000),
    headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path}: ${data.error || 'HTTP ' + response.status}`);
  return data;
}

function adminKey() {
  const key = process.env.POLL_ADMIN_KEY;
  if (!key) throw new Error('Set POLL_ADMIN_KEY in your shell first (it is never saved by this script).');
  return key;
}

async function issueLink(state, key) {
  const code = randomBytes(18).toString('hex');
  const publicLink = state.path ? `${site}${state.path}?room=${state.room.id}` : null;
  await request(`/api/poll-presenter/?room=${state.room.id}&action=provision`, {
    method: 'POST', headers: { 'X-Poll-Admin': key },
    body: { code, roomToken: state.room.hostToken, deck: state.deck, polls: state.polls, follow: state.follow },
  });
  return publicLink || `${site}/api/poll-presenter/?room=${state.room.id}#code=${code}`;
}

// The deck's public address when it lives in this repo outside a drafts/ folder.
function publicPath(file) {
  const path = relative(fileURLToPath(new URL('..', import.meta.url)), resolve(file));
  if (path.startsWith('..') || path.split(sep).includes('drafts')) return null;
  return '/' + path.split(sep).join('/').replace(/index\.html$/, '');
}

async function start(file, title, { forcePrivate = false } = {}) {
  const key = adminKey();
  const deck = await readFile(file, 'utf8');
  const { polls, follow, problems } = readDeck(deck);
  const blocking = problems.filter((p) => !p.includes('not scored'));
  for (const problem of problems) console.warn('• ' + problem);
  if (blocking.length) throw new Error('Fix the deck before starting.');
  if (!polls.length) throw new Error('This deck has no poll slides.');
  const path = forcePrivate ? null : publicPath(file);
  const created = {};
  for (const poll of polls) {
    const result = await request('/api/polls/', { method: 'POST', headers: { 'X-Poll-Admin': key },
      body: poll.type === 'text' ? { action: 'create', type: 'text', question: poll.question }
        : { action: 'create', question: poll.question, options: poll.options, correct: poll.correct, limit: poll.limit } });
    created[poll.slide] = { id: result.id, hostToken: result.hostToken };
    if (poll.display === 'cloud') {
      await request(`/api/polls/?id=${result.id}`, { method: 'PATCH', headers: { 'X-Poll-Host': result.hostToken }, body: { display: 'cloud' } });
    }
  }
  const room = await request('/api/poll-room/', { method: 'POST', headers: { 'X-Poll-Admin': key },
    body: { title, polls: polls.map((poll) => created[poll.slide].id) } });
  const state = { title, room: { id: room.id, hostToken: room.hostToken }, polls: created, follow, deck: path ? undefined : deck, path };
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  await writeFile(new URL(room.id + '.json', stateDir), JSON.stringify(state), { mode: 0o600 });
  const link = await issueLink(state, key);
  const scored = polls.filter((poll) => poll.correct !== null).length;
  console.log(`Created ${polls.length} polls (${scored} scored) in "${title}".`);
  console.log(`Students:    ${site}/stat-121/polls/room/?room=${room.id}`);
  if (scored) console.log(`Leaderboard: ${site}/stat-121/polls/room/?room=${room.id}&view=leaderboard`);
  console.log(path
    ? `Instructor (sign in at ${site}/stat-121/polls/admin/ first, then present from):\n${link}`
    : `Instructor (one-time link, open it on the presenting computer):\n${link}`);
}

async function link(roomId) {
  const state = JSON.parse(await readFile(new URL(roomId + '.json', stateDir), 'utf8'));
  console.log(await issueLink(state, adminKey()));
}

const [command, target, ...rest] = process.argv.slice(2);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const title = rest[rest.indexOf('--title') + 1];
  try {
    if (command === 'check' && target) {
      const { polls, follow, problems } = readDeck(await readFile(target, 'utf8'));
      for (const poll of polls) console.log(poll.type === 'text' ? `${poll.slide}: free text · ${poll.question}` : `${poll.slide}: ${poll.options.length} choices, answer ${poll.correct === null ? 'none' : String.fromCharCode(65 + poll.correct)} · ${poll.question}`);
      for (const [slide, slug] of Object.entries(follow)) console.log(`${slide} → keeps ${slug} live`);
      for (const problem of problems) console.log('• ' + problem);
      process.exitCode = problems.some((p) => !p.includes('not scored')) ? 1 : 0;
    } else if (command === 'start' && target && rest.includes('--title') && title) {
      await start(target, title, { forcePrivate: rest.includes('--private') });
    } else if (command === 'link' && /^[a-f0-9]{24}$/.test(target || '')) {
      await link(target);
    } else {
      console.log('Usage: live-deck.mjs check <deck.html> | start <deck.html> --title "…" [--private] | link <room id>');
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

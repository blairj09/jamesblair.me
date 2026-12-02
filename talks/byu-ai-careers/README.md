# BYU guest lecture: Statistics, industry, and the AI shift

A 27-slide talk for BYU statistics students (December 4, 2026), built as a plain web page: no slide software, no build step.

- `index.html` holds every slide (`<section class="slide">`) and its speaker notes (`<aside class="notes">`).
- `talk.css` lays out a fixed 1920×1080 stage that scales to the window. Colors follow the site's Bold tokens.
- `talk.js` runs navigation, step reveals (`data-step`), count-ups, the live regression on the cover, the agent-evaluation simulation, the poll embed, and presenter view.

## Present

Open `/talks/byu-ai-careers/`. → / Space / PageDown advance (clickers work), ← goes back, **F** is full screen, **P** opens presenter view (notes, timer, clock) in a second window that stays in sync with the audience window.

## Live poll

Create a poll at `/stat-121/polls/`, then open the deck with `?poll=<id>` (or set `CONFIG.pollId` in `talk.js`). Slide 2 shows that poll's projector view and QR code.

## Before presenting

Bracketed text on slides and in notes (`[ ... ]`) marks personal stories still to fill in. The page is `noindex` until it's final.

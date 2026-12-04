# BYU guest lecture: Statistics, industry, and the AI shift

A 23-slide talk for BYU statistics students (December 4, 2026), built as a plain web page: no slide software, no build step.

- `index.html` holds every slide (`<section class="slide">`) and its speaker notes (`<aside class="notes">`).
- `talk.css` lays out a fixed 1920×1080 stage that scales to the window. Colors follow the site's Bold tokens.
- `talk.js` runs navigation, step reveals (`data-step`), count-ups, the live regression on the cover, and presenter view.

## Present

Open `/talks/byu-ai-careers/`. → / Space / PageDown advance (clickers work), ← goes back, **F** is full screen, **P** opens presenter view (notes, timer, clock) in a second window that stays in sync with the audience window.

## Before presenting

Bracketed text on slides and in notes (`[ ... ]`) marks personal stories still to fill in. The page is listed on /talks/ and open to search engines.

## Thumbnail

`thumbnail.jpg` is the title slide, shown on `/talks/` and used as the social preview. Regenerate it with `node scripts/talk-thumbnail.mjs byu-ai-careers` while `npm run serve` is running.

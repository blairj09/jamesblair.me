# STAT 121 exam reviews

Each semester has three live reviews: Midterm 1, Midterm 2, and the Final. Every
review is a slide deck with polls, run as its own room with its own leaderboard.

## Where things live

| What | Where |
| --- | --- |
| Deck you're still writing | `stat-121/reviews/drafts/<semester>-<review>.html` (git-ignored, never pushed) |
| Live review, during class | private hosted presenter at `/api/poll-presenter/?room=…` (decks, polls, and scores expire after 7 days) |
| Archived deck, after class | `stat-121/<semester>/<review>/index.html`, e.g. `stat-121/fall-2026/final-review/` |
| Class results for the archive | `stat-121/<semester>/<review>/results.json` |

The repository is public, so a deck with answers must stay in `drafts/` until
the review is over. The poll database is only for live state. Anything worth
keeping goes into the repo after class.

## Write the deck

Start from the most recent archived deck, such as
`stat-121/fall-2026/final-review/index.html`. Reviews use the same drop-in
polls as any other deck (see "Polls in any slide deck" in
`stat-121/polls/README.md`), so the deck must load
`/stat-121/polls/live-deck.js`. Keep this structure:

- Each slide has `class="slide"` and an `id="short-slug"`.
- A slide with a poll has `<form class="poll" data-poll>`, a `<legend>` with the
  question, and one `<button class="choice">` per answer (2 to 6). Mark the right
  answer with `data-correct`.
- Optional on the form: `data-poll-question="…"` for a shorter question on
  students' phones, and `data-poll-limit="45"` to change how many seconds it
  takes points to fall from 100 to 50 (default 60).
- For a typed answer instead of choices, use
  `<form class="poll" data-poll data-poll-type="text">` with only a `<legend>`.
  Students type up to 40 characters, and the class sees a bar chart or word cloud. Text
  questions earn no points.
- To keep a question live on the next slide, such as an answer walkthrough, add
  `data-poll-follow="short-slug"` to that slide.

Check it:

```bash
node scripts/live-deck.mjs check stat-121/reviews/drafts/winter-2027-midterm-1.html
```

## Run it in class

```bash
export POLL_ADMIN_KEY='…'   # from your password manager
node scripts/live-deck.mjs start stat-121/reviews/drafts/winter-2027-midterm-1.html --title "Midterm 1 review"
```

Because the deck is in `drafts/`, this uploads it privately, creates the
scored polls and a room, then prints the student link, the leaderboard link, and
a one-time instructor link. Open the instructor link on the presenting computer.
Moving between slides opens each question. The poll bar in the corner has the
QR code, **Close + reveal** (shows the answer and adds that question's points to
the leaderboard), and live percentages on the slide. Need another instructor link? Run
`node scripts/live-deck.mjs link <room id>`.

Scoring: a correct answer earns 100 points if it comes in the moment the
question appears, falling evenly to 50 at the time limit, then staying at 50.
Wrong answers earn 0. Ties go to whoever answered their correct questions faster
in total. Manage names and scores from `/stat-121/polls/admin/`: rename or remove
a player, or reset the room's scores after a practice question.

## Archive it after class

1. Sign in at `/stat-121/polls/admin/`, then in that tab's console run
   `copy(JSON.stringify(await (await fetch('/api/poll-admin/?action=list')).json()))`
   to copy the class results. Do this within 7 days.
2. Move the deck to `stat-121/<semester>/<review>/index.html` and save the
   results as `results.json` beside it (see the Fall 2026 final for the format).
3. Add a row for it to `stat-121/<semester>/index.html` and to the sitemap.

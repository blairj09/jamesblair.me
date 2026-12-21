# STAT 121 live class polls

Students open `/stat-121/polls/?poll=…` by scanning a QR code. They do not need an
account. The instructor creates a multiple-choice question at `/stat-121/polls/`,
then opens **Projector view** in a separate tab for the classroom screen.

Voting opens immediately; results start hidden. **Close voting / Reopen voting**
and **Reveal results / Hide results** control the poll independently. Both student
and projector views refresh every two seconds, pause in background tabs, and retry
with backoff when the connection fails.

## One-time Vercel setup

1. Open the `jamesblair-me` project in Vercel. Check **Settings → Environment
   Variables** for `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
   Existing `KV_REST_API_URL` and `KV_REST_API_TOKEN` variables also work.
2. If neither pair is present, create/connect an **Upstash Redis** database through
   the [Vercel Marketplace](https://vercel.com/marketplace/upstash) and connect it
   to this project. The integration supplies the Redis environment variables.
3. Add `POLL_ADMIN_KEY` as a sensitive server-side environment variable for the
   deployment environments you use. Generate a long, random key with a password
   manager or `openssl rand -hex 24`. Save it in your password manager. It is the
   fallback sign-in at `/admin/` (when `ADMIN_KEY` is not set) and the key that
   `scripts/live-deck.mjs` sends. Students never receive this key. Ten wrong keys
   from one address in 15 minutes pause key checks there, on every route.
4. Redeploy after setting environment variables. The feature is not ready for
   class until these variables are configured and the new code is deployed.

All Redis requests originate from `/api/polls`. Secrets are never returned to
students or embedded in browser code. Missing configuration produces a setup
message, not a misleading local-only poll.

## Run a poll

1. Sign in at `/admin/` (passkey or admin key), then open **STAT 121 → Live Class
   Polls**. The instructor form only appears while you are signed in. Enter a
   question and 2–6 unique answers and select **Create poll**.
2. Select **Projector view** and display that tab. Students scan its QR code.
3. Keep the instructor tab available to close voting and reveal results.
4. Use **New poll** for the next question. **Your recent polls** lets you reopen
   instructor controls in the browser that created the poll.

Each poll expires after seven days. Instructor capability tokens are saved in
the creating browser's local storage; clearing storage loses instructor access
to existing polls. The public student/projector links never contain these tokens.
The projector view requests only publicly revealed results, even when opened in
the instructor's browser.

Votes are limited to one per browser using a random browser ID.
Retrying a vote cannot count it twice. Students cannot change their submitted
answer; opening another browser or clearing storage can bypass this limit, so
use this for classroom discussion rather than graded assessment. Rooms collect only the display name a student chooses for the leaderboard. No
email addresses or student accounts are collected. Redis stores a hash of the
browser ID and removes all poll data at expiration.

The Redis Lua script makes vote deduplication, counts, status changes, and reads
atomic across serverless instances. Hidden answer counts are withheld by the
API, not merely hidden with CSS. The instructor can read counts privately, but
the page displays the chart only after results are revealed.

Polling consumes API requests and Redis commands. For a 100-student class running
a poll for five minutes, two-second polling is about 15,000 reads, plus votes and
instructor/projector reads. Check your Vercel and Upstash quotas for your class size.

## Leaderboard

Review rooms have a leaderboard. Students pick a display name when they join a
room (2 to 20 characters, unique in the room, checked against a word list).
A poll with a correct answer is scored. A correct vote earns 100 points
falling to 50 over the poll's time limit (60 seconds by default), counted from
when the question first went live in the room. Points are added to the
leaderboard only when results are revealed, so scores never give away the
answer early. The projector view shows the top 10 after each reveal, and
`/stat-121/polls/room/?room=…&view=leaderboard` shows the leaderboard alone.
Each room is one session with its own scores. The admin page can rename or
remove players and reset a room's scores. See `stat-121/reviews/README.md` for
running a full review deck.

## Free-text polls

Tick "Students type a short answer" when creating a poll (on `/stat-121/polls/`
or the admin page) to ask for a word or short phrase instead of choices. Each
student answers once, up to 40 characters, checked against the same word list
as display names. Answers that differ only in case, spacing, or punctuation are
grouped. Revealed results show as a bar chart, most common answer first, whose
bars grow and reorder as answers arrive. "Show as word cloud" (on the poll's
host page or the admin page) switches every screen to a word cloud and back.
The admin page lists every answer with a Hide button that removes it from the
results. Text polls are never scored.

## Polls in any slide deck

Any HTML deck on the site can run live polls: class slides, talks, and reviews.

1. Load the script once, in the deck's `<head>`:
   `<script src="/stat-121/polls/live-deck.js" defer></script>`
2. Give each slide `class="slide"` and an `id`. Put a poll on any slide:
   - Choices: `<form data-poll>` with a `<legend>` question and one
     `<button type="button" class="choice">` per answer. Add `data-correct` to
     one choice to score it for the leaderboard, or leave it off for an opinion poll.
   - Typed answers: `<form data-poll data-poll-type="text">` with a `<legend>`.
3. Run `node scripts/live-deck.mjs check <deck>`, then
   `POLL_ADMIN_KEY=… node scripts/live-deck.mjs start <deck> --title "…"`.

For a deck that is already public (in the repo, outside `drafts/`), `start`
prints the deck's own address with `?room=…`. Sign in at `/stat-121/polls/admin/`
in the same browser, then open that address. A deck in `drafts/` (or with
`--private`) is uploaded sealed and opened with a one-time hosted presenter link
instead, so answers stay off the public site.

While presenting, a small poll bar sits in the bottom corner. It has a full-screen
QR code, **Open vote**, **Close + reveal**, **Hide %**, a bar chart / word cloud
switch for typed answers, and a link to the room's projector view. Students scan
once, and their phones follow the slides. While a poll is open, a small QR code
stays in the top corner for latecomers. Results are drawn on the slide's own poll.
The script finds the current slide on its own (decks that hide other slides,
mark the current one with a class like `is-active`, or scroll). A deck with its
own navigation can also call `window.livePolls.slide(id)`. Visitors who open the
deck with `?room=` but aren't signed in see nothing extra.

The same script also gives every deck a **Show Shiny** button (bottom left) that
opens the BYU STAT 121 Shiny app in a panel beside the slides, for anyone viewing
the deck. Add `data-shiny="off"` to the script tag to leave it out (for example,
a talk outside the course), or `data-shiny-url="https://…"` to open a different app.

## Development and verification

Use `vercel dev` with the three values above in an ignored `.env.local` file.
The static `npm run serve` server previews the layout but does not serve the API.
Run `npm run test:polls` for API checks. With a local Redis server installed,
set `POLL_TEST_REDIS=1` to also execute the real Lua script against Redis.

QR codes are generated locally using the vendored MIT-licensed
[qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) library.
No student links are sent to a QR-code service.

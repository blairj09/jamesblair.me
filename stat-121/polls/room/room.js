const $ = (id) => document.getElementById(id);
const parameters = new URLSearchParams(location.search);
const roomId = parameters.get('room');
const view = parameters.get('view');
const projector = view === 'projector' || view === 'leaderboard';
const boardOnly = view === 'leaderboard';
const validId = /^[a-f0-9]{24}$/;
const status = $('room-status');
let active = '';
let requestInProgress = false;
let joined = false;
let voter = '';

try {
  voter = localStorage.getItem('stat121-voter') || crypto.randomUUID();
  localStorage.setItem('stat121-voter', voter);
} catch {
  voter = crypto.randomUUID();
}

function urlFor(path, name, value) {
  const url = new URL(path, location.origin);
  url.searchParams.set(name, value);
  return url;
}

async function load(path, options = {}) {
  const headers = projector ? {} : { 'X-Poll-Voter': voter };
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(6000), ...options,
    headers: { ...headers, ...(options.headers || {}) } });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Could not reach live polling.'), { status: response.status });
  return data;
}

function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return n + (teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
}

// Bright word-cloud colors that read on the dark projector background.
const cloudColors = ['#e8ed62', '#f3f3e9', '#8fd3c1', '#f2a65a', '#b9c7ff', '#d3d6bb'];

function renderPoll(poll) {
  $('question').textContent = poll.question;
  $('summary').textContent = `${poll.total} ${poll.total === 1 ? 'response' : 'responses'} · ${poll.revealed ? 'Results revealed' : poll.open ? 'Voting open' : 'Voting closed'}`;
  const text = poll.type === 'text';
  $('choices').hidden = text;
  $('cloud').hidden = !text || !poll.revealed;
  if (text) {
    if (poll.revealed && typeof window.stat121TextResults === 'function') window.stat121TextResults($('cloud'), poll, { colors: cloudColors });
    return;
  }
  $('choices').replaceChildren(...poll.options.map((option, index) => {
    const row = document.createElement('li');
    if (poll.revealed && poll.correct === index) row.className = 'correct';
    const choice = document.createElement('span');
    choice.textContent = String.fromCharCode(65 + index) + '. ' + option;
    row.append(choice);
    if (poll.revealed && Array.isArray(poll.counts)) {
      const count = poll.counts[index] || 0;
      const share = poll.total ? Math.round(100 * count / poll.total) : 0;
      const label = document.createElement('strong');
      label.textContent = `${count} (${share}%)`;
      const bar = document.createElement('progress');
      bar.max = 100;
      bar.value = share;
      bar.setAttribute('aria-label', `${option}: ${share}%`);
      row.append(label, bar);
    }
    return row;
  }));
}

function renderBoard(room) {
  const list = Array.isArray(room.leaderboard) ? room.leaderboard : [];
  $('standings').replaceChildren(...list.map((player) => {
    const row = document.createElement('li');
    const rank = document.createElement('b');
    rank.textContent = player.rank;
    const name = document.createElement('span');
    name.textContent = player.name;
    const score = document.createElement('strong');
    score.textContent = player.score.toLocaleString();
    row.append(rank, name, score);
    return row;
  }));
  $('board').hidden = !list.length;
}

function renderMe(room) {
  if (room.removed) {
    joined = true;
    $('register').hidden = true;
    $('me').hidden = false;
    $('me').textContent = 'Not on the leaderboard';
    return;
  }
  joined = Boolean(room.me);
  $('register').hidden = joined;
  $('me').hidden = !joined;
  if (joined) {
    const { name, score, rank } = room.me;
    $('me').textContent = score > 0
      ? `${name} · ${score.toLocaleString()} pts · ${ordinal(rank)} of ${room.players}`
      : `${name} · 0 pts`;
  }
}

async function refresh() {
  if (requestInProgress || document.hidden) return;
  requestInProgress = true;
  try {
    const room = await load(urlFor('/api/poll-room/', 'id', roomId) + (projector ? '&board=1' : ''));
    $('room-title').textContent = room.title;
    const current = validId.test(room.current) ? room.current : '';
    if (!projector) renderMe(room);
    if (current !== active || (!projector && joined && current && !$('student').src)) {
      active = current;
      // Leave the iframe in place while the current question is unchanged, so an unsubmitted choice survives polling.
      if (!projector) {
        const show = Boolean(current) && joined;
        $('student').hidden = !show;
        if (show) $('student').src = urlFor('/stat-121/polls/', 'poll', current);
        else $('student').removeAttribute('src');
      }
    }
    if (projector) {
      $('player-count').textContent = room.players ? `${room.players} ${room.players === 1 ? 'player' : 'players'} joined` : '';
      let poll = null;
      if (current && !boardOnly) poll = await load(urlFor('/api/polls/', 'id', current));
      $('projection').hidden = !poll;
      if (poll) renderPoll(poll);
      renderBoard(room);
      if (!boardOnly && poll && !poll.revealed) $('board').hidden = true;
      status.hidden = Boolean(poll) || !$('board').hidden;
      status.textContent = 'Waiting for the next question.';
    } else {
      status.hidden = Boolean(current) || !joined;
      status.textContent = 'Waiting for the next question. Keep this page open.';
    }
  } catch {
    status.hidden = false;
    status.textContent = 'The live room is reconnecting. Keep this page open.';
  } finally {
    requestInProgress = false;
  }
}

$('register').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true;
  $('register-message').textContent = '';
  try {
    const room = await load(urlFor('/api/poll-room/', 'id', roomId) + '&action=join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('player-name').value }),
    });
    renderMe(room);
    active = '';
    requestInProgress = false;
    await refresh();
  } catch (error) {
    $('register-message').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

if (!validId.test(roomId || '')) {
  status.textContent = 'Scan the QR code on the classroom screen to join.';
} else {
  document.body.classList.toggle('board-only', boardOnly);
  if (projector && !boardOnly) {
    $('join').hidden = false;
    if (typeof qrcode === 'function') {
      const qr = qrcode(0, 'M');
      qr.addData(urlFor(location.pathname, 'room', roomId).href);
      qr.make();
      $('room-qr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 20, scalable: true });
    }
  }
  refresh();
  setInterval(refresh, 2000);
  document.addEventListener('visibilitychange', refresh);
}

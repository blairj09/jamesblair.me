const $ = (id) => document.getElementById(id);
const parameters = new URLSearchParams(location.search);
const roomId = parameters.get('room');
const projector = parameters.get('view') === 'projector';
const validId = /^[a-f0-9]{24}$/;
const status = $('room-status');
let active = '';
let requestInProgress = false;

function urlFor(path, name, value) {
  const url = new URL(path, location.origin);
  url.searchParams.set(name, value);
  return url;
}

async function load(path) {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not reach live polling.');
  return data;
}

function renderPoll(poll) {
  $('question').textContent = poll.question;
  $('summary').textContent = `${poll.total} ${poll.total === 1 ? 'response' : 'responses'} · ${poll.revealed ? 'Results revealed' : poll.open ? 'Voting open' : 'Voting closed'}`;
  $('choices').replaceChildren(...poll.options.map((option, index) => {
    const row = document.createElement('li');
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

async function refresh() {
  if (requestInProgress || document.hidden) return;
  requestInProgress = true;
  try {
    const room = await load(urlFor('/api/poll-room/', 'id', roomId));
    $('room-title').textContent = room.title;
    const current = validId.test(room.current) ? room.current : '';
    if (current !== active) {
      active = current;
      // Leave the iframe in place while the current question is unchanged, so an unsubmitted choice survives polling.
      if (!projector) {
        $('student').hidden = !current;
        if (current) $('student').src = urlFor('/stat-121/polls/', 'poll', current);
        else $('student').removeAttribute('src');
      }
    }
    status.hidden = Boolean(current);
    if (!current) {
      status.textContent = 'Waiting for the next question. Keep this page open.';
      $('projection').hidden = true;
    } else if (projector) {
      const poll = await load(urlFor('/api/polls/', 'id', current));
      renderPoll(poll);
      $('projection').hidden = false;
    }
  } catch {
    status.hidden = false;
    status.textContent = 'The live room is reconnecting. Keep this page open.';
  } finally {
    requestInProgress = false;
  }
}

if (!validId.test(roomId || '')) {
  status.textContent = 'Scan the QR code on the classroom screen to join.';
} else {
  if (projector) {
    $('join').hidden = false;
    if (typeof qrcode === 'function') {
      const qr = qrcode(0, 'M');
      qr.addData(urlFor(location.pathname, 'room', roomId).href);
      qr.make();
      $('room-qr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 20, scalable: true });
    }
  }
  refresh();
  setInterval(refresh, 3000);
  document.addEventListener('visibilitychange', refresh);
}

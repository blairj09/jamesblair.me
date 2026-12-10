const api = '/api/poll-admin/';
const $ = (selector) => document.querySelector(selector);
const message = $('#message');
const selected = new Set();
let timer = 0;
let busy = false;

function say(text) {
  message.textContent = text || '';
  message.hidden = !text;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== false) node[key] = value;
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

async function call(action, body) {
  const response = await fetch(api + '?action=' + action, body === undefined ? { cache: 'no-store' } : {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && action !== 'signin') { showSignin(); throw new Error('Please sign in again.'); }
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

async function act(action, body, confirmText) {
  if (confirmText && !confirm(confirmText)) return;
  busy = true;
  try {
    await call(action, body);
    say('');
    await refresh();
  } catch (error) {
    say(error.message);
  } finally {
    busy = false;
  }
}

function showSignin() {
  clearTimeout(timer);
  $('#dashboard').hidden = true;
  $('#signout').hidden = true;
  $('#signin-view').hidden = false;
}

function shortDate(iso) {
  const created = new Date(new Date(iso).getTime() - 7 * 864e5);
  return created.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function bars(poll) {
  const total = poll.total || 0;
  return el('div', { class: 'bars' }, ...poll.options.map((option, index) => {
    const count = poll.counts?.[index] || 0;
    const pct = total ? Math.round(100 * count / total) : 0;
    const fill = el('i', { class: 'fill' });
    fill.style.width = pct + '%';
    return el('div', { class: 'bar' }, fill, el('span', {}, option), el('b', {}, `${pct}% · ${count}`));
  }));
}

function pollCard(poll, liveIn) {
  const box = el('input', { type: 'checkbox', checked: selected.has(poll.id),
    onchange: (event) => { event.target.checked ? selected.add(poll.id) : selected.delete(poll.id); $('#room-form').hidden = !selected.size; } });
  return el('article', { class: 'card' + (liveIn.length ? ' live' : '') },
    el('div', { class: 'card-top' },
      el('div', {},
        el('h3', {}, poll.question),
        el('div', { class: 'meta' },
          el('span', { class: 'pill' + (poll.open ? ' open' : '') }, poll.open ? 'Voting open' : 'Closed'),
          poll.revealed && el('span', { class: 'pill revealed' }, 'Results revealed'),
          liveIn.length && el('span', { class: 'pill live' }, 'Live in ' + liveIn.join(', ')),
          el('span', {}, `${poll.total} response${poll.total === 1 ? '' : 's'} · created ${shortDate(poll.expiresAt)}`))),
      el('label', { class: 'select' }, box, 'Select')),
    bars(poll),
    el('div', { class: 'actions' },
      el('button', { type: 'button', onclick: () => act('update', { id: poll.id, open: !poll.open }) }, poll.open ? 'Close voting' : 'Open voting'),
      el('button', { type: 'button', class: 'secondary', onclick: () => act('update', { id: poll.id, revealed: !poll.revealed }) },
        poll.revealed ? 'Hide results from class' : 'Reveal results to class'),
      el('button', { type: 'button', class: 'secondary', onclick: () => act('reset', { id: poll.id },
        `Clear all ${poll.total} votes for “${poll.question}”? This can't be undone.`) }, 'Clear votes'),
      el('button', { type: 'button', class: 'danger', onclick: () => act('delete', { id: poll.id },
        `Delete “${poll.question}”? Rooms that use it will skip it. This can't be undone.`) }, 'Delete'),
      el('a', { href: poll.student, target: '_blank', rel: 'noopener' }, 'Student link ↗'),
      el('a', { href: poll.projector, target: '_blank', rel: 'noopener' }, 'Projector ↗')));
}

function roomCard(room, pollsById) {
  const rows = room.polls.map((id) => {
    const poll = pollsById.get(id);
    const live = room.current === id;
    return el('div', { class: 'room-poll' + (live ? ' live' : '') },
      el('span', {}, poll ? poll.question : 'Deleted or expired poll'),
      poll && el('button', { type: 'button', class: live ? 'secondary' : '',
        onclick: () => act('room', { room: room.id, current: live ? '' : id }) }, live ? 'Take offline' : 'Make live'));
  });
  return el('article', { class: 'card' + (room.current ? ' live' : '') },
    el('div', { class: 'card-top' },
      el('div', {},
        el('h3', {}, room.title),
        el('div', { class: 'meta' },
          room.current ? el('span', { class: 'pill live' }, 'A poll is live') : el('span', { class: 'pill' }, 'Lobby'),
          el('span', {}, `${room.polls.length} poll${room.polls.length === 1 ? '' : 's'} · created ${shortDate(room.expiresAt)}`)))),
    el('div', { class: 'room-polls' }, ...rows),
    el('div', { class: 'actions' },
      room.presenter && el('a', { class: 'button', href: room.presenter, target: '_blank', rel: 'noopener' }, 'Present slides ↗'),
      el('a', { href: room.projector, target: '_blank', rel: 'noopener' }, 'Projector + QR ↗'),
      el('a', { href: room.student, target: '_blank', rel: 'noopener' }, 'Student link ↗'),
      el('button', { type: 'button', class: 'danger', onclick: () => act('room-delete', { room: room.id },
        `Delete the room “${room.title}”? Its QR code will stop working. The polls stay.`) }, 'Delete room')));
}

async function refresh() {
  clearTimeout(timer);
  try {
    const { polls, rooms } = await call('list');
    const pollsById = new Map(polls.map((poll) => [poll.id, poll]));
    for (const id of [...selected]) if (!pollsById.has(id)) selected.delete(id);
    const liveRooms = new Map();
    for (const room of rooms) if (room.current) liveRooms.set(room.current, [...(liveRooms.get(room.current) || []), room.title]);
    $('#rooms').replaceChildren(...(rooms.length ? rooms.map((room) => roomCard(room, pollsById)) : [el('p', { class: 'small' }, 'No active rooms.')]));
    $('#polls').replaceChildren(...(polls.length ? polls.map((poll) => pollCard(poll, liveRooms.get(poll.id) || [])) : [el('p', { class: 'small' }, 'No active polls. Polls expire after 7 days.')]));
    $('#room-form').hidden = !selected.size;
    $('#refreshed').textContent = 'Live · updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  } catch (error) {
    if ($('#dashboard').hidden) return;
    $('#refreshed').textContent = error.message;
  }
  if (!$('#dashboard').hidden) timer = setTimeout(() => (busy ? timer = setTimeout(refresh, 1000) : refresh()), 3000);
}

function showDashboard() {
  $('#signin-view').hidden = true;
  $('#dashboard').hidden = false;
  $('#signout').hidden = false;
  refresh();
}

$('#signin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true;
  try {
    await call('signin', { key: $('#admin-key').value });
    $('#admin-key').value = '';
    say('');
    showDashboard();
  } catch (error) {
    say(error.message);
  } finally {
    button.disabled = false;
  }
});

$('#signout').addEventListener('click', async () => {
  await call('signout', {}).catch(() => {});
  showSignin();
});

$('#new-poll-toggle').addEventListener('click', () => {
  const form = $('#create-form');
  form.hidden = !form.hidden;
  if (!form.hidden) $('#new-question').focus();
});

$('#create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const options = $('#new-options').value.split('\n').map((line) => line.trim()).filter(Boolean);
  try {
    await call('create', { question: $('#new-question').value, options });
    event.target.reset();
    event.target.hidden = true;
    say('');
    refresh();
  } catch (error) {
    say(error.message);
  }
});

$('#room-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await call('room-create', { title: $('#room-title').value, polls: [...selected] });
    selected.clear();
    event.target.reset();
    say('');
    refresh();
  } catch (error) {
    say(error.message);
  }
});

call('session').then(({ signedIn }) => (signedIn ? showDashboard() : showSignin())).catch(() => showSignin());

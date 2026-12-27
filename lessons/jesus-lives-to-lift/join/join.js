// Phone page for the lesson's live word clouds. It follows the room the deck runs
// (/api/poll-room/), shows the current question, and sends short answers to it
// (/api/polls/) until it closes. No names or sign-in.
(() => {
  'use strict';
  const view = document.getElementById('view');
  const room = new URLSearchParams(location.search).get('room') || '';
  const MAX = 40;
  let voter = '';
  try {
    voter = localStorage.getItem('stat121-voter') || crypto.randomUUID();
    localStorage.setItem('stat121-voter', voter);
  } catch { voter = crypto.randomUUID(); }

  let current = null; // poll id on screen
  let shown = '';     // what the view is showing for it: ask | closed | wait

  // The poll API keeps one answer per voter id, so each answer goes out under its own id.
  // What this phone sent is kept here, so a reload still lists it and repeats don't count twice.
  const sentKey = (poll) => `lesson-sent:${room}:${poll}`;
  function sentFor(poll) {
    try { return JSON.parse(localStorage.getItem(sentKey(poll))) || []; } catch { return memory.get(poll) || []; }
  }
  const memory = new Map();
  function remember(poll, list) {
    memory.set(poll, list);
    try { localStorage.setItem(sentKey(poll), JSON.stringify(list)); } catch { /* Private mode: this visit only. */ }
  }
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };

  async function get(path) {
    const response = await fetch(path, { cache: 'no-store', headers: { 'X-Poll-Voter': voter }, signal: AbortSignal.timeout(10000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Please try again.'), { status: response.status });
    return data;
  }

  function wait(text) {
    if (shown === 'wait:' + text) return;
    shown = 'wait:' + text;
    view.replaceChildren(el('p', { className: 'wait' }, el('span', { className: 'dot' }), text));
  }

  function mine(list) {
    return el('ul', { className: 'mine' }, ...[...list].reverse().map((text) => el('li', { textContent: text })));
  }

  function closed(poll) {
    if (shown === 'closed') return;
    shown = 'closed';
    const list = sentFor(poll.id);
    view.replaceChildren(el('h1', { textContent: poll.question }), el('p', { textContent: 'Time’s up. Watch the screen.' }), ...(list.length ? [mine(list)] : []));
  }

  function ask(poll) {
    shown = 'ask';
    let list = sentFor(poll.id);
    const input = el('input', { type: 'text', maxLength: MAX, autocomplete: 'off', enterKeyHint: 'send', placeholder: 'A word or short phrase', required: true });
    input.setAttribute('aria-label', poll.question);
    const note = el('p', { className: 'note', role: 'status', textContent: 'Send as many as you like.' });
    const error = el('p', { className: 'error', role: 'alert' });
    const send = el('button', { type: 'submit', textContent: 'Send' });
    let sent = mine(list);
    const form = el('form', {}, input, send, note, error);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text || send.disabled) return;
      error.textContent = '';
      if (list.some((old) => same(old, text))) { note.textContent = 'You already sent that one. Try another.'; input.select(); return; }
      send.disabled = true;
      try {
        const response = await fetch(`/api/polls/?id=${encodeURIComponent(poll.id)}`, {
          method: 'POST', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'X-Poll-Voter': `${voter}-${list.length + 1}` },
          body: JSON.stringify({ text }), signal: AbortSignal.timeout(10000)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'That did not send. Try again.');
        list = [...list, text];
        remember(poll.id, list);
        const next = mine(list);
        sent.replaceWith(next);
        sent = next;
        input.value = '';
        note.textContent = 'Sent. Add another?';
        input.focus({ preventScroll: true });
      } catch (err) {
        error.textContent = err.message;
      } finally {
        send.disabled = false;
      }
    });
    view.replaceChildren(el('h1', { textContent: poll.question }), form, sent);
    input.focus({ preventScroll: true });
  }

  async function tick() {
    try {
      if (!/^[a-f0-9]{24}$/.test(room)) { wait('Scan the code on the screen to join.'); return; }
      const state = await get(`/api/poll-room/?id=${room}`);
      if (!state.current) { current = null; wait('You’re in. The next question will show up here.'); return; }
      if (state.current !== current) { current = state.current; shown = ''; }
      const poll = await get(`/api/polls/?id=${state.current}`);
      if (!poll.open) { closed(poll); return; }
      if (shown !== 'ask') ask(poll);
    } catch (err) {
      if (err.status === 404) wait('This lesson’s questions have ended. Thanks for joining.');
      else if (shown !== 'ask') wait('Reconnecting…'); // Never wipe what someone is typing.
    } finally {
      setTimeout(tick, document.hidden ? 6000 : 2000);
    }
  }
  tick();
})();

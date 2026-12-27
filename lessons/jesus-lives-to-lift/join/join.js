// Phone page for the lesson's live word clouds. It follows the room the deck runs
// (/api/poll-room/), shows the current question, and sends one short answer to it
// (/api/polls/). No names or sign-in.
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
  let shown = '';     // what the view is showing for it: ask | done | closed | wait
  let typing = false;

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

  function done(poll, answer) {
    shown = 'done';
    view.replaceChildren(
      el('h1', { textContent: poll.question }),
      el('p', { textContent: 'Thanks. Watch the screen.' }),
      el('p', { className: 'mine', textContent: answer }));
  }

  function ask(poll) {
    shown = 'ask';
    const input = el('input', { type: 'text', maxLength: MAX, autocomplete: 'off', enterKeyHint: 'send', placeholder: 'A few words, with commas', required: true });
    input.setAttribute('aria-label', poll.question);
    const count = el('p', { className: 'count', textContent: `0 / ${MAX}` });
    const error = el('p', { className: 'error', role: 'alert' });
    const send = el('button', { type: 'submit', textContent: 'Send' });
    input.addEventListener('input', () => { count.textContent = `${input.value.length} / ${MAX}`; });
    input.addEventListener('focus', () => { typing = true; });
    input.addEventListener('blur', () => { typing = false; });
    const form = el('form', {}, input, count, send, error);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      send.disabled = true;
      error.textContent = '';
      try {
        const response = await fetch(`/api/polls/?id=${encodeURIComponent(poll.id)}`, {
          method: 'POST', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'X-Poll-Voter': voter },
          body: JSON.stringify({ text }), signal: AbortSignal.timeout(10000)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'That did not send. Try again.');
        typing = false;
        done(poll, text);
      } catch (err) {
        error.textContent = err.message;
        send.disabled = false;
      }
    });
    view.replaceChildren(el('h1', { textContent: poll.question }), form);
    input.focus({ preventScroll: true });
  }

  async function tick() {
    try {
      if (!/^[a-f0-9]{24}$/.test(room)) { wait('Scan the code on the screen to join.'); return; }
      const state = await get(`/api/poll-room/?id=${room}`);
      if (!state.current) { current = null; wait('You’re in. The next question will show up here.'); return; }
      if (state.current !== current) { current = state.current; shown = ''; }
      if (shown === 'done' || (shown === 'ask' && typing)) return;
      const poll = await get(`/api/polls/?id=${state.current}`);
      if (poll.answer) { if (shown !== 'done') done(poll, poll.answer.text || poll.answer); return; }
      if (!poll.open) { wait('Answers are closed for this one. Watch the screen.'); return; }
      if (shown !== 'ask') ask(poll);
    } catch (err) {
      if (err.status === 404) wait('This lesson’s questions have ended. Thanks for joining.');
      else wait('Reconnecting…');
    } finally {
      setTimeout(tick, document.hidden ? 6000 : 2000);
    }
  }
  tick();
})();

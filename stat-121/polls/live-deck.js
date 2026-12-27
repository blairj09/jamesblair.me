// Live class polls for any HTML slide deck on jamesblair.me.
//
// Add one line to a deck:
//   <script src="/stat-121/polls/live-deck.js" defer></script>
// and put a poll on any slide:
//   <form data-poll><legend>Question?</legend>
//     <button type="button" class="choice">Answer</button> <button type="button" class="choice" data-correct>Answer</button>
//   </form>
//   <form data-poll data-poll-type="text"><legend>Question?</legend></form>
//
// `node scripts/live-deck.mjs start <deck>` creates a room for the deck. The
// instructor then opens the deck with ?room=<id> while signed in to poll admin
// (or through the private hosted presenter link). As the slides change, the
// class's phones follow to that slide's poll, and the instructor gets a small
// control bar: QR code, open vote, reveal, and live results drawn on the slide.
// Without a room, or for anyone not signed in, the poll bar stays hidden.
//
// Every deck also gets a "Show Shiny" button that opens the BYU STAT 121 Shiny
// app beside the slides. Turn it off with data-shiny="off" on the script tag,
// or point it elsewhere with data-shiny-url="https://…". Decks that already
// have their own #shiny-panel keep theirs.
(() => {
  'use strict';
  const script = document.currentScript;
  const setting = script?.dataset.shiny;
  const url = script?.dataset.shinyUrl || 'https://rconnect.byu.edu/Stat121V2/';
  if (setting === 'off' || !/^https:\/\//.test(url)) return;
  const css = `
  .ls-toggle{position:fixed;left:14px;bottom:14px;z-index:2147482998;font:600 13px/1.2 Archivo,system-ui,sans-serif;color:#f3f3e9;
    background:#24251f;border:1px solid #63664f;padding:8px 11px;cursor:pointer;box-shadow:0 6px 24px #0004}
  .ls-toggle:hover{background:#4f541d}
  .ls-panel{position:fixed;top:0;right:0;bottom:0;width:min(46vw,760px);z-index:2147482997;display:grid;grid-template-rows:auto 1fr;
    background:#24251f;border-left:1px solid #63664f;box-shadow:-8px 0 30px #0005}
  .ls-panel[hidden]{display:none}
  .ls-bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 12px;color:#f3f3e9;font:600 13px/1.2 Archivo,system-ui,sans-serif}
  .ls-bar a{color:#e8ed62}
  .ls-panel iframe{display:block;width:100%;height:100%;border:0;background:#fff;color-scheme:light}
  @media (max-width:800px){.ls-panel{width:100vw}}
  @media print{.ls-toggle,.ls-panel{display:none!important}}`;
  function start() {
    if (document.getElementById('shiny-panel')) return;
    const style = document.createElement('style');
    if (script.nonce) style.nonce = script.nonce;
    style.textContent = css;
    document.head.append(style);
    const toggle = Object.assign(document.createElement('button'), { type: 'button', className: 'ls-toggle', textContent: 'Show Shiny' });
    toggle.setAttribute('aria-expanded', 'false');
    const panel = Object.assign(document.createElement('aside'), { className: 'ls-panel', hidden: true });
    panel.setAttribute('aria-label', 'BYU Shiny analysis app');
    const bar = Object.assign(document.createElement('div'), { className: 'ls-bar' });
    bar.append(Object.assign(document.createElement('strong'), { textContent: 'BYU Shiny analysis app' }),
      Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open in a new tab \u2197' }));
    const frame = Object.assign(document.createElement('iframe'), { title: 'BYU STAT 121 Shiny analysis app', referrerPolicy: 'no-referrer' });
    panel.append(bar, frame);
    toggle.addEventListener('click', () => {
      panel.hidden = !panel.hidden;
      toggle.setAttribute('aria-expanded', String(!panel.hidden));
      toggle.textContent = panel.hidden ? 'Show Shiny' : 'Hide Shiny';
      if (!panel.hidden && !frame.src) frame.src = url;
    });
    document.body.append(panel, toggle);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

(() => {
  'use strict';
  const script = document.currentScript;
  const nonce = script?.nonce || '';
  const base = new URL('.', script?.src || location.href);
  const slideSelector = script?.dataset.slides || '.slide[id]';
  // Decks can send phones to their own join page: data-join="/path/?room={room}".
  const joinTemplate = script?.dataset.join || '';
  // data-results="revealed" keeps answers off the slide until the poll is revealed (only the count shows).
  const hideUntilReveal = script?.dataset.results === 'revealed';
  const idPattern = /^[a-f0-9]{24}$/;
  const params = new URLSearchParams(location.search);
  const room = params.get('room');
  if (!idPattern.test(room || '')) return;

  let slideId = '';
  let synced = '';
  let pending = '';
  let syncing = false;
  let activePoll = '';
  let lastResult = null;
  let showResults = localStorage.getItem('stat121-live-results') !== 'off';
  let timer = 0;
  let studentLink = '';
  let projectorLink = '';
  let ui;
  let denied = false;

  function load(src) {
    return new Promise((resolve) => {
      const tag = document.createElement('script');
      tag.src = new URL(src, base).href;
      if (nonce) tag.nonce = nonce;
      tag.onload = tag.onerror = resolve;
      document.head.append(tag);
    });
  }
  const ready = Promise.all(['vendor/qrcode.js?v=1', 'cloud.js?v=20261211-bars', 'answers.js?v=20261211-bars'].map(load));

  async function api(action, body = {}) {
    const url = new URL('/api/poll-presenter/', location.origin);
    url.searchParams.set('room', room);
    url.searchParams.set('action', action);
    const response = await fetch(url, { method: 'POST', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'Live polls are unavailable.'), { status: response.status });
    return data;
  }

  // ---- Which slide is showing? Works with decks that hide other slides, mark
  // the current one with a class, or scroll. Decks can also call
  // window.livePolls.slide(id) or dispatch a "deck:slide" event with the id.
  const slides = () => [...document.querySelectorAll(slideSelector)];
  function visible(slide) {
    if (slide.hidden || slide.getAttribute('aria-hidden') === 'true') return 0;
    const box = slide.getBoundingClientRect();
    const height = Math.min(box.bottom, innerHeight) - Math.max(box.top, 0);
    const width = Math.min(box.right, innerWidth) - Math.max(box.left, 0);
    return height > 0 && width > 0 ? height * width : 0;
  }
  function currentSlide() {
    const list = slides();
    const marked = list.find((s) => s.matches('.is-active, .active, .current, .present, [aria-current="true"], [aria-current="step"]'));
    if (marked) return marked;
    let best = null;
    let area = 0;
    for (const slide of list) {
      const size = visible(slide);
      if (size > area) { best = slide; area = size; }
    }
    return best || list.find((s) => location.hash === '#' + s.id) || null;
  }
  let detectQueued = false;
  function detect() {
    if (detectQueued) return;
    detectQueued = true;
    requestAnimationFrame(() => {
      detectQueued = false;
      const slide = currentSlide();
      if (slide && slide.id !== slideId) setSlide(slide.id);
    });
  }
  function setSlide(id) {
    slideId = id;
    clearResults();
    if (!denied) queueSync(id);
  }

  async function queueSync(id) {
    pending = id;
    if (syncing) return;
    syncing = true;
    try {
      while (synced !== pending) {
        const requested = pending;
        const result = await api('slide', { slide: requested });
        synced = requested;
        activePoll = result.pollSlug || '';
        studentLink = joinTemplate.startsWith('/') ? new URL(joinTemplate.replace('{room}', room), location.origin).href : result.student;
        projectorLink = result.projector;
        build();
        lastResult = null;
        status(activePoll ? 'Class is on this poll' : 'No poll on this slide');
      }
    } catch (error) {
      if (error.status === 403 && !ui) { denied = true; return; } // Not the instructor: stay invisible.
      build();
      activePoll = '';
      status(error.status === 403 ? 'Sign in to poll admin to run live polls.' : 'Could not sync this slide.');
    } finally {
      syncing = false;
      controls();
      refresh();
    }
  }

  // ---- Instructor bar.
  const css = `
  .lp-bar{position:fixed;right:14px;bottom:14px;z-index:2147483000;display:flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:calc(100vw - 28px);
    padding:8px;background:#24251f;color:#f3f3e9;font:600 13px/1.2 Archivo,system-ui,sans-serif;border:1px solid #63664f;box-shadow:0 6px 24px #0004}
  .lp-bar button,.lp-bar a{font:inherit;color:inherit;background:#353a22;border:1px solid #63664f;padding:6px 9px;cursor:pointer;text-decoration:none;white-space:nowrap}
  .lp-bar button:hover:not(:disabled),.lp-bar a:hover{background:#4f541d}
  .lp-bar button:disabled{opacity:.45;cursor:default}
  .lp-bar .lp-go{background:#e8ed62;color:#24251f;border-color:#e8ed62}
  .lp-bar .lp-status{padding:0 6px;color:#d3d6bb;font-weight:500}
  .lp-bar.lp-min>*:not(.lp-toggle){display:none}
  .lp-qr{position:fixed;inset:0;z-index:2147483001;display:grid;place-items:center;background:#24251fee;color:#f3f3e9;font:600 clamp(18px,2.4vw,30px)/1.2 Archivo,system-ui,sans-serif;text-align:center;cursor:pointer}
  .lp-qr[hidden]{display:none}
  .lp-qr div{background:#fff;padding:12px;width:min(60vh,70vw)}
  .lp-qr svg{display:block;width:100%;height:auto}
  .lp-qr p{margin:18px 0 0;font-weight:500;color:#d3d6bb}
  .lp-corner{position:fixed;top:14px;right:14px;z-index:2147482999;background:#fff;padding:6px;width:clamp(90px,11vw,150px);box-shadow:0 4px 16px #0003}
  .lp-corner[hidden]{display:none}
  .lp-corner svg{display:block;width:100%;height:auto}
  .lp-corner small{display:block;text-align:center;color:#24251f;font:600 11px/1.2 Archivo,system-ui,sans-serif;margin-top:3px}
  .lp-share{position:relative;overflow:hidden;display:flex;align-items:center;gap:.6em}
  .lp-share>.lp-fill{position:absolute;inset:0 auto 0 0;background:var(--lp-fill,#e8ed6247);transition:width .5s ease;pointer-events:none}
  .lp-share>.lp-text{position:relative;flex:1}
  .lp-share>.lp-pct{position:relative;font-variant-numeric:tabular-nums;font-weight:800;min-width:3.2ch;text-align:right}
  .lp-share.lp-right{outline:3px solid var(--lp-right,#13674d);outline-offset:-3px}
  .lp-count{margin:.6em 0 0;font-size:.8em;opacity:.8}
  .lp-results{margin-top:.6em}
  .lp-results .answer-bar{margin:.5em 0;transition:transform .5s ease,opacity .4s ease}
  .lp-results .answer-bar.entering{opacity:0}
  .lp-results .answer-label{display:flex;justify-content:space-between;gap:1em;font-weight:600;margin-bottom:.2em}
  .lp-results .answer-label b{font-variant-numeric:tabular-nums;white-space:nowrap}
  .lp-results .answer-track{height:.8em;background:var(--lp-track,#0001);overflow:hidden}
  .lp-results .answer-track i{display:block;height:100%;background:var(--lp-bar,#626a20);transition:width .5s ease}
  .lp-results .answers-more,.lp-results .answers-empty,.lp-results .cloud-empty{opacity:.7;font-size:.85em}
  .lp-results.word-cloud{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:.15em .6em;line-height:1.15;padding:.5em 0}
  .lp-results.word-cloud span{font-weight:750;transition:font-size .4s ease}`;

  function qrSvg(link) {
    if (typeof qrcode !== 'function') return null;
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    const holder = document.createElement('div');
    // Markup comes entirely from the bundled QR library, not from page text.
    holder.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 8, scalable: true });
    return holder.firstElementChild;
  }

  function button(label, onClick, className = '') {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.className = className;
    node.addEventListener('click', onClick);
    return node;
  }

  function build() {
    if (ui) return;
    const style = document.createElement('style');
    if (nonce) style.nonce = nonce;
    style.textContent = css;
    document.head.append(style);
    ui = {};
    ui.bar = document.createElement('div');
    ui.bar.className = 'lp-bar';
    ui.bar.setAttribute('role', 'region');
    ui.bar.setAttribute('aria-label', 'Live poll controls');
    ui.toggle = button('Polls', () => ui.bar.classList.toggle('lp-min'), 'lp-toggle');
    ui.status = Object.assign(document.createElement('span'), { className: 'lp-status', role: 'status' });
    ui.qrButton = button('QR', () => { ui.qr.hidden = false; });
    ui.open = button('Open vote', () => control('open'));
    ui.reveal = button('Close + reveal', () => control('reveal'), 'lp-go');
    ui.percent = button('', () => {
      showResults = !showResults;
      localStorage.setItem('stat121-live-results', showResults ? 'on' : 'off');
      controls();
      if (showResults) refresh(); else clearResults();
    });
    ui.display = button('', () => control('display'));
    ui.projector = Object.assign(document.createElement('a'), { textContent: 'Projector \u2197', target: 'stat121-room-projector', rel: 'noopener' });
    ui.bar.append(ui.toggle, ui.status, ui.qrButton, ui.open, ui.reveal, ui.percent, ui.display, ui.projector);
    ui.qr = Object.assign(document.createElement('div'), { className: 'lp-qr', hidden: true, title: 'Click to close' });
    ui.qr.addEventListener('click', () => { ui.qr.hidden = true; });
    ui.corner = Object.assign(document.createElement('div'), { className: 'lp-corner', hidden: true });
    document.body.append(ui.bar, ui.qr, ui.corner);
    ready.then(() => {
      if (!studentLink) return;
      const big = qrSvg(studentLink);
      const small = qrSvg(studentLink);
      const wrap = document.createElement('div');
      if (big) wrap.append(big);
      ui.qr.replaceChildren(wrap, Object.assign(document.createElement('p'), { textContent: 'Scan to join \u00b7 ' + studentLink.replace(/^https?:\/\//, '') }));
      if (small) ui.corner.replaceChildren(small, Object.assign(document.createElement('small'), { textContent: 'Scan to vote' }));
    });
  }

  function status(text) { if (ui) ui.status.textContent = text; }

  function controls() {
    if (!ui) return;
    ui.projector.href = projectorLink || '#';
    const busy = syncing || !activePoll;
    ui.open.disabled = busy || Boolean(lastResult?.open);
    ui.reveal.disabled = busy || Boolean(lastResult?.revealed);
    ui.percent.textContent = showResults ? 'Hide %' : 'Show %';
    ui.percent.hidden = !activePoll;
    const text = lastResult?.type === 'text';
    ui.display.hidden = !activePoll || !text;
    ui.display.textContent = lastResult?.display === 'cloud' ? 'Bar chart' : 'Word cloud';
    ui.corner.hidden = !activePoll || !lastResult?.open || !ui.corner.firstChild;
  }

  async function control(operation) {
    const poll = activePoll;
    if (!poll || syncing) return;
    ui.open.disabled = ui.reveal.disabled = ui.display.disabled = true;
    try {
      const body = { poll, operation };
      if (operation === 'display') body.display = lastResult?.display === 'cloud' ? 'bars' : 'cloud';
      await api('control', body);
      if (activePoll === poll) status(operation === 'open' ? 'Voting open' : operation === 'reveal' ? 'Results revealed' : 'Display switched');
    } catch (error) {
      status(error.message);
    } finally {
      ui.display.disabled = false;
      refresh();
    }
  }

  // ---- Results drawn on the slide's own poll form.
  function pollForm() {
    const slide = document.getElementById(slideId);
    return slide?.querySelector('[data-poll]') || null;
  }
  function clearResults() {
    for (const node of document.querySelectorAll('.lp-results, .lp-count')) node.remove();
    for (const choice of document.querySelectorAll('.lp-share')) {
      choice.classList.remove('lp-share', 'lp-right');
      choice.querySelector(':scope > .lp-fill')?.remove();
      choice.querySelector(':scope > .lp-pct')?.remove();
      const text = choice.querySelector(':scope > .lp-text');
      if (text) text.replaceWith(...text.childNodes);
    }
  }
  function countLine(form, result) {
    let line = form.querySelector(':scope > .lp-count');
    if (!line) {
      line = Object.assign(document.createElement('p'), { className: 'lp-count' });
      form.append(line);
    }
    line.textContent = `${result.total} ${result.total === 1 ? 'response' : 'responses'} \u00b7 ${result.revealed ? 'results revealed' : result.open ? 'voting open' : 'voting closed'}`;
  }
  // <form data-poll-split>: "busy, tired and hopeful" counts as three words.
  function splitWords(result) {
    const words = new Map();
    for (const entry of result.words || []) {
      if (entry.hidden) continue;
      for (const part of String(entry.text).split(/\s*(?:[,;/&+]|\band\b)\s*/i)) {
        const text = part.replace(/^[\s.!?]+|[\s.!?]+$/g, '');
        const key = text.toLowerCase();
        if (!key) continue;
        const word = words.get(key) || { key, text, count: 0 };
        word.count += entry.count;
        words.set(key, word);
      }
    }
    return { ...result, words: [...words.values()].sort((a, b) => b.count - a.count) };
  }

  function paint(form, result) {
    countLine(form, result);
    if (hideUntilReveal && !result.revealed) { form.querySelector(':scope > .lp-results')?.remove(); return; }
    if (result.type === 'text') {
      let box = form.querySelector(':scope > .lp-results');
      if (!box) {
        box = document.createElement('div');
        form.insertBefore(box, form.querySelector(':scope > .lp-count'));
      }
      if (typeof window.stat121TextResults === 'function') {
        window.stat121TextResults(box, form.hasAttribute('data-poll-split') ? splitWords(result) : result);
        box.classList.add('lp-results');
      }
      return;
    }
    const choices = [...form.querySelectorAll('.choice')];
    const counts = result.counts || [];
    if (choices.length !== counts.length) return;
    choices.forEach((choice, index) => {
      const share = result.total ? Math.round(100 * counts[index] / result.total) : 0;
      if (!choice.classList.contains('lp-share')) {
        const text = Object.assign(document.createElement('span'), { className: 'lp-text' });
        text.append(...choice.childNodes);
        const fill = Object.assign(document.createElement('span'), { className: 'lp-fill' });
        fill.style.width = '0%';
        choice.append(fill, text, Object.assign(document.createElement('span'), { className: 'lp-pct' }));
        choice.classList.add('lp-share');
      }
      choice.querySelector(':scope > .lp-pct').textContent = share + '%';
      requestAnimationFrame(() => { choice.querySelector(':scope > .lp-fill').style.width = share + '%'; });
      choice.classList.toggle('lp-right', Boolean(result.revealed) && result.correct === index);
    });
  }

  async function refresh() {
    clearTimeout(timer);
    const poll = activePoll;
    if (poll && !document.hidden) {
      try {
        const result = await api('results', { poll });
        if (poll === activePoll) {
          lastResult = result;
          const form = pollForm();
          if (form && showResults) paint(form, result);
          if (!syncing) status(result.revealed ? 'Results revealed' : result.open ? `Voting open \u00b7 ${result.total} in` : 'Voting closed');
          controls();
        }
      } catch { /* Try again on the next tick. */ }
    }
    timer = setTimeout(refresh, 2000);
  }

  window.livePolls = {
    slide: (id) => { if (id && id !== slideId) setSlide(String(id)); },
    // Decks can close and reveal the current poll themselves, e.g. when a countdown ends.
    reveal: () => { if (activePoll && !lastResult?.revealed) control('reveal'); },
    active: () => Boolean(activePoll)
  };
  addEventListener('deck:slide', (event) => window.livePolls.slide(event.detail?.id || event.detail));
  addEventListener('hashchange', detect);
  addEventListener('scroll', detect, { passive: true, capture: true });
  addEventListener('resize', detect);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  const start = () => {
    const observer = new MutationObserver(detect);
    for (const slide of slides()) observer.observe(slide, { attributes: true, attributeFilter: ['class', 'hidden', 'aria-hidden', 'aria-current', 'style'] });
    detect();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();

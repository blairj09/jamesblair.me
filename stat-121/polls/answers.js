// Results for free-text STAT 121 polls, shown as a bar chart (default) or a
// word cloud (cloud.js), whichever the instructor picks for the poll.
//
// Bar chart: one bar per distinct answer, most common first, with the count
// and share of all responses. As answers arrive, bars grow and rows slide to
// their new place, so the class can watch the ranking change.
(() => {
  'use strict';
  const shown = 12;

  function makeRow(key) {
    const row = document.createElement('div');
    row.className = 'answer-bar entering';
    row.dataset.word = key;
    const label = document.createElement('div');
    label.className = 'answer-label';
    label.append(document.createElement('span'), document.createElement('b'));
    const track = document.createElement('div');
    track.className = 'answer-track';
    const fill = document.createElement('i');
    fill.style.width = '0%';
    track.append(fill);
    row.append(label, track);
    return row;
  }

  function bars(container, words, total) {
    container.className = 'answer-bars';
    if (!words.length) {
      container.replaceChildren(Object.assign(document.createElement('p'), { className: 'answers-empty', textContent: 'No answers yet.' }));
      return;
    }
    // FLIP: note where each existing row is, reorder, then animate from there.
    const existing = new Map([...container.querySelectorAll('[data-word]')].map((node) => [node.dataset.word, node]));
    const before = new Map([...existing].map(([key, node]) => [key, node.getBoundingClientRect().top]));
    const rows = words.slice(0, shown).map((word) => {
      const row = existing.get(word.key) || makeRow(word.key);
      const share = total ? Math.round(100 * word.count / total) : 0;
      row.querySelector('span').textContent = word.text;
      row.querySelector('b').textContent = `${word.count} · ${share}%`;
      row.dataset.share = share;
      return row;
    });
    const rest = words.length - rows.length;
    const nodes = [...rows];
    if (rest > 0) {
      nodes.push(Object.assign(document.createElement('p'), { className: 'answers-more',
        textContent: `+ ${rest} more ${rest === 1 ? 'answer' : 'answers'}` }));
    }
    container.replaceChildren(...nodes);
    for (const row of rows) {
      const old = before.get(row.dataset.word);
      if (old !== undefined) {
        const shift = old - row.getBoundingClientRect().top;
        if (shift) {
          row.style.transition = 'none';
          row.style.transform = `translateY(${shift}px)`;
        }
      }
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const row of rows) {
        row.style.transition = '';
        row.style.transform = '';
        row.classList.remove('entering');
        row.querySelector('i').style.width = `${row.dataset.share}%`;
      }
    }));
  }

  window.stat121TextResults = function render(container, poll, cloudOptions) {
    const words = (Array.isArray(poll.words) ? poll.words : []).filter((word) => word && word.count > 0 && !word.hidden);
    const mode = poll.display === 'cloud' ? 'cloud' : 'bars';
    if (container.dataset.mode !== mode) {
      container.replaceChildren();
      container.dataset.mode = mode;
    }
    if (mode === 'cloud' && typeof window.stat121Cloud === 'function') window.stat121Cloud(container, words, cloudOptions);
    else bars(container, words, poll.total);
  };
})();

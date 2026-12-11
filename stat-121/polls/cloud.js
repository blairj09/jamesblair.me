// Word cloud for free-text STAT 121 polls. Bigger words were typed by more
// students. The most common answers sit in the middle and smaller ones fan out
// to either side. Words keep their element between refreshes, so they grow
// smoothly instead of jumping.
(() => {
  'use strict';
  const lightColors = ['#245bc5', '#13674d', '#b4541a', '#6d3fb0', '#172e50', '#0f7c8c'];

  function order(words) {
    const out = [];
    words.forEach((word, i) => (i % 2 ? out.push(word) : out.unshift(word)));
    return out;
  }

  window.stat121Cloud = function render(container, words, { min = 1, max = 4.2, colors = lightColors } = {}) {
    const list = (Array.isArray(words) ? words : []).filter((word) => word && word.count > 0 && !word.hidden);
    container.classList.add('word-cloud');
    if (!list.length) {
      container.replaceChildren(Object.assign(document.createElement('p'), { className: 'cloud-empty', textContent: 'No answers yet.' }));
      return;
    }
    const top = Math.max(...list.map((word) => word.count));
    const existing = new Map([...container.querySelectorAll('[data-word]')].map((node) => [node.dataset.word, node]));
    const nodes = order(list).map((word) => {
      const node = existing.get(word.key) || document.createElement('span');
      node.dataset.word = word.key;
      node.textContent = word.text;
      const share = top > 1 ? Math.sqrt((word.count - 1) / (top - 1)) : 1;
      node.style.fontSize = `${(min + (max - min) * (top > 1 ? share : 0.5)).toFixed(2)}em`;
      node.style.color = colors[list.indexOf(word) % colors.length];
      node.title = `${word.count} ${word.count === 1 ? 'student' : 'students'}`;
      return node;
    });
    container.replaceChildren(...nodes);
  };
})();

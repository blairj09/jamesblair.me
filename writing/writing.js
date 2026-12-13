// Handwritten / typed slider for Writing entries.
// Each page is a figure with the typed text underneath and the scan on top. The scan is
// clipped at the divider: left of it is handwriting, right of it is type. A native range
// input drives it, so keyboards and screen readers get a normal slider, and the typed
// text is always in the page for assistive tech, search and copy.
(() => {
  const figures = [...document.querySelectorAll('.scan-compare')];
  if (!figures.length) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const describe = (v) => v >= 100 ? 'All handwritten' : v <= 0 ? 'All typed' : `${v}% handwritten, ${100 - v}% typed`;

  // Aligned pages: the divider steps around whole words. On each line it moves to the gap
  // between the last word whose middle is left of the slider and the next word, so both
  // sides read as complete words. Between lines it sits at the slider.
  function steps(fig) {
    if (fig._steps !== undefined) return fig._steps;
    const lines = [...fig.querySelectorAll('.scan-line')].map((el) => ({
      y: el.dataset.y.split(',').map(Number),
      words: el.dataset.x ? el.dataset.x.split(';').map((w) => w.split(',').map(Number)) : [],
    })).filter((l) => l.words.length).sort((a, b) => a.y[0] - b.y[0]);
    // Lines must not overlap: split any overlap halfway.
    for (let i = 1; i < lines.length; i++) {
      const prev = lines[i - 1].y, cur = lines[i].y;
      if (cur[0] < prev[1]) { const mid = (cur[0] + prev[1]) / 2; prev[1] = mid; cur[0] = mid; }
    }
    fig._steps = lines.length ? lines : null;
    if (fig._steps) {
      fig.classList.add('is-stepped');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none');
      svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'polyline'));
      fig.querySelector('.scan-divider').prepend(svg);
    }
    return fig._steps;
  }
  const cutFor = (words, p) => {
    const i = words.filter(([a, z]) => (a + z) / 2 < p).length;
    const left = words[i - 1], right = words[i];
    if (!left) return Math.min(p, right[0] - 0.004);
    if (!right) return Math.max(p, left[1] + 0.004);
    return p >= left[1] && p <= right[0] ? p : (left[1] + right[0]) / 2;
  };
  function shape(fig, v) {
    const lines = steps(fig);
    const hand = fig.querySelector('.scan-hand');
    if (!lines) { hand.style.clipPath = ''; return; }
    const p = v / 100;
    const edge = [[p, 0]];
    if (v > 0 && v < 100) {
      for (const l of lines) {
        const c = cutFor(l.words, p);
        edge.push([p, l.y[0]], [c, l.y[0]], [c, l.y[1]], [p, l.y[1]]);
      }
    } else for (const l of lines) edge.push([p, l.y[0]], [p, l.y[0]], [p, l.y[1]], [p, l.y[1]]);
    edge.push([p, 1]);
    const pts = edge.map(([x, y]) => `${(x * 100).toFixed(3)}% ${(y * 100).toFixed(3)}%`);
    hand.style.clipPath = `polygon(0% 0%, ${pts.join(', ')}, 0% 100%)`;
    fig.querySelector('.scan-divider polyline').setAttribute('points', edge.map(([x, y]) => `${(x * 100).toFixed(3)},${(y * 100).toFixed(3)}`).join(' '));
  }

  function apply(fig, v) {
    fig.style.setProperty('--pos', v + '%');
    fig.classList.toggle('is-typed', v <= 0);
    fig.classList.toggle('is-hand', v >= 100);
    shape(fig, v);
  }
  function set(fig, value, animate = false) {
    const v = Math.max(0, Math.min(100, Math.round(value)));
    const input = fig.querySelector('input[type=range]');
    const from = Number(fig.style.getPropertyValue('--pos').replace('%', '')) || Number(input.value);
    input.value = v;
    input.setAttribute('aria-valuetext', describe(v));
    cancelAnimationFrame(fig._anim);
    if (!animate || reduce.matches || from === v) return apply(fig, v);
    // Tween in script so the stepped edge moves with the slider.
    const start = performance.now(), ease = (t) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const t = Math.min(1, (now - start) / 450);
      apply(fig, from + (v - from) * ease(t));
      if (t < 1) fig._anim = requestAnimationFrame(step);
    };
    fig._anim = requestAnimationFrame(step);
  }

  // Fit the typed text to the scan's height so the two line up, within readable sizes.
  // When a page is too dense to fit at the smallest size, the page grows taller instead.
  function fit(fig) {
    const typed = fig.querySelector('.scan-typed');
    if (typed.classList.contains('is-aligned')) return fitLines(typed);
    const img = fig.querySelector('.scan-hand img');
    const target = img.getBoundingClientRect().height;
    if (!target) return;
    const min = 14, max = window.innerWidth < 600 ? 19 : 22;
    let lo = min, hi = max;
    typed.style.minHeight = target + 'px';
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      typed.style.fontSize = mid + 'px';
      if (typed.scrollHeight <= target + 1) lo = mid; else hi = mid;
    }
    typed.style.fontSize = lo + 'px';
  }

  // Aligned pages: every typed line sits on its handwritten line. Lines share one size
  // (set in CSS from the page's typical line height). A line too long for its box shrinks
  // to fit. A short one spreads its words to span the same width as the handwriting.
  function fitLines(typed) {
    const width = typed.clientWidth;
    const holder = typed.querySelector('.scan-lines');
    const words = [...typed.querySelectorAll('.scan-line > span')];
    if (!width || !words.length) return;
    // One size for the page: scale type so a typical word fills most of its handwritten
    // spot. Then shrink any word that would still run into the next one.
    holder.style.setProperty('--type-scale', 1);
    words.forEach((w) => { w.style.fontSize = ''; });
    const ratios = words.map((w) => (parseFloat(w.style.getPropertyValue('--ww')) * width) / (w.scrollWidth || 1)).sort((a, b) => a - b);
    const scale = Math.min(1.6, Math.max(0.8, ratios[Math.floor(ratios.length / 2)] * 0.92));
    holder.style.setProperty('--type-scale', scale.toFixed(3));
    // A word may run into the gap after it, but must stop short of the next word.
    for (const line of typed.querySelectorAll('.scan-line')) {
      const spans = [...line.children];
      spans.forEach((w, i) => {
        const size = parseFloat(getComputedStyle(w).fontSize);
        const next = spans[i + 1];
        const room = next ? next.offsetLeft - w.offsetLeft - size * 0.25 : parseFloat(w.style.getPropertyValue('--ww')) * width * 1.15;
        if (w.scrollWidth > room) w.style.fontSize = size * room / w.scrollWidth + 'px';
      });
    }
  }

  for (const fig of figures) {
    const stage = fig.querySelector('.scan-stage');
    const input = fig.querySelector('input[type=range]');
    set(fig, input.value);
    input.addEventListener('input', () => set(fig, input.value));

    // Drag anywhere on the page. touch-action: pan-y keeps vertical scrolling for phones.
    let dragging = false;
    const move = (e) => {
      const r = stage.getBoundingClientRect();
      set(fig, ((e.clientX - r.left) / r.width) * 100);
    };
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      stage.setPointerCapture(e.pointerId);
      fig.classList.add('is-dragging');
      move(e);
    });
    stage.addEventListener('pointermove', (e) => { if (dragging) move(e); });
    const stop = () => { dragging = false; fig.classList.remove('is-dragging'); };
    stage.addEventListener('pointerup', stop);
    stage.addEventListener('pointercancel', stop);

    const img = fig.querySelector('.scan-hand img');
    if (img.complete) fit(fig); else img.addEventListener('load', () => fit(fig), { once: true });
  }

  // One choice for every page.
  const buttons = [...document.querySelectorAll('.scan-modes button')];
  for (const b of buttons) {
    b.addEventListener('click', () => {
      buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      figures.forEach((f) => set(f, Number(b.dataset.mode), true));
    });
  }

  let raf = 0;
  const refit = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => figures.forEach(fit)); };
  let width = window.innerWidth;
  addEventListener('resize', () => { if (window.innerWidth !== width) { width = window.innerWidth; refit(); } });
  document.fonts && document.fonts.ready.then(refit);
})();

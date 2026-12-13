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

  function set(fig, value, animate = false) {
    const v = Math.max(0, Math.min(100, Math.round(value)));
    fig.classList.toggle('is-animating', animate && !reduce.matches);
    fig.style.setProperty('--pos', v + '%');
    fig.classList.toggle('is-typed', v === 0);
    fig.classList.toggle('is-hand', v === 100);
    const input = fig.querySelector('input[type=range]');
    input.value = v;
    input.setAttribute('aria-valuetext', describe(v));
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
    for (const span of typed.querySelectorAll('.scan-lines span')) {
      span.style.fontSize = ''; span.style.wordSpacing = '';
      const box = span.clientWidth, text = span.scrollWidth;
      if (!box) continue;
      if (text > box) { span.style.fontSize = parseFloat(getComputedStyle(span).fontSize) * box / text + 'px'; continue; }
      const gaps = (span.textContent.match(/ /g) || []).length;
      const size = parseFloat(getComputedStyle(span).fontSize);
      if (gaps) span.style.wordSpacing = Math.min((box - text) / gaps, size * 0.6) + 'px';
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

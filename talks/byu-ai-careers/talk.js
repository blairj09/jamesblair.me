/*
 * BYU guest lecture deck engine.
 * Keys: → / Space / PageDown next, ← / PageUp previous, Home, End,
 *       P presenter view, F full screen.
 * Presenter view (?presenter) mirrors the audience window through a BroadcastChannel.
 */
(() => {
  // Set a poll ID here, or open the deck with ?poll=<id>.
  const CONFIG = { pollId: '' };

  const params = new URLSearchParams(location.search);
  const presenting = params.has('presenter');
  const stage = document.getElementById('stage');
  const slides = [...stage.querySelectorAll('.slide')];
  const counter = document.querySelector('.ctl-count');
  const bar = document.querySelector('.progress span');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('byu-ai-careers-deck') : null;

  const state = { index: 0, step: 0, seed: 1 };
  let entered = -1;

  const stepCount = (slide) => {
    if (slide.dataset.steps) return Number(slide.dataset.steps);
    return [...slide.querySelectorAll('[data-step]')].reduce((m, el) => Math.max(m, Number(el.dataset.step)), 0);
  };
  const newSeed = () => Math.floor(Math.random() * 2 ** 31);

  function mulberry32(a) {
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- Rendering ---------- */
  function render({ broadcast = true } = {}) {
    const slide = slides[state.index];
    const changed = entered !== state.index;
    slides.forEach((s, i) => {
      const active = i === state.index;
      s.classList.toggle('is-active', active);
      s.setAttribute('aria-hidden', String(!active));
      s.inert = !active;
    });
    slide.querySelectorAll('[data-step]').forEach((el) => {
      const n = Number(el.dataset.step);
      el.classList.toggle('shown', n <= state.step);
      el.classList.toggle('current', n === state.step);
    });

    if (changed) {
      if (entered >= 0) hooks[slides[entered].dataset.hook]?.leave?.(slides[entered]);
      entered = state.index;
      countUps(slide);
      hooks[slide.dataset.hook]?.enter?.(slide);
      typeLines(slide);
    }
    hooks[slide.dataset.hook]?.step?.(slide, state.step);

    document.title = `${slide.dataset.title} | James Blair`;
    if (counter) counter.textContent = `${state.index + 1} / ${slides.length}`;
    if (bar) bar.style.width = `${((state.index + 1) / slides.length) * 100}%`;
    const hash = `#${slide.id}`;
    if (location.hash !== hash) history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
    if (presenting) renderPresenter();
    if (broadcast && channel) channel.postMessage({ ...state });
  }

  function go(delta) {
    const max = stepCount(slides[state.index]);
    if (delta > 0 && state.step < max) { state.step += 1; render(); return; }
    if (delta < 0 && state.step > 0) { state.step -= 1; render(); return; }
    const next = state.index + delta;
    if (next < 0 || next >= slides.length) return;
    state.index = next;
    state.step = delta < 0 ? stepCount(slides[next]) : 0;
    state.seed = newSeed();
    render();
  }

  function jump(index) {
    state.index = Math.max(0, Math.min(slides.length - 1, index));
    state.step = 0;
    state.seed = newSeed();
    render();
  }

  /* ---------- Count-ups ---------- */
  function countUps(slide) {
    slide.querySelectorAll('[data-count]').forEach((el) => {
      const target = Number(el.dataset.count);
      const fmt = (v) => v.toLocaleString('en-US');
      if (reduceMotion) { el.textContent = fmt(target); return; }
      const start = performance.now() + 350;
      const dur = 1400;
      el.textContent = '0';
      const tick = (now) => {
        const t = Math.min(1, Math.max(0, (now - start) / dur));
        el.textContent = fmt(Math.round(target * (1 - Math.pow(1 - t, 3))));
        if (t < 1 && slide.classList.contains('is-active')) requestAnimationFrame(tick);
        else el.textContent = fmt(target);
      };
      requestAnimationFrame(tick);
    });
  }

  /* ---------- Typed terminal lines ---------- */
  function typeLines(slide) {
    slide.querySelectorAll('.typed').forEach((el) => {
      const text = el.dataset.type || el.textContent;
      if (reduceMotion) { el.textContent = text; return; }
      el.textContent = '';
      let i = 0;
      const timer = setInterval(() => {
        if (!slide.classList.contains('is-active')) { clearInterval(timer); el.textContent = text; return; }
        i += 1;
        el.textContent = text.slice(0, i);
        if (i >= text.length) clearInterval(timer);
      }, 32);
    });
  }

  /* ---------- Slide hooks ---------- */
  const hooks = {
    cover: (() => {
      const svg = () => document.querySelector('#cover .cover-plot');
      const W = 860, H = 720;
      let timer = null, raf = null;
      const rand = mulberry32(42);
      const data = Array.from({ length: 34 }, (_, i) => {
        const x = 4 + i * 2.8 + (rand() - .5) * 3;
        const noise = (rand() + rand() + rand() - 1.5) * 16;
        return [x, Math.max(4, Math.min(96, 14 + .72 * x + noise))];
      });
      const fit = (pts) => {
        const n = pts.length;
        const mx = pts.reduce((s, p) => s + p[0], 0) / n;
        const my = pts.reduce((s, p) => s + p[1], 0) / n;
        let sxy = 0, sxx = 0, syy = 0;
        pts.forEach(([x, y]) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; });
        const b = sxy / sxx;
        return { a: my - b * mx, b, r: sxy / Math.sqrt(sxx * syy) };
      };
      const X = (x) => (x / 100) * W;
      const Y = (y) => H - (y / 100) * H;
      return {
        enter() {
          const root = svg();
          const g = root.querySelector('.cover-points');
          const line = root.querySelector('.cover-fit');
          const eq = root.querySelector('.cover-eq');
          g.replaceChildren();
          line.classList.remove('on');
          eq.textContent = '';
          clearInterval(timer); cancelAnimationFrame(raf);
          const shown = [];
          const cur = { y0: Y(50), y1: Y(50) };
          let target = { ...cur };
          const draw = () => {
            cur.y0 += (target.y0 - cur.y0) * .12;
            cur.y1 += (target.y1 - cur.y1) * .12;
            line.setAttribute('x1', X(0)); line.setAttribute('x2', X(100));
            line.setAttribute('y1', cur.y0); line.setAttribute('y2', cur.y1);
            raf = requestAnimationFrame(draw);
          };
          const add = () => {
            const p = data[shown.length];
            shown.push(p);
            const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            c.setAttribute('cx', X(p[0])); c.setAttribute('cy', Y(p[1])); c.setAttribute('r', 10);
            g.append(c);
            if (shown.length >= 3) {
              const { a, b, r } = fit(shown);
              target = { y0: Y(a), y1: Y(a + b * 100) };
              line.classList.add('on');
              eq.textContent = `ŷ = ${a.toFixed(1)} + ${b.toFixed(2)}x   ·   r = ${r.toFixed(2)}   ·   n = ${shown.length}`;
            }
          };
          if (reduceMotion) {
            data.forEach(() => add());
            cur.y0 = target.y0; cur.y1 = target.y1;
            draw(); cancelAnimationFrame(raf);
            return;
          }
          draw();
          setTimeout(() => {
            timer = setInterval(() => {
              add();
              if (shown.length >= data.length) clearInterval(timer);
            }, 120);
          }, 700);
        },
        leave() {
          clearInterval(timer);
          setTimeout(() => cancelAnimationFrame(raf), 600);
        }
      };
    })(),

    poll: {
      enter(slide) {
        const id = (params.get('poll') || CONFIG.pollId || '').trim();
        if (!id || !/^[A-Za-z0-9_-]{4,80}$/.test(id)) return;
        const frame = slide.querySelector('.poll-embed');
        const src = `/stat-121/polls/?poll=${encodeURIComponent(id)}&present=1`;
        if (frame.getAttribute('src') !== src) frame.src = src;
        frame.hidden = false;
        slide.querySelector('.poll-frame').classList.add('is-live');
      }
    },

    evalsim: (() => {
      const sizes = [0, 10, 50, 200];
      const P = 0.9, Z = 1.96;
      let outcomes = [], shownN = 0, seedUsed = null;
      const wilson = (k, n) => {
        const p = k / n, z2 = Z * Z;
        const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
        const half = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
        return [Math.max(0, centre - half), Math.min(1, centre + half)];
      };
      const pos = (v) => `${Math.max(0, Math.min(100, ((v - .5) / .5) * 100))}%`;
      const pct = (v) => `${Math.round(v * 100)}%`;
      return {
        enter(slide) {
          const grid = slide.querySelector('.sim-grid');
          grid.replaceChildren(...Array.from({ length: 200 }, () => {
            const i = document.createElement('i'); i.className = 'ghost'; return i;
          }));
          shownN = 0; seedUsed = null;
        },
        step(slide, step) {
          if (seedUsed !== state.seed) {
            const rand = mulberry32(state.seed);
            outcomes = Array.from({ length: 200 }, () => rand() < P);
            seedUsed = state.seed;
            shownN = 0;
          }
          const n = sizes[Math.min(step, 3)];
          const cells = slide.querySelectorAll('.sim-grid i');
          const prev = Math.min(shownN, n);
          cells.forEach((cell, i) => {
            if (i < n) {
              const cls = outcomes[i] ? '' : 'fail';
              if (i >= prev || cell.classList.contains('ghost')) {
                cell.className = cls;
                cell.style.animationDelay = reduceMotion ? '0ms' : `${Math.round(((i - prev) / Math.max(1, n - prev)) * 900)}ms`;
              } else cell.className = cls;
            } else { cell.className = 'ghost'; cell.style.animationDelay = ''; }
          });
          shownN = n;
          const out = (k) => slide.querySelector(`[data-sim="${k}"]`);
          const band = slide.querySelector('.ci-band');
          const point = slide.querySelector('.ci-point');
          const hints = ['Press next to run the agent 10 times.', 'Press next for 50 runs.', 'Press next for 200 runs.', 'True success rate in this simulation: 90%.'];
          out('hint').textContent = hints[Math.min(step, 3)];
          if (!n) {
            out('n').textContent = '0'; out('rate').textContent = '–'; out('ci').textContent = '–';
            band.style.left = '0%'; band.style.width = '0%'; point.classList.remove('on');
            return;
          }
          const k = outcomes.slice(0, n).filter(Boolean).length;
          const [lo, hi] = wilson(k, n);
          out('n').textContent = n;
          out('rate').textContent = `${k} of ${n} · ${pct(k / n)}`;
          out('ci').textContent = `${pct(lo)} to ${pct(hi)}`;
          band.style.left = pos(lo);
          band.style.width = `calc(${pos(hi)} - ${pos(lo)})`;
          point.style.left = pos(k / n);
          point.classList.add('on');
          out('live').textContent = `${n} runs, ${k} succeeded. 95% interval ${pct(lo)} to ${pct(hi)}.`;
        }
      };
    })(),

    pipeline: {}
  };

  /* ---------- Scaling ---------- */
  function fit() {
    if (presenting) {
      const frame = document.querySelector('.pv-frame');
      stage.style.setProperty('--scale', frame.clientWidth / 1920);
    } else {
      stage.style.setProperty('--scale', Math.min(innerWidth / 1920, innerHeight / 1080));
    }
  }

  /* ---------- Presenter view ---------- */
  const pv = presenting ? {
    root: document.querySelector('.presenter'),
    title: document.querySelector('.pv-title'),
    notes: document.querySelector('.pv-notes'),
    step: document.querySelector('.pv-step'),
    next: document.querySelector('.pv-next'),
    timer: document.querySelector('.pv-timer'),
    clock: document.querySelector('.pv-clock'),
    started: Date.now()
  } : null;

  function renderPresenter() {
    const slide = slides[state.index];
    const max = stepCount(slide);
    pv.title.textContent = `${state.index + 1} / ${slides.length} · ${slide.dataset.title}`;
    pv.notes.textContent = (slide.querySelector('.notes')?.textContent || '').trim().replace(/\n[ \t]+/g, '\n');
    pv.step.textContent = max ? `Step ${state.step} of ${max}` : '';
    const following = slides[state.index + 1];
    pv.next.textContent = state.step < max ? 'Next: reveal the next step' : (following ? `Next slide: ${following.dataset.title}` : 'Last slide');
  }

  function setupPresenter() {
    document.body.classList.add('presenting');
    pv.root.hidden = false;
    document.querySelector('.pv-frame').append(stage);
    document.querySelector('[data-pv="prev"]').addEventListener('click', () => go(-1));
    document.querySelector('[data-pv="next"]').addEventListener('click', () => go(1));
    document.querySelector('[data-pv="reset"]').addEventListener('click', () => { pv.started = Date.now(); });
    const pad = (n) => String(n).padStart(2, '0');
    setInterval(() => {
      const s = Math.floor((Date.now() - pv.started) / 1000);
      pv.timer.textContent = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
      pv.clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }, 500);
    new ResizeObserver(fit).observe(document.querySelector('.pv-frame'));
  }

  function openPresenter() {
    const url = `${location.pathname}?presenter${params.get('poll') ? `&poll=${encodeURIComponent(params.get('poll'))}` : ''}#${slides[state.index].id}`;
    window.open(url, 'byu-deck-presenter', 'width=1280,height=800');
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  /* ---------- Input ---------- */
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Ignore typing in form fields, including ones inside shadow roots (e.g. the Vercel comment toolbar).
    const origin = e.composedPath?.()[0] || e.target;
    if (origin.isContentEditable || origin.matches?.('input, textarea, select')) return;
    if (origin !== e.target && e.target.shadowRoot) return;
    const k = e.key;
    if (['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter'].includes(k)) {
      if (k === 'Enter' && e.target.matches?.('button, a')) return;
      e.preventDefault(); go(1);
    } else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) { e.preventDefault(); go(-1); }
    else if (k === 'Home') { e.preventDefault(); jump(0); }
    else if (k === 'End') { e.preventDefault(); jump(slides.length - 1); }
    else if (k === 'p' || k === 'P') { if (!presenting) openPresenter(); }
    else if (k === 'f' || k === 'F') toggleFullscreen();
  });

  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.go;
    if (a === 'next') go(1);
    else if (a === 'prev') go(-1);
    else if (a === 'presenter') openPresenter();
    else if (a === 'fullscreen') toggleFullscreen();
  }));

  let uiTimer;
  addEventListener('pointermove', () => {
    document.body.classList.add('show-ui');
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => document.body.classList.remove('show-ui'), 2500);
  });

  let startX = null;
  stage.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') startX = e.clientX; });
  stage.addEventListener('pointerup', (e) => {
    if (startX === null) return;
    const d = e.clientX - startX; startX = null;
    if (Math.abs(d) > 50) go(d < 0 ? 1 : -1);
  });

  channel?.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m.index !== 'number') return;
    if (m.hello) { channel.postMessage({ ...state }); return; }
    state.index = Math.max(0, Math.min(slides.length - 1, m.index));
    state.step = m.step;
    state.seed = m.seed;
    render({ broadcast: false });
  });

  addEventListener('hashchange', () => {
    const i = slides.findIndex((s) => `#${s.id}` === location.hash);
    if (i >= 0 && i !== state.index) jump(i);
  });
  addEventListener('resize', fit);

  /* ---------- Start ---------- */
  const startIndex = slides.findIndex((s) => `#${s.id}` === location.hash);
  state.index = startIndex >= 0 ? startIndex : 0;
  state.seed = newSeed();
  if (presenting) setupPresenter();
  fit();
  render({ broadcast: false });
  // A presenter window asks the audience window for its position.
  if (presenting && channel) channel.postMessage({ hello: true, index: state.index, step: 0, seed: 0 });
})();

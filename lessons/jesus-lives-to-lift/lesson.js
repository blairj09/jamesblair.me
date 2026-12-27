/*
 * Elders quorum lesson deck: "Jesus Lives to Lift".
 * Keys: → / Space / PageDown next, ← / PageUp previous, Home, End,
 *       P presenter view, F full screen.
 * Presenter view (?presenter) mirrors the audience window through a BroadcastChannel.
 * Live word clouds come from /stat-121/polls/live-deck.js; open the deck with ?room=<id>.
 */
(() => {
  const params = new URLSearchParams(location.search);
  const presenting = params.has('presenter');
  const room = /^[a-f0-9]{24}$/.test(params.get('room') || '') ? params.get('room') : '';
  const stage = document.getElementById('stage');
  const slides = [...stage.querySelectorAll('.slide')];
  const counter = document.querySelector('.ctl-count');
  const bar = document.querySelector('.progress span');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('jesus-lives-to-lift-deck') : null;
  const SVG = 'http://www.w3.org/2000/svg';

  const state = { index: 0, step: 0 };
  let entered = -1;

  const stepCount = (slide) => {
    if (slide.dataset.steps) return Number(slide.dataset.steps);
    return [...slide.querySelectorAll('[data-step]')].reduce((m, el) => Math.max(m, Number(el.dataset.step)), 0);
  };
  const rand = (a, b) => a + Math.random() * (b - a);
  const svgEl = (name, attrs) => {
    const node = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };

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
      hooks[slide.dataset.hook]?.enter?.(slide);
      fly(slide);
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
    render();
  }

  function jump(index) {
    state.index = Math.max(0, Math.min(slides.length - 1, index));
    state.step = 0;
    render();
  }

  /* ---------- The glider that flies through the deck ----------
     Slides with data-alt (0 low, 1 high) show one small glider in the top band.
     It glides from where it was to its new altitude, so the deck's arc reads as a flight:
     drifting down through the hard questions, climbing through the invitation. */
  const flight = document.querySelector('.flight');
  const flightGlider = flight?.querySelector('.flight-glider');
  const flightTrail = flight?.querySelector('.flight-trail');
  let lastPoint = null;
  function fly(slide) {
    if (!flight) return;
    const alt = Number(slide.dataset.alt);
    if (!slide.dataset.alt || Number.isNaN(alt)) { flight.classList.remove('on'); lastPoint = null; return; }
    const x = 1500 + (state.index / (slides.length - 1)) * 280;
    const y = 330 - alt * 270;
    const from = lastPoint || { x: x - 260, y: y + 40 };
    const climbing = y < from.y;
    flight.classList.toggle('dark', slide.classList.contains('t-dark'));
    flight.classList.add('on');
    const tilt = Math.max(-14, Math.min(14, (y - from.y) / 6));
    flightGlider.style.transition = lastPoint ? '' : 'none';
    if (!lastPoint) flightGlider.style.transform = `translate(${from.x}px, ${from.y}px) rotate(90deg)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      flightGlider.style.transition = '';
      flightGlider.style.transform = `translate(${x}px, ${y}px) rotate(${90 + tilt}deg)`;
    }));
    const midY = climbing ? Math.min(from.y, y) - 30 : Math.max(from.y, y) + 30;
    flightTrail.setAttribute('d', `M${from.x - 220} ${from.y + 10} Q${(from.x + x) / 2} ${midY} ${x - 80} ${y}`);
    lastPoint = { x, y };
  }

  const hooks = {
    // Painted sky (sky.js): sailplanes circling a thermal, or one caught in sink.
    sky: {
      enter(slide) {
        const canvas = slide.querySelector('.sky-canvas');
        if (!canvas || !window.LiftSky) return;
        canvas._sky ||= window.LiftSky.mount(canvas, { scene: canvas.dataset.scene });
        canvas._sky.start();
      },
      leave(slide) {
        const canvas = slide.querySelector('.sky-canvas');
        setTimeout(() => { if (!slide.classList.contains('is-active')) canvas?._sky?.stop(); }, 600);
      }
    },

    // Word cloud slides: Next starts a countdown. At zero the live poll closes and reveals.
    poll: (() => {
      const timers = new Map();
      const stop = (slide) => { clearInterval(timers.get(slide)); timers.delete(slide); };
      return {
        enter(slide) { stop(slide); slide.classList.remove('timing', 'revealed'); },
        step(slide, step) {
          const total = Number(slide.dataset.seconds) || 30;
          const box = slide.querySelector('.countdown');
          const num = slide.querySelector('.cd-num');
          const ring = slide.querySelector('.cd-ring');
          if (step < 1) { stop(slide); slide.classList.remove('timing', 'revealed'); num.textContent = total; ring.style.strokeDashoffset = 0; return; }
          if (timers.has(slide) || slide.classList.contains('revealed')) return;
          const end = performance.now() + total * 1000;
          slide.classList.add('timing');
          const tick = () => {
            const left = Math.max(0, (end - performance.now()) / 1000);
            num.textContent = Math.ceil(left);
            ring.style.strokeDashoffset = String(100 - (left / total) * 100);
            box.classList.toggle('last', left <= 5);
            if (left <= 0) {
              stop(slide);
              slide.classList.replace('timing', 'revealed');
              window.livePolls?.reveal?.();
            }
          };
          tick();
          timers.set(slide, setInterval(tick, 100));
        },
        leave(slide) { stop(slide); }
      };
    })(),

    // Rising and falling chevrons behind the two gliders.
    columns: {
      enter(slide) {
        for (const group of slide.querySelectorAll('.col-arrows')) {
          if (group.childElementCount) continue;
          const up = group.classList.contains('up');
          for (let col = 0; col < 4; col++) {
            for (let row = 0; row < 3; row++) {
              const x = 120 + col * 120, y = 180 + row * 120 + (col % 2) * 40;
              const d = up ? `M${x - 22} ${y + 12} L${x} ${y - 10} L${x + 22} ${y + 12}` : `M${x - 22} ${y - 12} L${x} ${y + 10} L${x + 22} ${y - 12}`;
              const path = svgEl('path', { d });
              path.style.animationDelay = `${-(row * .8 + col * .3)}s`;
              group.append(path);
            }
          }
        }
      }
    },

    clip: (() => {
      // Each clip slide plays its own short file (data-src), cut from the talk. data-talk says where it sits in the talk.
      function setup(slide) {
        const video = slide.querySelector('.clip');
        if (video.dataset.ready) return video;
        video.dataset.ready = '1';
        const hint = slide.querySelector('.clip-hint');
        hint.textContent = `Press Next to play · ${slide.dataset.talk} in the talk`;
        video.muted = presenting; // Sound plays from the audience window only.
        video.addEventListener('error', () => { hint.textContent = `Video not loaded. This clip is ${slide.dataset.talk} in the talk.`; });
        video.addEventListener('ended', () => slide.classList.remove('playing'));
        video.addEventListener('click', () => (video.paused ? video.play() : video.pause()));
        video.src = slide.dataset.src;
        return video;
      }
      return {
        enter(slide) { setup(slide); },
        step(slide, step) {
          const video = setup(slide);
          if (step >= 1) {
            if (video.ended) video.currentTime = 0;
            slide.classList.add('playing');
            video.play().catch(() => {});
          } else {
            video.pause();
            video.currentTime = 0;
            slide.classList.remove('playing');
          }
        },
        leave(slide) {
          const video = slide.querySelector('.clip');
          video.pause();
          slide.classList.remove('playing');
        }
      };
    })()
  };

  /* ---------- Join QR codes (shown when the deck runs with ?room=) ---------- */
  function showJoinCodes() {
    if (!room || presenting || typeof qrcode !== 'function') return;
    const link = new URL(`/lessons/jesus-lives-to-lift/join/?room=${room}`, location.origin).href;
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    for (const card of document.querySelectorAll('.join-card')) {
      // Markup comes entirely from the bundled QR library, not from page text.
      card.querySelector('.join-qr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
      card.hidden = false;
    }
  }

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
    window.open(`${location.pathname}?presenter#${slides[state.index].id}`, 'lift-deck-presenter', 'width=1280,height=800');
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  /* ---------- Input ---------- */
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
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
  if (presenting) setupPresenter();
  fit();
  render({ broadcast: false });
  if (document.readyState === 'complete') showJoinCodes();
  else addEventListener('load', showJoinCodes);
  if (presenting && channel) channel.postMessage({ hello: true, index: state.index, step: 0 });
})();

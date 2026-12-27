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

  const state = { index: 0, step: 0 };
  let entered = -1;

  const stepCount = (slide) => {
    if (slide.dataset.steps) return Number(slide.dataset.steps);
    return [...slide.querySelectorAll('[data-step]')].reduce((m, el) => Math.max(m, Number(el.dataset.step)), 0);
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
  let lastPoint = null;
  function fly(slide) {
    if (!flight) return;
    const alt = Number(slide.dataset.alt);
    if (!slide.dataset.alt || Number.isNaN(alt)) { flight.classList.remove('on'); lastPoint = null; return; }
    const x = 1500 + (state.index / (slides.length - 1)) * 280;
    const y = 200 - alt * 150;
    const from = lastPoint || { x: x - 260, y: y + 40 };
    flight.classList.toggle('dark', slide.classList.contains('t-dark'));
    flight.classList.add('on');
    const tilt = Math.max(-14, Math.min(14, (y - from.y) / 6));
    flightGlider.style.transition = lastPoint ? '' : 'none';
    if (!lastPoint) flightGlider.style.transform = `translate(${from.x}px, ${from.y}px) rotate(90deg)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      flightGlider.style.transition = '';
      flightGlider.style.transform = `translate(${x}px, ${y}px) rotate(${90 + tilt}deg)`;
    }));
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

    // Word cloud slides: Next starts a countdown. At zero, or on Next again, the live poll
    // closes and reveals. Step 2 is the revealed cloud, so coming back later still shows it.
    poll: (() => {
      const timers = new Map();
      const done = new Set();
      const show = (slide) => {
        stop(slide);
        done.add(slide);
        slide.classList.remove('timing');
        slide.classList.add('revealed');
        window.livePolls?.reveal?.();
      };
      const stop = (slide) => { clearInterval(timers.get(slide)); timers.delete(slide); };
      return {
        enter(slide) { stop(slide); slide.classList.remove('timing', 'revealed'); },
        step(slide, step) {
          const total = Number(slide.dataset.seconds) || 30;
          const box = slide.querySelector('.countdown');
          const num = slide.querySelector('.cd-num');
          const ring = slide.querySelector('.cd-ring');
          if (step < 1) { stop(slide); slide.classList.remove('timing', 'revealed'); num.textContent = total; ring.style.strokeDashoffset = 0; return; }
          if (step >= 2 || done.has(slide)) { show(slide); return; }
          if (timers.has(slide)) return;
          const end = performance.now() + total * 1000;
          slide.classList.add('timing');
          const tick = () => {
            const left = Math.max(0, (end - performance.now()) / 1000);
            num.textContent = Math.ceil(left);
            ring.style.strokeDashoffset = String(100 - (left / total) * 100);
            box.classList.toggle('last', left <= 5);
            if (left <= 0) { stop(slide); state.step = 2; render(); }
          };
          tick();
          timers.set(slide, setInterval(tick, 100));
        },
        leave(slide) { stop(slide); }
      };
    })(),

    clip: (() => {
      // Each clip slide plays its own short file (data-src), cut from the talk. data-talk says where it sits in the talk.
      function setup(slide) {
        const video = slide.querySelector('.clip');
        if (video.dataset.ready) return video;
        video.dataset.ready = '1';
        const hint = slide.querySelector('.clip-hint');
        hint.textContent = `${'autoplay' in slide.dataset ? 'Click' : 'Press Next'} to play · ${slide.dataset.talk} in the talk`;
        video.muted = presenting; // Sound plays from the audience window only.
        video.addEventListener('playing', () => { slide.classList.remove('failed'); slide.classList.add('playing'); });
        video.addEventListener('error', () => { slide.classList.add('failed'); hint.textContent = `Video not loaded. This clip is ${slide.dataset.talk} in the talk.`; });
        video.addEventListener('ended', () => slide.classList.remove('playing'));
        controls(slide, video);
        video.src = slide.dataset.src;
        return video;
      }
      const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
      function controls(slide, video) {
        const box = slide.querySelector('.clip-bar');
        const seek = box.querySelector('.clip-seek');
        const time = box.querySelector('.clip-time');
        const play = box.querySelector('[data-clip="play"]');
        const mute = box.querySelector('[data-clip="mute"]');
        let resume = false; // Playing before a drag started, so carry on after it.
        let dragging = false;
        const draw = () => {
          const total = video.duration || 0;
          if (!dragging) seek.value = total ? (video.currentTime / total) * 100 : 0;
          seek.style.setProperty('--at', `${seek.value}%`);
          const now = dragging ? (seek.value / 100) * total : video.currentTime;
          time.textContent = `${clock(now)} / ${clock(total)}`;
          seek.setAttribute('aria-valuetext', time.textContent);
          const stopped = video.paused && !dragging;
          box.classList.toggle('paused', stopped);
          play.setAttribute('aria-label', stopped ? 'Play' : 'Pause');
          box.classList.toggle('muted', video.muted);
          mute.setAttribute('aria-label', video.muted ? 'Unmute' : 'Mute');
        };
        // The presenter window and the audience window play and seek together.
        const share = (playing) => channel?.postMessage({ clip: slide.id, playing, time: video.currentTime });
        const toggle = () => {
          const start = video.paused;
          if (start) video.play().catch(() => {}); else video.pause();
          share(start);
        };
        const release = () => {
          if (!dragging) return;
          dragging = false;
          if (resume) video.play().catch(() => {});
          share(resume);
          seek.blur(); // Give the arrow keys and clicker back to the deck.
          draw();
        };
        for (const type of ['timeupdate', 'play', 'pause', 'seeked', 'ended', 'loadedmetadata', 'volumechange']) video.addEventListener(type, draw);
        video.addEventListener('click', toggle);
        play.addEventListener('click', (e) => { toggle(); if (e.detail) play.blur(); });
        mute.addEventListener('click', (e) => { video.muted = !video.muted; if (e.detail) mute.blur(); });
        seek.addEventListener('pointerdown', () => { dragging = true; resume = !video.paused; video.pause(); });
        seek.addEventListener('input', () => {
          if (video.duration) video.currentTime = (seek.value / 100) * video.duration;
          if (!dragging) share(!video.paused);
          draw();
        });
        for (const type of ['pointerup', 'pointercancel']) seek.addEventListener(type, release);
        box.addEventListener('pointerdown', (e) => e.stopPropagation()); // A drag here isn't a slide swipe.
        draw();
      }
      return {
        prepare: setup, // Start loading early, so clips play without a wait on slow Wi-Fi.
        sync(slide, { playing, time }) {
          const video = setup(slide);
          if (Math.abs(video.currentTime - time) > .4) video.currentTime = time;
          if (playing) { slide.classList.add('playing'); video.play().catch(() => {}); } else video.pause();
        },
        enter(slide) {
          const video = setup(slide);
          if (!('autoplay' in slide.dataset)) return;
          video.currentTime = 0;
          slide.classList.remove('failed');
          slide.classList.add('playing');
          // If the browser blocks autoplay, show the title card. A click plays it.
          video.play().catch((error) => { if (error.name === 'NotAllowedError') slide.classList.add('failed'); });
        },
        step(slide, step) {
          const video = setup(slide);
          if ('autoplay' in slide.dataset) return;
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

  /* ---------- Word cloud sizing ----------
     live-deck.js draws the words. This picks the largest type size that fits the slide,
     however many answers come in, and lifts each new word into place. */
  function fitCloud(box) {
    let low = 8;
    let high = 64;
    while (high - low > 1) {
      const size = (low + high) / 2;
      box.style.fontSize = `${size}px`;
      if (box.scrollHeight <= box.clientHeight && box.scrollWidth <= box.clientWidth) low = size;
      else high = size;
    }
    box.style.fontSize = `${low}px`;
  }
  function watchClouds() {
    for (const form of document.querySelectorAll('.poll-slide form')) {
      new MutationObserver(() => {
        const box = form.querySelector('.lp-results.word-cloud');
        if (!box) return;
        fitCloud(box);
        [...box.querySelectorAll('[data-word]:not([data-seen])')].forEach((word, i) => {
          word.dataset.seen = '';
          if (reduceMotion) return;
          word.animate([{ opacity: 0, transform: 'translateY(40px)' }, { opacity: 1, transform: 'none' }],
            { duration: 900, delay: Math.min(i * 70, 1400), easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
        });
      }).observe(form, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    document.fonts?.ready.then(() => document.querySelectorAll('.lp-results.word-cloud').forEach(fitCloud));
  }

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

  /* ---------- Starting live questions ----------
     Only a browser signed in at /admin/ can use this. It makes a fresh set of
     polls and a room, then reopens the deck with them. */
  async function offerStart() {
    const button = document.querySelector('[data-start]');
    if (!button || presenting) return;
    const api = (action, body) => fetch(`/api/poll-admin/?action=${action}`, body && {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }).then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Try again');
      return data;
    });
    const { signedIn } = await api('session').catch(() => ({}));
    if (!signedIn) {
      // With a room but no sign-in, phones would wait forever. Say so where the presenter can see it.
      if (!room) return;
      button.textContent = 'Sign in to run the questions';
      button.hidden = false;
      document.body.classList.add('needs-signin');
      button.addEventListener('click', () => location.assign(`/admin/?next=${encodeURIComponent(location.pathname + location.search)}`));
      return;
    }
    const label = room ? 'New live questions' : 'Start live questions';
    button.textContent = label;
    button.hidden = false;
    button.addEventListener('click', async () => {
      button.disabled = true;
      button.textContent = 'Starting…';
      try {
        const polls = [...document.querySelectorAll('.poll-slide')].map((slide) => {
          const form = slide.querySelector('[data-poll]');
          return { slide: slide.id, type: 'text', question: form.dataset.pollQuestion, display: form.dataset.pollDisplay };
        });
        const made = await api('deck-start', { title: slides[0].dataset.title, polls });
        location.assign(`${location.pathname}?room=${made.room}`);
      } catch (error) {
        button.textContent = error.message;
        setTimeout(() => { button.textContent = label; button.disabled = false; }, 4000);
      }
    });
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
  addEventListener('pointermove', (e) => {
    if (!e.movementX && !e.movementY && e.pointerType === 'mouse') return; // Hiding the cursor can fire a still move.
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
    if (m?.clip) {
      const slide = slides[state.index];
      if (slide.id === m.clip) hooks.clip.sync(slide, m);
      return;
    }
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
  watchClouds();
  fit();
  render({ broadcast: false });
  if (!presenting) document.querySelectorAll('.clip-slide').forEach(hooks.clip.prepare);
  offerStart();
  if (document.readyState === 'complete') showJoinCodes();
  else addEventListener('load', showJoinCodes);
  if (presenting && channel) channel.postMessage({ hello: true, index: state.index, step: 0 });
})();

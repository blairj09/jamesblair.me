// One ink line for the homepage.
//
// A single fountain pen stroke starts under the wordmark, strikes out the hero's
// blanks, writes a heartbeat, draws the line portrait, then follows the reader down
// the page and turns into a doodle at each [data-ink] slot. The stroke only ever
// moves forward. With reduced motion the whole line is drawn at once and the
// headline stays still. Without JavaScript the hero shows the static portrait.
(() => {
  const page = document.body;
  if (!page.querySelector('[data-ink]')) return;
  const NS = 'http://www.w3.org/2000/svg';
  const RM = matchMedia('(prefers-reduced-motion: reduce)');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const el = (t, a = {}) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const circ = (cx, cy, r, a0, a1, n = 18) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  const dup = (P) => P.flatMap((p) => [p, p]);

  // Catmull-Rom through the points, about one sample every 3px.
  function spline(P) {
    const o = [P[0]];
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
      const seg = Math.max(1, Math.min(24, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 3)));
      for (let j = 1; j <= seg; j++) {
        const t = j / seg, t2 = t * t, t3 = t2 * t;
        o.push([0, 1].map((k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
      }
    }
    return o;
  }
  // Fountain pen outline: width follows the stroke angle against a fixed nib, ends taper.
  function pen(pts, w, nib = -0.75) {
    const n = pts.length, L = [0];
    for (let i = 1; i < n; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const T = L[n - 1] || 1, lf = [], rt = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 2)], b = pts[Math.min(n - 1, i + 2)], ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const nibw = 0.36 + 0.64 * Math.abs(Math.sin(ang - nib)), ends = Math.min(1, 0.35 + L[i] / (w * 5), 0.45 + (T - L[i]) / (w * 7));
      const hw = w * nibw * ends / 2, nx = -Math.sin(ang), ny = Math.cos(ang);
      lf.push([pts[i][0] + nx * hw, pts[i][1] + ny * hw]); rt.push([pts[i][0] - nx * hw, pts[i][1] - ny * hw]);
    }
    const f = (p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1);
    return 'M' + lf.map(f).join('L') + 'L' + rt.reverse().map(f).join('L') + 'Z';
  }
  const cl = (pts) => 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L');

  // The line portrait, one unbroken line (800 x 1040 drawing space, traced from the headshot).
  const LINE = [
    [742, 800], [718, 720], [670, 664], [602, 630], [528, 606],
    [522, 680], [470, 714], [384, 724], [302, 700], [222, 650], [160, 590],
    [92, 620], [30, 664], [6, 712], [26, 688], [92, 628], [202, 578],
    [262, 630], [342, 671], [422, 687], [494, 670], [505, 620],
    [510, 575], [505, 522], [544, 450], [556, 438],
    [574, 426], [592, 390], [604, 332], [598, 298], [578, 306],
    [585, 252], [583, 182], [562, 116], [512, 66], [442, 42], [364, 44], [292, 70], [242, 118], [218, 182], [223, 252],
    [222, 300], [206, 290], [198, 322], [205, 372], [223, 410], [242, 420],
    [252, 450], [286, 515], [340, 563], [396, 580], [452, 563], [500, 518], [486, 478],
    [472, 457], [434, 463], [392, 466], [352, 462], [310, 456],
    [318, 462], [352, 489], [393, 501], [436, 490], [467, 462],
    [479, 445], [464, 410],
    [440, 421], [412, 428], [388, 424], [374, 408], [390, 380], [394, 334],
    [362, 334], [338, 328], [312, 330], [288, 320],
    [298, 306], [320, 297], [342, 303], [356, 316],
    [398, 318],
    [440, 317], [454, 304], [477, 297], [500, 303], [513, 317],
    [538, 290], [556, 214], [552, 158], [506, 136], [430, 136], [352, 142], [288, 160], [244, 196]];

  // Doodles in a unit box: [aspect (w/h), points].
  const wrench = (() => {
    const p = [[0.26, 0.44], [0.5, 0.437], [0.72, 0.435], ...circ(0.84, 0.5, 0.15, -155, -35, 10), [0.96, 0.42], [0.96, 0.42], [0.86, 0.44], [0.86, 0.44], [0.855, 0.56], [0.855, 0.56], [0.96, 0.58], [0.96, 0.58], ...circ(0.84, 0.5, 0.15, 35, 155, 10), [0.5, 0.563], [0.26, 0.56], ...circ(0.14, 0.5, 0.13, 30, 330, 22), [0.19, 0.47], ...circ(0.14, 0.5, 0.055, 0, 360, 12), [0.2, 0.52]];
    const c = Math.cos(-0.62), s = Math.sin(-0.62);
    return p.map(([x, y]) => { const dx = x - 0.5, dy = y - 0.5; return [0.5 + dx * c - dy * s, 0.5 + dx * s + dy * c]; });
  })();
  const DOODLES = {
    bubble: [1.25, [...circ(0.5, 0.4, 0.36, -90, 110, 20), [0.2, 0.95], [0.33, 0.71], ...circ(0.5, 0.4, 0.36, 125, 250, 12),
      [0.3, 0.3], ...Array.from({ length: 16 }, (_, i) => [0.3 + 0.4 * i / 15, 0.3 + 0.025 * Math.sin(i * 1.7)]), [0.68, 0.36], [0.3, 0.43],
      ...Array.from({ length: 12 }, (_, i) => [0.3 + 0.3 * i / 11, 0.43 + 0.025 * Math.sin(i * 1.7 + 1)]), [0.64, 0.47], [0.84, 0.5]]],
    bell: [1.6, [[0, 0.9], [0.5, 0.905], [1, 0.9], [1, 0.86], ...Array.from({ length: 40 }, (_, i) => { const x = 0.98 - 0.96 * i / 39; return [x, 0.88 - 0.78 * Math.exp(-(((x - 0.5) / 0.15) ** 2) / 2)]; }), [0.5, 0.92], [0.5, 0.97]]],
    wrench: [1, wrench],
    bulb: [0.8, [[0.5, -0.04], ...circ(0.5, 0.36, 0.3, -90, 50, 14), [0.62, 0.72], [0.38, 0.72], ...circ(0.5, 0.36, 0.3, 130, 270, 14), [0.44, 0.4], [0.44, 0.66], [0.44, 0.5], [0.5, 0.42], [0.56, 0.5], [0.56, 0.66], [0.62, 0.78], [0.38, 0.8], [0.62, 0.86], [0.4, 0.9], [0.52, 0.97], [0.6, 1]]],
    // the sun, Utah peaks, then a bike, drawn right to left
    ride: [2.6, [[0.06, 0.02], ...circ(0.08, 0.16, 0.05, -90, 270, 14), [0, 0.95], [0.07, 0.6], [0.11, 0.72], [0.2, 0.3], [0.26, 0.52], [0.3, 0.44], [0.38, 0.95],
      [0.6, 0.95], ...circ(0.6, 0.76, 0.075, 90, 450, 16), [0.66, 0.72], [0.68, 0.76], [0.65, 0.5], [0.61, 0.47], [0.68, 0.47], [0.65, 0.5], [0.8, 0.5], [0.84, 0.4], [0.8, 0.39], [0.84, 0.4], [0.88, 0.76], ...circ(0.88, 0.76, 0.075, 0, 360, 16), [0.68, 0.76], [0.92, 0.98], [1, 0.98]].map(([x, y]) => [1 - x, y])],
    mail: [1.3, dup([[0, 0.12], [1, 0.12], [1, 0.95], [0, 0.95], [0, 0.12], [0.5, 0.6], [1, 0.12]]).concat([[0.86, 0.04]])],
    end: [5, [[1, 0.08], [0.72, 0.5], [0.35, 0.62], [0.08, 0.5], [0.1, 0.22], [0.22, 0.42], [0.12, 0.85], [0.14, 0.88]]],
  };

  const box = (node) => { const r = node.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; };
  function fit(r, [asp, pts]) {
    let w = r.w, h = r.h;
    if (w / h > asp) w = h * asp; else h = w / asp;
    const ox = r.x + (r.w - w) / 2, oy = r.y + (r.h - h) / 2;
    return pts.map(([x, y]) => [ox + x * w, oy + y * h]);
  }
  function pulse(r) {
    const W = r.w, H = r.h, m = r.y + H / 2, A = H * 0.42, o = [[r.x, m]], G = (t, c, s) => Math.exp(-((t - c) ** 2) / (2 * s * s)), sx = W * 0.38;
    let up = true;
    for (let i = 0; i < 5; i++) { const x0 = sx * i / 5, x1 = sx * (i + 1) / 5, y = m + (up ? -1 : 1) * A * 0.5; o.push([r.x + x0 + 1, y], [r.x + x0 + 2, y], [r.x + x1 - 2, y], [r.x + x1 - 1, y]); up = !up; }
    o.push([r.x + sx, m]);
    for (let x = sx + 6; x <= W; x += 4) {
      const t = x / W; let y = 0;
      for (const c of [0.58, 0.86]) { const d = (t - c) * W / H; y += 0.12 * G(d, -0.9, 0.18) - 0.22 * G(d, -0.22, 0.07) + 1 * G(d, 0, 0.08) - 0.38 * G(d, 0.25, 0.07) + 0.22 * G(d, 1, 0.22); }
      o.push([r.x + x, m - y * A]);
    }
    return o;
  }

  let uid = 0, svg, maskPath, T = 1, Ls = [], pm = [], shown = 0, floor = 0, heroEnd = 0, run = 0, last = -1;
  const visible = (n) => n && n.offsetParent !== null && n.getBoundingClientRect().width > 0;
  function build() {
    svg?.remove();
    const W = document.documentElement.clientWidth, H = document.documentElement.scrollHeight;
    svg = el('svg', { class: 'ink-layer', width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true', focusable: 'false' });
    svg.style.width = W + 'px'; svg.style.height = H + 'px';
    const main = document.querySelector('main').getBoundingClientRect();
    const lane = Math.min(W - 8, (main.right + scrollX + W) / 2);
    const wm = box(document.querySelector('.wordmark'));
    const hero = document.querySelector('.hero'), hb = box(hero);
    const P = [[wm.x + 2, wm.y + wm.h + 4], [wm.x + wm.w * 0.5, wm.y + wm.h + 7], [wm.x + wm.w + 14, wm.y + wm.h + 1], [wm.x + wm.w + 4, wm.y + wm.h + 16]];
    let heroIdx = P.length - 1;
    const pulseSlot = document.querySelector('[data-ink="pulse"]');
    if (visible(pulseSlot)) { const pr = box(pulseSlot); P.push([hb.x + 16, hb.y + 12], [hb.x + 18, pr.y - 12], ...pulse(pr)); heroIdx = P.length - 1; }
    const fig = document.querySelector('[data-ink="portrait"]');
    if (visible(fig)) {
      const fr = box(fig), sc = Math.min(fr.w, fr.h) / 800, ox = fr.x + (fr.w - 800 * sc) / 2, oy = fr.y + (fr.h - 800 * sc) / 2 - 30 * sc;
      if (fr.y > P[P.length - 1][1] + 40) { const e = P[P.length - 1]; P.push([lane, e[1] + 20], [lane, fr.y - 14]); } else P.push([ox + 150 * sc, oy + 330 * sc]);
      P.push([ox + 170 * sc, oy + 230 * sc], ...[...LINE].reverse().map(([x, y]) => [ox + x * sc, oy + y * sc]));
      heroIdx = P.length - 1;
      fig.classList.add('ink-drawn');
    }
    // Each doodle: leave the last one, travel down the margin, come in above the next.
    for (const slot of document.querySelectorAll('[data-ink]')) {
      const k = slot.dataset.ink;
      if (!DOODLES[k] || !visible(slot)) continue;
      const pts = fit(box(slot), DOODLES[k]), prev = P[P.length - 1], q = pts[0];
      if (q[1] - prev[1] > 60) P.push([prev[0], prev[1] + 16], [lane, prev[1] + 30], [lane, q[1] - 30], [q[0], q[1] - 14]);
      P.push(...pts);
    }
    const end = P[P.length - 1]; P.push([end[0] + 6, end[1] + 2]);
    const S = spline(P), heroS = spline(P.slice(0, heroIdx + 1)).length - 1;
    Ls = [0];
    for (let i = 1; i < S.length; i++) Ls.push(Ls[i - 1] + Math.hypot(S[i][0] - S[i - 1][0], S[i][1] - S[i - 1][1]));
    T = Ls[Ls.length - 1]; heroEnd = Ls[Math.min(heroS, S.length - 1)];
    pm = []; let mx = -Infinity; for (const p of S) { mx = Math.max(mx, p[1]); pm.push(mx); }
    const w = Math.max(2.2, Math.min(3.2, W / 420)), d = pen(S, w), id = 'ink-' + (++uid);
    const m = el('mask', { id, maskUnits: 'userSpaceOnUse', x: -40, y: -40, width: W + 80, height: H + 80 });
    maskPath = el('path', { d: cl(S), pathLength: 1, class: 'ink-reveal', 'stroke-width': w * 1.7 });
    m.append(maskPath);
    // Ink colour on the page, charcoal inside the citron hero.
    const ca = el('clipPath', { id: id + 'a' }); ca.append(el('path', { d: `M-50 -50H${W + 50}V${H + 50}H-50Z M${hb.x} ${hb.y}v${hb.h}h${hb.w}v${-hb.h}Z`, 'clip-rule': 'evenodd' }));
    const cb = el('clipPath', { id: id + 'b' }); cb.append(el('rect', { x: hb.x, y: hb.y, width: hb.w, height: hb.h }));
    svg.append(m, ca, cb, el('path', { d, class: 'ink-on-page', mask: `url(#${id})`, 'clip-path': `url(#${id}a)` }), el('path', { d, class: 'ink-on-citron', mask: `url(#${id})`, 'clip-path': `url(#${id}b)` }));
    page.append(svg);
    last = -1; draw();
  }
  function target() {
    const doc = document.documentElement;
    if (RM.matches || scrollY + innerHeight >= doc.scrollHeight - 8) return T;
    const y = scrollY + innerHeight * 0.72;
    let lo = 0, hi = pm.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (pm[mid] <= y) lo = mid; else hi = mid - 1; }
    return Math.max(floor, Ls[lo] || 0);
  }
  function draw() { if (maskPath && last !== shown) { maskPath.style.strokeDashoffset = 1 - shown / T; last = shown; } }
  function tick() {
    const t = target();
    if (t > shown) shown = Math.min(t, shown + Math.max(9, (t - shown) * 0.05));
    draw();
    requestAnimationFrame(tick);
  }

  // The hero's blanks, struck out with the same pen.
  const h1 = document.querySelector('[data-ink-blanks]');
  async function blanks(my) {
    const words = h1 ? h1.querySelectorAll('.ink-word') : [];
    if (words.length < 2) return;
    const ok = () => my === run;
    const [w1, w2] = words;
    h1.setAttribute('aria-label', 'Less friction. More human.');
    w1.textContent = 'tickets.'; w2.textContent = 'craft.'; w2.style.opacity = 0;
    const swap = async (s, t) => {
      await s.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-.2em)' }], { duration: 160, easing: 'ease-in' }).finished;
      s.textContent = t;
      await s.animate([{ opacity: 0, transform: 'translateY(.25em)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }).finished;
    };
    const strike = async (s) => {
      const h = s.offsetHeight, w = s.offsetWidth, sv = el('svg', { class: 'ink-strike', viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
      s.append(sv);
      const y0 = h * (0.56 + Math.random() * 0.05), y1 = h * (0.5 + Math.random() * 0.05), pts = spline([[-2, y0 + 3], [w * 0.3, y0], [w * 0.7, y1 + 2], [w + 4, y1 - 4]]);
      const id = 'ink-s' + Math.random().toString(36).slice(2), m = el('mask', { id, maskUnits: 'userSpaceOnUse', x: -20, y: -20, width: w + 40, height: h + 40 });
      const mp = el('path', { d: cl(pts), pathLength: 1, class: 'ink-reveal', 'stroke-width': h * 0.2 });
      m.append(mp);
      sv.append(m, el('path', { d: pen(pts, Math.max(3, h * 0.075)), mask: `url(#${id})` }));
      await mp.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 260, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'forwards' }).finished;
    };
    for (const nx of ['handoffs.', 'waiting.', 'friction.']) { await sleep(240); if (!ok()) return; await strike(w1); await sleep(80); if (!ok()) return; await swap(w1, nx); }
    w2.style.opacity = 1; w2.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240 });
    for (const nx of ['play.', 'human.']) { await sleep(420); if (!ok()) return; await swap(w2, nx); }
  }

  async function start() {
    const my = ++run;
    build();
    shown = 0; floor = 0;
    if (RM.matches) { shown = T; draw(); return; }
    blanks(my);
    await sleep(900);
    if (my === run) floor = heroEnd;
  }

  let width = innerWidth, pending;
  const rebuild = () => { clearTimeout(pending); pending = setTimeout(() => { const k = shown / T, f = floor / T; build(); shown = k * T; floor = f * T; }, 150); };
  addEventListener('resize', () => { if (Math.abs(innerWidth - width) > 30) { width = innerWidth; rebuild(); } });
  new ResizeObserver(rebuild).observe(document.querySelector('main'));
  RM.addEventListener?.('change', () => { if (RM.matches) { shown = T; draw(); } });
  document.fonts.ready.then(() => { start(); requestAnimationFrame(tick); });
})();

// One ink line for the homepage.
//
// A fountain pen starts under the wordmark. The headline is typed except "human". The pen
// strikes through "friction" and writes "human" in script, whose last stroke carries on and
// draws the line portrait, then follows the reader down
// the page and turns into a doodle at each [data-ink] slot. The pen keeps up with the
// bottom of the screen and always finishes a doodle once it starts one. The stroke only ever
// moves forward. With reduced motion the whole line is drawn at once. Without
// JavaScript the hero shows the static portrait.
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
      const seg = Math.max(1, Math.min(240, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 3)));
      for (let j = 1; j <= seg; j++) {
        const t = j / seg, t2 = t * t, t3 = t2 * t;
        o.push([0, 1].map((k) => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
      }
    }
    return o;
  }
  const rnd = (x) => { const v = Math.sin(x * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
  const feather = (l, k) => 0.07 * Math.sin(l * 0.21 + k * 2) + 0.05 * Math.sin(l * 0.53 + k * 5) + (rnd(Math.round(l / 3) * 7 + k) > 0.95 ? 0.32 : 0);
  // An ink pool: an uneven blob of radius 1, scaled where the pen rests.
  const BLOB = Array.from({ length: 48 }, (_, i) => { const a = i / 48 * 2 * Math.PI, r = 1 + 0.1 * Math.sin(3 * a + 1) + 0.07 * Math.sin(5 * a + 2) + 0.05 * Math.sin(8 * a); return [Math.cos(a) * r, Math.sin(a) * r * 0.9]; });
  const blobD = 'M' + BLOB.map((p) => p[0].toFixed(3) + ' ' + p[1].toFixed(3)).join('L') + 'Z';
  // Fountain pen edges: width follows the stroke angle against a fixed nib, ends taper.
  function edges(pts, w, nib = -0.75) {
    const n = pts.length, L = [0];
    for (let i = 1; i < n; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const T = L[n - 1] || 1, lf = [], rt = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 2)], b = pts[Math.min(n - 1, i + 2)], ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const nibw = 0.36 + 0.64 * Math.abs(Math.sin(ang - nib)), ends = Math.min(1, 0.35 + L[i] / (w * 5), 0.45 + (T - L[i]) / (w * 7));
      const hw = w * nibw * ends / 2, nx = -Math.sin(ang), ny = Math.cos(ang);
      // Feathering: each edge wanders a little on its own, with the odd fibre of ink bleeding out.
      const fa = hw * (1 + feather(L[i], 1)), fb = hw * (1 + feather(L[i], 2));
      lf.push([pts[i][0] + nx * fa, pts[i][1] + ny * fa]); rt.push([pts[i][0] - nx * fb, pts[i][1] - ny * fb]);
    }
    return { lf, rt };
  }
  // The filled outline of samples i0..i1 of one stroke.
  const f1 = (p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1);
  const outline = (E, i0, i1) => 'M' + E.lf.slice(i0, i1 + 1).map(f1).join('L') + 'L' + E.rt.slice(i0, i1 + 1).reverse().map(f1).join('L') + 'Z';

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

  // Script lettering: single-stroke glyphs from EMS Allure by Sheldon B. Michaels,
  // a derivative of Allura by Rob Leuschke (TypeSETit). SIL Open Font License 1.1.
  // Font units: 1000 per em, baseline at 0, y up. [advance, path].
  const GLYPHS = {" ":[378,""],"L":[617,"M230 126L239 126L425 202L589 337L687 510L702 624M709 624L671 702L605 721L498 680L410 567L346 369L249 88L214 -6L176 -69L145 -107L126 -120M123 82L6 50L19 82L135 41L302 -76L435 -151L583 -211L750 -202L819 -151L838 -120L841 -57"],"M":[1351,"M224 536L302 570L343 605L378 646L406 693L428 699L365 529L287 315L205 148L129 19L63 -41L0 -60L-38 -16L-19 47L94 186L249 356L447 542L570 614L649 633L721 605L756 513L740 315L721 189L687 76L712 82L784 198L961 463L1036 570L1106 621L1156 614L1175 589L1188 539L1150 428L1112 350L1068 255L1046 180L1046 101L1084 22L1181 38L1285 129L1320 183"],"a":[526,"M495 183L457 132L406 79L331 32L271 19L243 63L255 142L296 274L277 243L176 145L69 57L-19 19L-63 66L-57 154L35 261L148 331L230 356L312 356L324 343"],"c":[346,"M243 306L239 350L198 365L101 328L-16 208L-47 170L-72 110L-66 66L-47 25L57 16L186 57L268 123L315 183"],"e":[346,"M66 170L148 211L217 249L252 306L239 350L180 356L63 287L16 252L-35 192L-66 139L-72 88L-50 44L32 9L170 44L214 82L277 135L315 183"],"f":[334,"M-110 -365L-60 -321L9 -94L104 154L198 369L277 517L328 617L419 696L466 718L523 696L507 598L406 444L290 321L220 261L173 220L117 192L25 183L28 208L208 205L306 217"],"h":[561,"M-32 183L113 315L343 482L447 605L469 702L394 718L324 662L255 586L180 457L101 309L13 32L110 148L192 252L287 315L328 334L350 312L340 261L290 183L261 76L284 19L350 19L413 63L482 129L529 183"],"i":[249,"M-32 183L38 236L60 328L-38 85L-19 22L54 6L132 69L183 129L217 183M123 476L94 438"],"m":[687,"M-32 183L47 255L76 321L-35 28L38 104L167 252L233 309L280 337L302 340L309 312L296 274L208 107L318 195L403 261L491 293L447 230L400 94L413 38L472 19L561 69L655 183"],"n":[580,"M148 328L41 25L183 186L271 280L334 318L381 337L394 312L331 195L290 101L293 47L328 16L387 25L450 69L513 132L548 183"],"o":[391,"M195 337L142 365L66 315L-6 233L-41 161L-57 76L13 9L101 41L183 110L230 208L239 246L239 284L220 284M167 158L183 101L214 72L255 76L296 110L359 183"],"r":[369,"M-32 183L35 287L154 463L47 391L47 365L60 356L258 353L145 214L82 101L98 22L186 28L296 132L337 183"],"s":[302,"M-32 183L9 217L35 261L66 328L117 394L249 447L293 454L343 444L350 413L343 381L328 365M54 274L72 233L161 183L198 135L195 88L151 35L79 -6L32 -28L-25 -32L-35 -19L-35 16L-16 35"],"t":[290,"M-32 183L19 224L54 261L110 337L183 457L217 510L183 517L9 151L-6 66L19 22L98 28L192 110L258 183M54 346L258 356"],"u":[495,"M47 309L-19 217L-54 123L-57 57L-9 28L79 54L145 139L227 239L293 353L324 343L214 164L205 98L202 54L255 22L321 41L413 120L463 183"]};
  function write(text, x0, base, em) {
    const k = em / 1000, strokes = [];
    let pen = 0;
    for (const ch of text) {
      const [adv, d] = GLYPHS[ch] || [300, ''];
      for (const part of d.split('M').filter(Boolean)) {
        strokes.push(part.split('L').map((p) => { const [x, y] = p.trim().split(/\s+/).map(Number); return [x0 + (pen + x) * k, base - y * k]; }));
      }
      pen += adv;
    }
    return { strokes, width: pen * k };
  }

  const box = (node) => { const r = node.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; };
  function fit(r, [asp, pts]) {
    let w = r.w, h = r.h;
    if (w / h > asp) w = h * asp; else h = w / asp;
    const ox = r.x + (r.w - w) / 2, oy = r.y + (r.h - h) / 2;
    return pts.map(([x, y]) => [ox + x * w, oy + y * h]);
  }
  let uid = 0, chunks = [], tips = [], added = 0, spans = [], tipS = [], inkW = 3, pools = [], pool = null, waitSince = 0, svg, T = 1, Ls = [], pm = [], shown = 0, floor = 0, heroEnd = 0, run = 0, last = -1;
  const visible = (n) => n && n.offsetParent !== null && n.getBoundingClientRect().width > 0;
  function build() {
    svg?.remove();
    const W = document.documentElement.clientWidth, H = document.documentElement.scrollHeight;
    svg = el('svg', { class: 'ink-layer', width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true', focusable: 'false' });
    svg.style.width = W + 'px'; svg.style.height = H + 'px';
    const main = document.querySelector('main').getBoundingClientRect();
    const lane = Math.min(W - 22, (main.right + scrollX + W) / 2);
    const wm = box(document.querySelector('.wordmark'));
    const hero = document.querySelector('.hero'), hb = box(hero);
    // The line is a list of runs. A new run is a pen lift (inside letters, between lines).
    const runs = [];
    let P = [[wm.x + 2, wm.y + wm.h + 4], [wm.x + wm.w * 0.5, wm.y + wm.h + 7], [wm.x + wm.w + 14, wm.y + wm.h + 1], [wm.x + wm.w + 4, wm.y + wm.h + 16]];
    runs.push(P);
    const lift = (pts) => { P = [...pts]; runs.push(P); };
    const join = (pts) => { P.push(...pts); };
    const fw = document.querySelector('[data-ink="friction"]'), hw = document.querySelector('[data-ink="human"]');
    if (visible(fw) && visible(hw)) {
      // "Less friction" and "More" stay typed. The pen strikes out friction, writes
      // human in script, and the last stroke of human carries on as the line.
      const h1 = fw.closest('h1'), fs = parseFloat(getComputedStyle(h1).fontSize), xh = fs * 0.53;
      const base = (w) => { let p = w.querySelector('.ink-base'); if (!p) { p = document.createElement('i'); p.className = 'ink-base'; p.style.cssText = 'display:inline-block;width:0;height:0'; w.append(p); } return box(p).y; };
      // friction stays typed. Two quick pen strikes through it, there and back.
      const fr = box(fw), b1 = base(fw), m1 = b1 - xh * 0.5;
      lift([[fr.x - fs * 0.1, m1 + xh * 0.08], [fr.x + fr.w * 0.35, m1 - xh * 0.02], [fr.x + fr.w * 0.7, m1 - xh * 0.1], [fr.x + fr.w + fs * 0.08, m1 - xh * 0.2], [fr.x + fr.w * 0.6, m1 + xh * 0.06], [fr.x + fr.w * 0.1, m1 + xh * 0.16]]);
      // human, in script. Then the pen presses a full stop and sweeps away from it.
      const hr = box(hw), b2 = base(hw), adv = [...'human'].reduce((n, c) => n + GLYPHS[c][0], 0);
      const em = Math.min(fs * 1.3, hr.w * 880 / adv), hs = write('human', hr.x, b2, em).strokes;
      hs.forEach((s) => { const e = P[P.length - 1]; if (Math.hypot(s[0][0] - e[0], s[0][1] - e[1]) < em * 0.3) join(s); else lift(s); });
      const r = Math.max(2.2, fs * 0.035), cx = Math.max(...hs.flat().map((p) => p[0])) + fs * 0.16, cy = b2 - r * 1.2;
      lift(Array.from({ length: 41 }, (_, i) => { const a = (i - 40) / 12 * 2 * Math.PI - Math.PI / 2, k = r * (0.1 + 0.9 * i / 40); return [cx + Math.cos(a) * k, cy + Math.sin(a) * k]; }));
      join([[cx + fs * 0.7, cy - xh * 0.3]]);
    }
    const fig = document.querySelector('[data-ink="portrait"]');
    if (visible(fig)) {
      const fr = box(fig), sc = Math.min(fr.w, fr.h) / 800, ox = fr.x + (fr.w - 800 * sc) / 2, oy = fr.y + (fr.h - 800 * sc) / 2 - 30 * sc;
      const e = P[P.length - 1];
      if (fr.y > e[1] + 40) { const gx = e[0] < hb.x + hb.w / 2 ? hb.x + 10 : lane; join([...(gx === lane ? [] : [[e[0] - 10, e[1] + 20]]), [gx, e[1] + 30], [gx, fr.y - 60]]); if (gx === lane) join([[gx - 30, fr.y - 26], [ox + 260 * sc, fr.y - 14], [ox + 150 * sc, fr.y + 10]]); } else join([[ox + 150 * sc, oy + 330 * sc]]);
      join([[ox + 170 * sc, oy + 230 * sc], ...[...LINE].reverse().map(([x, y]) => [ox + x * sc, oy + y * sc])]);
      fig.classList.add('ink-drawn');
    }
    const heroRuns = runs.length, heroPts = P.length;
    spans = [];
    // Each doodle: leave the last one, travel down the margin, come in above the next.
    for (const slot of document.querySelectorAll('[data-ink]')) {
      const k = slot.dataset.ink;
      if (!DOODLES[k] || !visible(slot)) continue;
      const pts = fit(box(slot), DOODLES[k]), prev = P[P.length - 1], q = pts[0];
      if (q[1] - prev[1] > 60) join([[prev[0], prev[1] + 16], [lane, prev[1] + 30], [lane, q[1] - 30], [q[0], q[1] - 14]]);
      join(pts);
      const ys = pts.map((p) => p[1]); spans.push([Math.min(...ys) - 40, Math.max(...ys)]);
    }
    const end = P[P.length - 1]; join([[end[0] + 6, end[1] + 2]]);
    // Sample every run and measure along the pen, lifts included (the pen travels in the air).
    // Keep the pen on the page: corners in the margin lane can overshoot the edge.
    const SR = runs.map((r) => spline(r).map(([x, y]) => [Math.min(W - 12, Math.max(4, x)), y]));
    const heroS = SR.slice(0, heroRuns - 1).reduce((n, s) => n + s.length, 0) + spline(runs[heroRuns - 1].slice(0, heroPts)).length - 1;
    const S = SR.flat(), Sx = S;
    Ls = [0];
    for (let i = 1; i < S.length; i++) Ls.push(Ls[i - 1] + (Math.hypot(S[i][0] - S[i - 1][0], S[i][1] - S[i - 1][1])));
    T = Ls[Ls.length - 1]; heroEnd = Ls[Math.min(heroS, S.length - 1)];
    pm = []; let mx = -Infinity; for (const p of S) { mx = Math.max(mx, p[1]); pm.push(mx); }
    // The ink is cut into short pieces that are added as the pen passes them, plus one piece
    // at the nib that is redrawn each frame. No masks or dashes, so every browser agrees.
    const w = Math.max(2.2, Math.min(3.4, W / 400)), id = 'ink-' + (++uid);
    chunks = []; let g0 = 0;
    SR.forEach((s, k) => {
      const E = edges(s, w);
      for (let i = 0; i < s.length - 1; i += 20) { const j = Math.min(s.length - 1, i + 20); chunks.push({ E, i, j, a: g0 + i, b: g0 + j }); }
      g0 += s.length;
    });
    // Ink colour on the page, charcoal inside the citron hero.
    const ca = el('clipPath', { id: id + 'a' }); ca.append(el('path', { d: `M-50 -50H${W + 50}V${H + 50}H-50Z M${hb.x} ${hb.y}v${hb.h}h${hb.w}v${-hb.h}Z`, 'clip-rule': 'evenodd' }));
    const cb = el('clipPath', { id: id + 'b' }); cb.append(el('rect', { x: hb.x, y: hb.y, width: hb.w, height: hb.h }));
    pools = [el('g', { class: 'ink-on-page', 'clip-path': `url(#${id}a)` }), el('g', { class: 'ink-on-citron', 'clip-path': `url(#${id}b)` })];
    tips = pools.map((g) => { const t = el('path'); g.append(t); return t; });
    svg.append(ca, cb, ...pools);
    tipS = Sx; inkW = w; pool = null; added = 0;
    page.append(svg);
    last = -1; draw();
  }
  function target() {
    const doc = document.documentElement;
    if (RM.matches || scrollY + innerHeight >= doc.scrollHeight - 8) return T;
    // Draw to just above the bottom of the screen, and never stop partway through a doodle.
    let y = scrollY + innerHeight - 40;
    for (const [a, b] of spans) if (y > a && y < b) y = b + 1;
    let lo = 0, hi = pm.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (pm[mid] <= y) lo = mid; else hi = mid - 1; }
    return Math.max(floor, Ls[lo] || 0);
  }
  const at = (L) => { let lo = 0, hi = Ls.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (Ls[mid] <= L) lo = mid; else hi = mid - 1; } return lo; };
  function draw() {
    if (!chunks.length || last === shown) return;
    last = shown;
    const n = at(shown);
    while (added < chunks.length && chunks[added].b <= n) { const c = chunks[added++], d = outline(c.E, c.i, c.j); pools.forEach((g) => g.insertBefore(el('path', { d }), g.firstChild)); }
    const c = chunks[added], tip = c && n > c.a ? outline(c.E, c.i, c.i + n - c.a) : '';
    tips.forEach((t) => t.setAttribute('d', tip));
  }
  // While the pen rests, ink pools under the nib. The pool stays when the pen moves on.
  function rest(now) {
    if (shown <= 0 || shown >= T || RM.matches) { pool = null; waitSince = 0; return; }
    if (!waitSince) { waitSince = now; return; }
    const age = now - waitSince - 600;
    if (age < 0) return;
    if (!pool) {
      const [x, y] = tipS[at(shown)];
      pool = { x, y, e: el('path', { d: blobD }) };
      pools[0].append(pool.e);
      const c = pool.e.cloneNode(); pools[1].append(c); pool.c = c;
    }
    const r = inkW * Math.min(1.9, 0.7 + age / 2500);
    for (const e of [pool.e, pool.c]) e.setAttribute('transform', `translate(${pool.x.toFixed(1)} ${pool.y.toFixed(1)}) scale(${r.toFixed(2)})`);
  }
  // Add #ink-debug to the URL to see what the pen thinks is going on.
  const dbg = location.hash === '#ink-debug' ? Object.assign(document.createElement('pre'), { style: 'position:fixed;left:8px;right:8px;bottom:8px;z-index:99;margin:0;padding:8px;font:12px/1.4 monospace;white-space:pre-wrap;background:var(--paper);color:var(--ink);border:1px solid var(--ink)' }) : null;
  if (dbg) document.body.append(dbg);
  function tick(now) {
    const t = target();
    if (t > shown) { shown = Math.min(t, shown + (shown < heroEnd ? 16 : Math.max(13, (t - shown) * 0.05))); pool = null; waitSince = 0; } else rest(now);
    draw();
    if (dbg) dbg.textContent = `reduced motion: ${RM.matches}  drawn: ${Math.round(shown)} / ${Math.round(T)}  target: ${Math.round(t)}  viewport: ${innerWidth}x${innerHeight}  builds: ${uid}`;
    requestAnimationFrame(tick);
  }

  async function start() {
    const my = ++run;
    build();
    shown = 0; floor = 0;
    if (RM.matches) { shown = T; draw(); return; }
    await sleep(300);
    if (my === run) floor = heroEnd;
  }

  let width = innerWidth, pending;
  const rebuild = () => { clearTimeout(pending); pending = setTimeout(() => { const k = shown / T, f = floor / T; build(); shown = k * T; floor = f * T; }, 150); };
  addEventListener('resize', () => { if (Math.abs(innerWidth - width) > 30) { width = innerWidth; rebuild(); } });
  new ResizeObserver(rebuild).observe(document.querySelector('main'));
  RM.addEventListener?.('change', () => { if (RM.matches) { shown = T; draw(); } });
  document.fonts.ready.then(() => { start(); requestAnimationFrame(tick); });
})();

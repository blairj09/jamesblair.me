/*
 * Painted sky for the lesson deck: layered ridges with atmospheric haze, lit cumulus
 * clouds, a thermal full of rising motes, and real 3D sailplanes that bank and circle
 * up through it. Everything is drawn on one canvas per slide.
 *
 *   const sky = LiftSky.mount(canvas, { scene: 'lift' | 'sink' | 'dusk' });
 *   sky.start(); sky.stop();
 */
(() => {
  'use strict';
  const W = 1920, H = 1080;
  const TAU = Math.PI * 2;

  // Small seeded random so every load paints the same landscape.
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const mix = (a, b, t) => a + (b - a) * t;
  const mixRGB = (a, b, t) => a.map((v, i) => Math.round(mix(v, b[i], t)));
  const rgb = (c, alpha = 1) => `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

  const PALETTES = {
    lift: {
      sky: ['#16314f', '#2f5d86', '#7aa3c2', '#e9c79a', '#f6dcae'],
      sun: { x: 1560, y: 860, color: '#fff1cf', glow: '#ffcf8a' },
      cloudLit: '#fffaf0', cloudShade: '#8d9db0', cloudRim: '#ffe3b5',
      ridges: ['#7d8fa3', '#5d6f82', '#3f5062', '#26323e', '#141b22'],
      haze: '#e9cfa5', mote: '#fff2d2',
      glider: { lit: [246, 243, 236], shade: [104, 118, 136], dark: [38, 46, 56] }
    },
    sink: {
      sky: ['#0f1a26', '#1d3045', '#3c5670', '#6d7f8f', '#8e9299'],
      sun: { x: 300, y: 980, color: '#d9c2a0', glow: '#8d7a66' },
      cloudLit: '#c6ccd3', cloudShade: '#3d4a58', cloudRim: '#d8cbb8',
      ridges: ['#4b5866', '#38444f', '#28323c', '#1a2229', '#0e1318'],
      haze: '#6d7780', mote: '#b9c7d6',
      glider: { lit: [214, 219, 226], shade: [72, 84, 98], dark: [24, 30, 37] }
    }
  };

  /* ---------- Static layers ---------- */
  function paintSky(ctx, p) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    p.sky.forEach((c, i) => g.addColorStop(i / (p.sky.length - 1), c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const s = p.sun;
    let glow = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 900);
    glow.addColorStop(0, rgb(hex(s.glow), .55));
    glow.addColorStop(.35, rgb(hex(s.glow), .18));
    glow.addColorStop(1, rgb(hex(s.glow), 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    glow = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 120);
    glow.addColorStop(0, rgb(hex(s.color), 1));
    glow.addColorStop(.25, rgb(hex(s.color), .8));
    glow.addColorStop(1, rgb(hex(s.color), 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }

  // Midpoint displacement ridgeline.
  function ridgeLine(rand, base, rough, n = 9) {
    let pts = [base + (rand() - .5) * rough, base + (rand() - .5) * rough];
    let amp = rough;
    for (let k = 0; k < n; k++) {
      const next = [];
      for (let i = 0; i < pts.length - 1; i++) next.push(pts[i], (pts[i] + pts[i + 1]) / 2 + (rand() - .5) * amp);
      next.push(pts[pts.length - 1]);
      pts = next;
      amp *= .58;
    }
    return pts;
  }
  function paintRidge(ctx, pts, color, hazeColor, haze) {
    ctx.beginPath();
    ctx.moveTo(0, H);
    pts.forEach((y, i) => ctx.lineTo((i / (pts.length - 1)) * W, y));
    ctx.lineTo(W, H);
    ctx.closePath();
    const top = Math.min(...pts);
    const g = ctx.createLinearGradient(0, top, 0, H);
    g.addColorStop(0, rgb(mixRGB(hex(color), hex(hazeColor), haze), 1));
    g.addColorStop(1, rgb(mixRGB(hex(color), hex(hazeColor), haze * .3), 1));
    ctx.fillStyle = g;
    ctx.fill();
  }

  /* ---------- Clouds ---------- */
  function cloudSprite(p, seed, w, h) {
    const rand = rng(seed);
    const pad = 90;
    const c = document.createElement('canvas');
    c.width = w + pad * 2; c.height = h + pad * 2;
    const ctx = c.getContext('2d');
    const base = pad + h * .94;
    const lit = hex(p.cloudLit), shade = hex(p.cloudShade), rim = hex(p.cloudRim);
    // Profile of a cumulus: towers rising from a flat base.
    const towers = Array.from({ length: 4 + Math.floor(rand() * 3) }, () => ({ u: .15 + rand() * .7, hgt: .45 + rand() * .55, wid: .12 + rand() * .16 }));
    const top = (u) => Math.max(.08 * Math.sin(Math.PI * u), ...towers.map((t) => t.hgt * Math.exp(-((u - t.u) ** 2) / (2 * t.wid ** 2))));
    const puffs = [];
    // Fill the profile with puffs whose tops stay inside it, so the outline stays bumpy.
    for (let i = 0; i < 520; i++) {
      const u = .03 + rand() * .94;
      const hu = top(u) * h;
      if (hu < 8) continue;
      const r = Math.min(hu * .55, mix(.05, .15, rand() ** 1.5) * h);
      const y = base - r * .5 - rand() ** .7 * Math.max(0, hu - r * 1.5);
      puffs.push({ x: pad + u * w, y, r, hi: (base - y + r) / h });
    }
    puffs.sort((p1, p2) => p2.y - p1.y || p2.r - p1.r);
    ctx.filter = 'blur(2px)';
    for (const q of puffs) {
      // Each puff is lit from the upper right and falls into shade underneath.
      const bright = Math.min(1, .25 + q.hi * .95);
      const body = mixRGB(shade, lit, bright);
      const g = ctx.createRadialGradient(q.x + q.r * .25, q.y - q.r * .3, 0, q.x, q.y, q.r);
      g.addColorStop(0, rgb(mixRGB(body, mixRGB(lit, rim, .3), .2)));
      g.addColorStop(.7, rgb(body, .96));
      g.addColorStop(1, rgb(body, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, TAU); ctx.fill();
    }
    ctx.filter = 'blur(.8px)';
    // Detail pass: crisp cauliflower bumps along the sunlit tops, each with a soft shadow below it.
    ctx.globalCompositeOperation = 'source-atop';
    for (const q of puffs) {
      if (q.hi < .3 || rand() > .5) continue;
      const sh = ctx.createRadialGradient(q.x - q.r * .1, q.y + q.r * .55, 0, q.x - q.r * .1, q.y + q.r * .55, q.r * 1.1);
      sh.addColorStop(0, rgb(shade, .22));
      sh.addColorStop(1, rgb(shade, 0));
      ctx.fillStyle = sh;
      ctx.fillRect(q.x - q.r * 2, q.y - q.r, q.r * 4, q.r * 3);
    }
    ctx.globalCompositeOperation = 'source-over';
    for (const q of puffs) {
      if (q.hi < .3 || rand() > .45) continue;
      const g = ctx.createRadialGradient(q.x + q.r * .3, q.y - q.r * .35, 0, q.x, q.y, q.r * .85);
      g.addColorStop(0, rgb(mixRGB(lit, rim, .25), .9));
      g.addColorStop(.75, rgb(lit, .35));
      g.addColorStop(1, rgb(lit, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.r * .85, 0, TAU); ctx.fill();
    }
    ctx.filter = 'none';
    // Flat, darker base.
    ctx.globalCompositeOperation = 'source-atop';
    const under = ctx.createLinearGradient(0, base - h * .35, 0, base);
    under.addColorStop(0, rgb(shade, 0));
    under.addColorStop(1, rgb(shade, .65));
    ctx.fillStyle = under;
    ctx.fillRect(0, 0, c.width, c.height);
    const side = ctx.createLinearGradient(pad + w, 0, pad, 0);
    side.addColorStop(0, rgb(rim, .35));
    side.addColorStop(.5, rgb(rim, 0));
    side.addColorStop(1, rgb(shade, .25));
    ctx.fillStyle = side;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.globalCompositeOperation = 'destination-out';
    const cut = ctx.createLinearGradient(0, base - 6, 0, base + 16);
    cut.addColorStop(0, 'rgba(0,0,0,0)');
    cut.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = cut;
    ctx.fillRect(0, base - 6, c.width, c.height);
    ctx.globalCompositeOperation = 'source-over';
    return { canvas: c, pad, base: base - pad };
  }

  /* ---------- Sailplane ---------- */
  // Model space: x forward, y right, z up (metres). A slender 18 m sailplane.
  const MODEL = (() => {
    const parts = [];
    const quad = (pts, kind) => parts.push({ pts, kind });
    for (const s of [1, -1]) {
      // Wing in two panels with dihedral and taper.
      quad([[.55, .3 * s, .1], [-.45, .3 * s, .1], [-.35, 5.5 * s, .35], [.4, 5.5 * s, .35]], 'wing');
      quad([[.4, 5.5 * s, .35], [-.35, 5.5 * s, .35], [-.15, 9 * s, .8], [.15, 9 * s, .8]], 'wing');
      quad([[.15, 9 * s, .8], [-.15, 9 * s, .8], [-.05, 9.1 * s, 1.05], [.08, 9.1 * s, 1.05]], 'wing');
      // T-tail stabiliser.
      quad([[-5.6, .05 * s, 1.35], [-6.25, .05 * s, 1.35], [-6.2, 1.5 * s, 1.38], [-5.85, 1.5 * s, 1.38]], 'tail');
    }
    // Fin.
    quad([[-5.2, 0, .25], [-6.3, 0, .2], [-6.3, 0, 1.4], [-5.65, 0, 1.4]], 'fin');
    // Fuselage stations: [x, half width, half height, z centre].
    const st = [[2.2, .02, .02, -.05], [1.8, .26, .28, -.05], [1.0, .32, .38, 0], [0, .3, .36, 0], [-1.2, .2, .24, .05], [-3, .11, .13, .12], [-5.2, .07, .09, .22], [-6.2, .05, .06, .25]];
    const fuse = [];
    for (const [x, w, h, zc] of st) for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU;
      fuse.push([x, Math.cos(a) * w, zc + Math.sin(a) * h]);
    }
    // Canopy (drawn darker).
    const canopy = [];
    for (let k = 0; k <= 8; k++) {
      const u = k / 8;
      canopy.push([mix(1.9, .2, u), 0, .18 + Math.sin(Math.PI * u) * .28]);
    }
    for (let k = 0; k <= 8; k++) {
      const u = k / 8;
      canopy.push([mix(.2, 1.9, u), .22 * Math.sin(Math.PI * u), .2]);
      canopy.push([mix(.2, 1.9, u), -.22 * Math.sin(Math.PI * u), .2]);
    }
    return { parts, fuse, canopy };
  })();

  function hull(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const pt of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], pt) <= 0) lower.pop(); lower.push(pt); }
    for (let i = p.length - 1; i >= 0; i--) { const pt = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pt) <= 0) upper.pop(); upper.push(pt); }
    upper.pop(); lower.pop();
    return lower.concat(upper);
  }

  const v = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  };

  // World: X right, Y away from the camera, Z up. Camera at the origin.
  function drawGlider(ctx, cam, pos, fwd, bank, pitch, colors, light, alpha = 1) {
    let F = v.norm(fwd);
    const up0 = [0, 0, 1];
    let R = v.norm(v.cross(F, up0));
    let U = v.cross(R, F);
    // Pitch (nose up) around R, then bank around F.
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    [F, U] = [v.add(v.mul(F, cp), v.mul(U, sp)), v.sub(v.mul(U, cp), v.mul(F, sp))];
    const cb = Math.cos(bank), sb = Math.sin(bank);
    [R, U] = [v.add(v.mul(R, cb), v.mul(U, -sb)), v.add(v.mul(U, cb), v.mul(R, sb))];
    const world = (m) => v.add(pos, v.add(v.mul(F, m[0]), v.add(v.mul(R, m[1]), v.mul(U, m[2]))));
    const project = (w) => [cam.cx + cam.f * w[0] / w[1], cam.cy - cam.f * (w[2] - cam.z) / w[1], w[1]];
    const faces = MODEL.parts.map((part) => {
      const w = part.pts.map(world);
      const n = v.norm(v.cross(v.sub(w[1], w[0]), v.sub(w[2], w[0])));
      return { kind: part.kind, w, n, depth: w.reduce((s, q) => s + q[1], 0) / w.length };
    });
    const fusePts = MODEL.fuse.map(world);
    faces.push({ kind: 'fuse', w: fusePts, n: U, depth: pos[1] + .01 });
    faces.push({ kind: 'canopy', w: MODEL.canopy.map(world), n: U, depth: pos[1] - .02 });
    faces.sort((a, b) => b.depth - a.depth);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round';
    for (const f of faces) {
      const pts = f.w.map(project);
      const poly = f.kind === 'fuse' || f.kind === 'canopy' ? hull(pts) : pts;
      // Light falls on whichever side faces the sun; the underside sits in shade.
      let lit = Math.abs(v.dot(f.n, light));
      const facingUp = v.dot(f.n, [0, 0, 1]) * Math.sign(v.dot(f.n, v.sub([0, 0, cam.z], pos)) || 1);
      if (f.kind === 'fuse') lit = .55;
      let c = mixRGB(colors.shade, colors.lit, Math.min(1, lit * .9 + (facingUp > 0 ? .15 : 0)));
      if (f.kind === 'canopy') c = colors.dark;
      ctx.fillStyle = rgb(c);
      ctx.strokeStyle = rgb(mixRGB(c, colors.dark, .35), .6);
      ctx.lineWidth = .8;
      ctx.beginPath();
      poly.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ---------- Scene ---------- */
  function mount(canvas, { scene = 'lift', seed = 7 } = {}) {
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const p = PALETTES[scene === 'sink' ? 'sink' : 'lift'];
    const rand = rng(seed);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Background: sky, sun and far ridges, painted once.
    const back = document.createElement('canvas');
    back.width = W; back.height = H;
    const b = back.getContext('2d');
    paintSky(b, p);
    const ridgeSpec = [[700, 160, .78], [780, 190, .58], [860, 170, .38]];
    ridgeSpec.forEach(([base, rough, haze], i) => paintRidge(b, ridgeLine(rand, base, rough), p.ridges[i], p.haze, haze));
    // Near ridges, painted after the gliders so they can pass behind.
    const front = document.createElement('canvas');
    front.width = W; front.height = H;
    const fr = front.getContext('2d');
    paintRidge(fr, ridgeLine(rand, 940, 200, 10), p.ridges[3], p.haze, .12);
    paintRidge(fr, ridgeLine(rand, 1030, 120, 11), p.ridges[4], p.haze, 0);

    const thermalX = scene === 'sink' ? 1200 : 1340;
    const clouds = scene === 'sink'
      ? [
        { s: cloudSprite(p, seed + 1, 1100, 380), x: 900, y: 40, drift: 3, depth: .6 },
        { s: cloudSprite(p, seed + 2, 700, 240), x: 80, y: 160, drift: 2, depth: .4 },
        { s: cloudSprite(p, seed + 3, 520, 160), x: 1500, y: 300, drift: 4, depth: .8 }
      ]
      : [
        { s: cloudSprite(p, seed + 1, 820, 420), x: thermalX - 410, y: -40, drift: 3, depth: .6 },
        { s: cloudSprite(p, seed + 2, 420, 170), x: 200, y: 140, drift: 5, depth: .4 },
        { s: cloudSprite(p, seed + 3, 300, 110), x: 760, y: 330, drift: 7, depth: .3 },
        { s: cloudSprite(p, seed + 4, 360, 140), x: 1780, y: 420, drift: 6, depth: .35 }
      ];

    // Motes rising in the thermal (or falling, in sink).
    const motes = Array.from({ length: 140 }, () => ({
      a: rand() * TAU, r: Math.sqrt(rand()) * 260, z: rand(), s: .6 + rand() * 1.8, w: .4 + rand() * .8, tw: rand() * TAU
    }));

    const cam = { cx: W / 2, cy: H / 2, f: 3600, z: 0 };
    const zAt = (y, depth) => (cam.cy - y) * depth / cam.f;
    const light = v.norm(scene === 'sink' ? [-.7, .3, .5] : [.6, .5, .55]);
    const gliders = scene === 'sink'
      ? [{ phase: 0 }]
      : [{ r: 22, depth: 210, phase: 0, speed: .34, off: 0, cycle: 46 }, { r: 30, depth: 520, phase: 2.4, speed: .3, off: .4, cycle: 52 }, { r: 34, depth: 900, phase: 4.1, speed: .26, off: .75, cycle: 60 }];

    let raf = 0, t0 = 0, running = false;

    function frame(now) {
      const t = (now - t0) / 1000;
      ctx.drawImage(back, 0, 0);
      // Thermal glow.
      const tg = ctx.createRadialGradient(thermalX, 560, 0, thermalX, 560, 380);
      tg.addColorStop(0, rgb(hex(p.mote), scene === 'sink' ? 0 : .08 + .03 * Math.sin(t * .7)));
      tg.addColorStop(1, rgb(hex(p.mote), 0));
      ctx.fillStyle = tg;
      ctx.fillRect(0, 0, W, H);
      for (const c of clouds) {
        const x = c.x + Math.sin(t * .02 * c.drift) * 30 * c.depth + t * c.drift * .6 % 1;
        ctx.drawImage(c.s.canvas, x - c.s.pad, c.y - c.s.pad);
      }
      // Motes.
      for (const m of motes) {
        const life = scene === 'sink' ? (m.z + t * .06 * m.w) % 1 : (m.z + t * .05 * m.w) % 1;
        const y = scene === 'sink' ? mix(-40, 1000, life) : mix(1000, 260, life);
        const a = m.a + t * .25 * m.w;
        const x = (scene === 'sink' ? 700 : thermalX) + Math.cos(a) * m.r * (scene === 'sink' ? 2.6 : 1) + Math.sin(t * .3 + m.tw) * 8;
        const fade = Math.min(1, life / .15, (1 - life) / .2) * (.55 + .45 * Math.sin(t * 2 + m.tw));
        ctx.fillStyle = rgb(hex(p.mote), Math.max(0, fade) * (scene === 'sink' ? .35 : .7));
        if (scene === 'sink') ctx.fillRect(x, y, 1.2, 14 * m.w);
        else { ctx.beginPath(); ctx.arc(x, y, m.s, 0, TAU); ctx.fill(); }
      }
      // Gliders.
      if (scene === 'sink') {
        const cycle = 14, u = (t % cycle) / cycle;
        const pos = [mix(-170, 90, u), 380, zAt(mix(160, 920, u * u * .6 + u * .4), 380)];
        const fwd = [1, -.15, -.18 - u * .25];
        const fade = Math.min(1, u / .08, (1 - u) / .1);
        drawGlider(ctx, cam, pos, fwd, -.18 + Math.sin(t * .9) * .05, -.08, p.glider, light, fade);
      } else {
        const order = gliders.map((g) => {
          const a = g.phase + t * g.speed;
          const life = (t / g.cycle + g.off) % 1;
          const cx = (thermalX - W / 2) * g.depth / cam.f;
          const pos = [cx + Math.cos(a) * g.r, g.depth + Math.sin(a) * g.r, zAt(mix(980, 140, life), g.depth)];
          const fwd = [-Math.sin(a), Math.cos(a), .03];
          return { pos, fwd, life };
        }).sort((x, y) => y.pos[1] - x.pos[1]);
        for (const o of order) {
          const fade = Math.min(1, o.life / .12, (1 - o.life) / .1);
          drawGlider(ctx, cam, o.pos, o.fwd, .55, .05, p.glider, light, Math.max(0, Math.min(1, fade)));
        }
      }
      ctx.drawImage(front, 0, 0);
      if (running) raf = requestAnimationFrame(frame);
    }

    return {
      start() {
        if (running) return;
        running = true;
        t0 = performance.now() - 9000;
        if (reduce) { running = false; frame(performance.now()); return; }
        raf = requestAnimationFrame(frame);
      },
      stop() { running = false; cancelAnimationFrame(raf); },
      frame
    };
  }

  window.LiftSky = { mount };
})();

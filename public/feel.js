/* feel.js - short effects for the war table, with their sounds. Plain script: window.Feel. Needs sound.js only for sound.
   Marks are drawn like white wax pencil on the board, blocks lose chips of painted wood, dice are real turning cubes.

   Feel.setup({troops, map, me, color, find, unit})   all optional
       troops, map   the data files          me     the human's player number (others' events sound softer)
       color(owner)  -> css colour           find(id, 'troop'|'land'|'badge') -> element, used when play() gets none
       unit(troopId) -> unit id              (troops seen in a battle event are remembered by themselves)
   Feel.play(event, element, options) -> Promise, resolves when the effect is over. Takes any event of engine.js:
       buy move battle round death promotion capture retreat reveal income upkeep turn trade elimination win,
       one hit {by,target,roll,need,hit,dead}, or your own {type:'tap'|'warning'|'hit'|'miss'}.
       element: the troop's block, or for a capture the land's <path> or a <g> holding it.
       Change the map first, then play: a capture covers the land with the old colour and sweeps it away.
       options: {color, old, keep, silent, still}  keep = badge that a capture must not cover, still = sound only
   Feel.dice(rolls, element, {color, hold}) -> Promise once they lie still. rolls: [4, 6] or the hits of a round;
       each die ends on exactly the number given. With need/hit, dice that hit are ringed and the others dim.
   Feel.stage(box, {...})  the battle screen's own effects, see there.
   Feel.moment(host, {...})  a capital won or lost, over the whole screen.
   Feel.clear()   Feel.calm = true|false|null (null follows the phone)   Feel.buzz = true|false   (both remembered)  */
(function (root) {
  'use strict';
  const doc = root.document, KEY = 'wartable.feel', TAU = Math.PI * 2;
  const INK = '#16242B', WAX = '#FFFFFF', GOLD = '#F4C95D', WARN = '#FF7A5C', BARE = '#C9CDB9', DIE = '#F7F4EA', DIE_EDGE = '#CFC8B4';
  const set = { troops: null, map: null, me: null, color: () => null, find: () => null, unit: () => null };
  let calmPick = null, buzz = true;
  try { const s = JSON.parse(root.localStorage.getItem(KEY)); if (s) { calmPick = s.c == null ? null : !!s.c; buzz = s.b !== 0; } } catch (e) { /* private mode */ }
  const save = () => { try { root.localStorage.setItem(KEY, JSON.stringify({ c: calmPick, b: buzz ? 1 : 0 })); } catch (e) { /* not remembered */ } };
  const mq = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const calm = () => (calmPick == null ? mq.matches : calmPick);

  /* ---------- helpers ---------- */
  const clamp = (x, a, b) => Math.max(a == null ? 0 : a, Math.min(b == null ? 1 : b, x));
  const part = (p, a, b) => clamp((p - a) / (b - a));               // progress inside a slice of the effect
  const out3 = x => 1 - Math.pow(1 - x, 3), out5 = x => 1 - Math.pow(1 - x, 5), inOut = x => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const wait = ms => new Promise(ok => setTimeout(ok, ms));
  // grain of the wax pencil: a small tile with gaps, once per colour
  const tiles = {};
  function wax(c, color) {
    if (!tiles[color]) {
      const t = doc.createElement('canvas'); t.width = t.height = 48; const g = t.getContext('2d'), r = rng(9);
      g.fillStyle = color; g.fillRect(0, 0, 48, 48); g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 520; i++) { g.globalAlpha = 0.08 + r() * 0.3; g.fillRect(r() * 48, r() * 48, 0.6 + r() * 1.1, 0.6 + r() * 0.8); }
      tiles[color] = c.createPattern(t, 'repeat');
    }
    return tiles[color];
  }
  let puff = null; // one soft round cloud, drawn once and reused
  function smoke() {
    if (!puff) { puff = doc.createElement('canvas'); puff.width = puff.height = 64; const g = puff.getContext('2d'), f = g.createRadialGradient(32, 32, 0, 32, 32, 32); f.addColorStop(0, 'rgba(214,210,194,1)'); f.addColorStop(0.45, 'rgba(204,200,184,.7)'); f.addColorStop(1, 'rgba(204,200,184,0)'); g.fillStyle = f; g.fillRect(0, 0, 64, 64); }
    return puff;
  }
  // one pencil stroke: dark edge under it, so it reads on any land colour
  function stroke(c, color, w, trace, edge) {
    c.lineCap = 'round'; c.lineJoin = 'round';
    if (edge !== 0) { const a = c.globalAlpha; c.globalAlpha = a * (edge || 0.5); c.strokeStyle = INK; c.lineWidth = w * 1.65; c.beginPath(); trace(); c.stroke(); c.globalAlpha = a; }
    c.strokeStyle = wax(c, color); c.lineWidth = w; c.beginPath(); trace(); c.stroke();
  }

  /* ---------- one shared canvas, present only while something moves ---------- */
  let cv = null, cx = null, dpr = 1, W = 0, H = 0, raf = 0, lite = false, last = 0, slow = 0, fxs = [], dirty = null;
  const stats = { frames: 0, work: 0, worst: 0 };
  function size() {
    W = root.innerWidth; H = root.innerHeight; dpr = Math.min(lite ? 1 : 2, root.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); dirty = null;
  }
  function make() { if (!cv) { cv = doc.createElement('canvas'); cv.setAttribute('aria-hidden', 'true'); cv.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:9000;display:none'; cx = cv.getContext('2d'); } }
  function add(f) {
    make();
    if (!cv.isConnected) doc.body.appendChild(cv);
    if (!raf) { cv.style.display = 'block'; if (W !== root.innerWidth || H !== root.innerHeight || !cv.width) size(); last = 0; raf = root.requestAnimationFrame(tick); }
    if (fxs.length >= 24) end(fxs[0]);
    return new Promise(ok => { f.ok = ok; f.t0 = 0; fxs.push(f); });
  }
  function end(f) { const i = fxs.indexOf(f); if (i >= 0) fxs.splice(i, 1); f.ok(); if (f.after) root.requestAnimationFrame(() => root.requestAnimationFrame(f.after)); }
  function tick(now) {
    const w0 = root.performance.now();
    if (last) { slow = now - last > 24 && now - last < 200 ? slow + 1 : Math.max(0, slow - 0.5); if (slow > 14 && !lite) { lite = true; size(); } } // weak phone: fewer pixels, fewer chips
    last = now;
    if (doc.hidden) { fxs.slice().forEach(end); }
    fxs.forEach(f => { if (!f.t0) f.t0 = now; f.p = clamp((now - f.t0 - (f.delay || 0)) / f.dur); f.b = f.place(); }); // read all positions first, draw after
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (dirty) cx.clearRect(dirty[0], dirty[1], dirty[2] - dirty[0], dirty[3] - dirty[1]);
    dirty = null;
    for (const f of fxs) {
      if (!f.b || now - f.t0 < (f.delay || 0)) continue;
      const m = f.pad || 40, b = f.b, r = [Math.floor(b.x - m), Math.floor(b.y - m), Math.ceil(b.x + b.w + m), Math.ceil(b.y + b.h + m)];
      dirty = dirty ? [Math.min(dirty[0], r[0]), Math.min(dirty[1], r[1]), Math.max(dirty[2], r[2]), Math.max(dirty[3], r[3])] : r;
      cx.save(); cx.beginPath(); cx.rect(r[0], r[1], r[2] - r[0], r[3] - r[1]); cx.clip(); f.draw(cx, f.p, b); cx.restore();
    }
    fxs.filter(f => !f.b || now - f.t0 - (f.delay || 0) >= f.dur).forEach(end);
    const ms = root.performance.now() - w0; stats.frames++; stats.work += ms; stats.worst = Math.max(stats.worst, ms); if (stats.log) stats.log.push(ms);
    if (fxs.length) raf = root.requestAnimationFrame(tick); else { raf = 0; cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, cv.width, cv.height); cv.style.display = 'none'; }
  }
  const boxOf = el => () => { if (!el.isConnected) return null; const r = el.getBoundingClientRect(); return r.width || r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; };
  // moves the element itself. Uses "translate", which never disturbs a transform the page has set
  function nudge(el, frames, ms) { if (calm() || !el.animate || !('translate' in doc.documentElement.style)) return null; try { return el.animate(frames.map(f => ({ translate: f })), { duration: ms, easing: 'ease-out' }); } catch (e) { return null; } }

  /* ---------- effects. Each has a calm version: the same mark, still, fading in and out ---------- */
  const still = p => Math.min(part(p, 0, 0.2), 1 - part(p, 0.6, 1));
  const mid = b => [b.x + b.w / 2, b.y + b.h / 2, clamp(Math.min(b.w, b.h), 30, 78)];
  let seed = 1;
  const fx = {
    hit(el, o) {
      const r = rng(seed++ * 77), n = 8, rays = Array.from({ length: n }, (_, i) => [(i + r() * 0.6) / n * TAU, 0.75 + r() * 0.55]);
      const chips = Array.from({ length: lite ? 3 : 7 }, () => [r() * TAU, 0.6 + r() * 0.9, r() * 9 - 4, 2.5 + r() * 3]), quiet = calm();
      if (!quiet) nudge(el, ['0 0', '-4px 1px', '3px -1px', '-2px 0', '0 0'], 240);
      return add({ place: boxOf(el), dur: quiet ? 420 : 380, delay: o.delay, pad: 46, draw(c, p, b) {
        const [x, y, s] = mid(b), q = quiet ? 0.6 : out3(p); c.translate(x, y); c.globalAlpha = quiet ? still(p) : 1 - part(p, 0.55, 1);
        stroke(c, WAX, 3.6, () => rays.forEach(([a, l]) => { const r0 = s * (0.12 + 0.46 * q * l), r1 = s * (0.2 + 0.72 * Math.min(1, q * 1.5) * l); c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); }));
        if (!quiet) { c.fillStyle = o.color || DIE; chips.forEach(([a, v, spin, z]) => { const d = s * 0.95 * v * q; c.save(); c.translate(Math.cos(a) * d, Math.sin(a) * d * 0.8 + s * 0.7 * p * p); c.rotate(spin * p); c.fillRect(-z / 2, -z / 2, z * 1.5, z); c.restore(); }); }
      } });
    },
    miss(el, o) {
      const quiet = calm(), side = seed++ % 2 ? 1 : -1;
      return add({ place: boxOf(el), dur: quiet ? 360 : 300, delay: o.delay, pad: 34, draw(c, p, b) { // the shot goes past the edge of the block
        const [x, y, s] = mid(b), X = x + side * (b.w / 2 + 5), a = quiet ? 0.1 : part(p, 0.25, 1), z = quiet ? 0.9 : out3(part(p, 0, 0.7)), at = t => [X + side * (t - 0.5) * 12, y + s * (0.75 - 1.5 * t)];
        c.globalAlpha = (quiet ? still(p) : 1 - part(p, 0.6, 1)) * 0.95; if (z > a) stroke(c, WAX, 2.6, () => { c.moveTo(...at(a)); c.lineTo(...at(z)); });
      } });
    },
    loss(el, o) {
      const r = rng(seed++ * 131), quiet = calm(), chips = Array.from({ length: lite ? 5 : 12 }, () => [r() - 0.5, r() - 0.5, (r() - 0.5) * 1.7, -0.5 - r() * 0.9, r() * 12 - 6, 4 + r() * 7]);
      const dust = Array.from({ length: lite ? 4 : 8 }, (_, i) => [(i % 4 - 1.5) / 2.4 + (r() - 0.5) * 0.3, 0.16 + r() * 0.16, r() * 0.3]), dur = quiet ? 700 : 760;
      let gone = null; try { gone = el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0.12, offset: 0.62 }, { opacity: 0.12 }], { duration: dur, delay: o.delay || 0, fill: 'forwards' }); } catch (e) { /* old browser */ }
      return add({ place: boxOf(el), dur, delay: o.delay, pad: 60, after: () => gone && gone.cancel(), draw(c, p, b) {
        const [x, y, s] = mid(b), h = s * 0.46; c.translate(x, y);
        if (!quiet && p > 0.26) { // wood breaks, dust settles
          const q = part(p, 0.26, 1); dust.forEach(([dx, z, up]) => { const R = s * z * (0.8 + out3(q) * 0.9); c.globalAlpha = 0.55 * (1 - q) * Math.min(1, q * 6); c.drawImage(smoke(), dx * s * (0.8 + q * 0.4) - R, s * (0.34 - up - q * 0.25) - R, 2 * R, 2 * R); });
          c.globalAlpha = 1 - part(q, 0.55, 1); chips.forEach(([a, d, vx, vy, spin, z], i) => { c.save(); c.translate(s * (a * 0.8 + vx * q), s * (d * 0.6 + vy * q + 2.1 * q * q)); c.rotate(spin * q); c.fillStyle = i % 3 ? o.color || DIE_EDGE : INK; c.fillRect(-z / 2, -z / 3, z, z * 0.66); c.restore(); });
        }
        c.globalAlpha = quiet ? still(p) : 1 - part(p, 0.7, 1); const a = quiet ? 1 : out3(part(p, 0, 0.16)), e = quiet ? 1 : out3(part(p, 0.13, 0.3));
        stroke(c, WAX, 5, () => { c.moveTo(-h, -h * 0.94); c.quadraticCurveTo(h * 0.1, -h * 0.1, -h + 2 * h * a, -h + 2 * h * a); if (e > 0) { c.moveTo(h, -h); c.quadraticCurveTo(0, h * 0.08, h - 2 * h * e, -h + 2 * h * e * 0.97); } });
      } });
    },
    promotion(el, o) {
      const n = clamp(o.rank || 1, 1, 3), quiet = calm(); if (!quiet) nudge(el, ['0 0', '0 0', '0 3px', '0 -1px', '0 0'], 460);
      return add({ place: boxOf(el), dur: quiet ? 1000 : 1050, delay: o.delay, pad: 64, draw(c, p, b) { // stripes stamped on, one after the other
        const [x, y, s] = mid(b), w = s * 0.36, step = s * 0.27; c.translate(x, y - s * 0.02);
        if (!quiet) { const g = part(p, 0.2, 0.55); if (g > 0 && g < 1) { c.globalAlpha = 0.9 * (1 - g); stroke(c, GOLD, 3, () => { for (let i = 0; i < 10; i++) { const a = i / 10 * TAU + 0.3, r0 = s * (0.55 + 0.4 * out3(g)), r1 = r0 + s * 0.16 * (1 - g); c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); } }); } }
        for (let i = 0; i < n; i++) {
          const q = quiet ? 1 : part(p, i * 0.1, 0.2 + i * 0.1); if (q <= 0) continue; const k = 1 + 1.3 * (1 - out3(q)), Y = ((n - 1) / 2 - i) * step;
          c.save(); c.globalAlpha = quiet ? still(p) : Math.min(1, q * 2) * (1 - part(p, 0.8, 1)); c.translate(0, Y); c.scale(k, k); c.lineCap = 'butt'; c.lineJoin = 'miter';
          for (const [col, t] of [[INK, s * 0.13 + 5], [GOLD, s * 0.13]]) { c.strokeStyle = col; c.lineWidth = t; c.beginPath(); const e = col === INK ? 2 : 0; c.moveTo(-w - e, w * 0.42 + e * 0.8); c.lineTo(0, -w * 0.32); c.lineTo(w + e, w * 0.42 + e * 0.8); c.stroke(); }
          c.restore();
        }
      } });
    },
    // a new owner sweeps over the shape of the land
    capture(el, o) {
      const path = el.tagName === 'path' ? el : el.querySelector('path'), quiet = calm(), big = !!o.capital, dur = quiet ? 700 : big ? 1500 : 850;
      if (!path || !path.getAttribute('d') || !root.Path2D) return fx.drop(el, o);
      const d = path.getAttribute('d'), shape = new Path2D(d), bb = path.getBBox(), r = rng(seed++ * 31), old = o.old || BARE, now = o.color || WAX;
      const keep = o.keep && o.keep.isConnected ? o.keep : null, cxy = [bb.x + bb.width / 2, bb.y + bb.height / 2], R = Math.hypot(bb.width, bb.height) / 2 * 1.06, ang = o.angle == null ? -0.35 : o.angle, N = 18;
      const edge = Array.from({ length: N + 1 }, () => (r() - 0.5) * 0.16), hatch = Array.from({ length: 5 }, (_, i) => [0.05 + i * 0.1 + r() * 0.03, r() * 0.35, r() * 0.35]), end = big ? 0.42 : 0.68;
      return add({ place: () => { const b = boxOf(path)(); if (b) { b.m = path.getScreenCTM(); if (keep) b.hole = keep.getBoundingClientRect(); } return b && b.m ? b : null; }, dur, delay: o.delay, pad: big ? 30 : 8, draw(c, p, b) {
        const m = b.m, k = Math.hypot(m.a, m.b), px = v => v / k; // px: screen pixels in map units
        c.save(); if (b.hole) { const h = b.hole; c.beginPath(); c.rect(b.x - 40, b.y - 40, b.w + 80, b.h + 80); c.rect(h.left, h.top, h.width, h.height); c.clip('evenodd'); } // the troop badge stays readable
        c.transform(m.a, m.b, m.c, m.d, m.e, m.f);
        c.save(); c.clip(shape);
        if (quiet) { c.globalAlpha = 0.85 * (1 - inOut(p)); c.fillStyle = old; c.fillRect(bb.x, bb.y, bb.width, bb.height); }
        else if (p < 1) {
          c.translate(cxy[0], cxy[1]); c.rotate(ang); const q = inOut(part(p, 0.04, end)), X = -R * 1.12 + 2.3 * R * q, wob = i => X + edge[i] * R * (1 - q * 0.4), fade = 1 - part(p, end - 0.05, end + 0.32);
          const line = () => { for (let i = 0; i <= N; i++) { const y = -R + 2 * R * i / N; if (i) c.lineTo(wob(i), y); else c.moveTo(wob(i), y); } };
          c.fillStyle = now; c.globalAlpha = 0.9 * fade; c.beginPath(); line(); c.lineTo(-R * 1.4, R); c.lineTo(-R * 1.4, -R); c.fill();              // new colour behind the front
          c.fillStyle = old; c.globalAlpha = 0.9; c.beginPath(); line(); c.lineTo(R * 1.6, R); c.lineTo(R * 1.6, -R); c.fill();                       // old colour still ahead of it
          c.globalAlpha = fade; stroke(c, WAX, px(5), line, 0.4);
          c.globalAlpha = 0.75 * fade; stroke(c, WAX, px(2.2), () => hatch.forEach(([back, a, z]) => { const hx = X - back * R * (0.5 + q); c.moveTo(hx, -R * (1 - a)); c.lineTo(hx - R * 0.05, R * (1 - z)); }), 0);
        }
        c.restore();
        c.globalAlpha = quiet ? still(p) : 1 - part(p, end, end + 0.32); c.strokeStyle = WAX; c.lineWidth = px(2.4); c.lineJoin = 'round'; c.stroke(shape);
        c.restore();
        if (big) { // a capital is ringed by hand, twice round, with ticks
          const [x, y] = [m.a * o.cx + m.c * o.cy + m.e, m.b * o.cx + m.d * o.cy + m.f], rr = clamp(Math.min(b.w, b.h) * 0.42, 26, 46), q = quiet ? 1 : inOut(part(p, 0.36, 0.68)), t = quiet ? 1 : out3(part(p, 0.66, 0.78));
          c.globalAlpha = quiet ? still(p) : 1 - part(p, 0.86, 1);
          if (q > 0) stroke(c, WAX, 4, () => { const M = Math.ceil(56 * q); for (let i = 0; i <= M; i++) { const a = -2 + i / 56 * TAU * 1.9, z = rr * (1 + 0.05 * Math.sin(a * 1.5 + 1) + i * 0.0016), X = x + Math.cos(a) * z * 1.08, Y = y + Math.sin(a) * z * 0.94; if (i) c.lineTo(X, Y); else c.moveTo(X, Y); } });
          if (t > 0) stroke(c, GOLD, 4, () => { for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + 0.2, r0 = rr * 1.32, r1 = r0 + rr * 0.32 * t; c.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); c.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1); } });
        }
      } });
    },
    // a block is set down
    drop(el, o) {
      const quiet = calm(); if (!quiet) nudge(el, ['0 -16px', '0 0', '0 -4px', '0 0'], 260);
      return add({ place: boxOf(el), dur: quiet ? 380 : 420, delay: o.delay, pad: 34, draw(c, p, b) {
        const q = quiet ? 0.3 : out3(part(p, 0.2, 1)), g = 3 + 12 * q; if (!quiet && p < 0.2) return;
        c.globalAlpha = quiet ? still(p) : 1 - part(p, 0.4, 1); stroke(c, o.mark || WAX, 3, () => corners(c, b, g));
      } });
    },
    // look here: corner marks close in twice
    alert(el, o) {
      const quiet = calm();
      return add({ place: boxOf(el), dur: quiet ? 900 : 760, delay: o.delay, pad: 34, draw(c, p, b) { const t = (p * 2) % 1, g = quiet ? 5 : 16 - 12 * out3(t); c.globalAlpha = quiet ? still(p) : Math.min(1, t * 5) * (1 - part(t, 0.7, 1)); stroke(c, o.mark || WARN, 3.6, () => corners(c, b, g)); } });
    }
  };
  function corners(c, b, g) {
    const l = b.x - g, t = b.y - g, r = b.x + b.w + g, d = b.y + b.h + g, n = Math.min(16, b.w / 3, b.h / 2.4);
    [[l, t, 1, 1], [r, t, -1, 1], [r, d, -1, -1], [l, d, 1, -1]].forEach(([x, y, sx, sy]) => { c.moveTo(x + n * sx, y); c.lineTo(x, y); c.lineTo(x, y + n * sy); });
  }

  /* ---------- dice ---------- */
  const PIP = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]] };
  // six sides of a cube: number, direction it faces, its own right and down. Opposite sides add up to seven
  const SIDES = [[1, [0, 0, 1], [1, 0, 0], [0, 1, 0]], [6, [0, 0, -1], [-1, 0, 0], [0, 1, 0]], [2, [1, 0, 0], [0, 0, -1], [0, 1, 0]], [5, [-1, 0, 0], [0, 0, 1], [0, 1, 0]], [3, [0, 1, 0], [1, 0, 0], [0, 0, -1]], [4, [0, -1, 0], [1, 0, 0], [0, 0, 1]]];
  const mul = (A, B) => A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const turn = ([x, y, z], a) => { const c = Math.cos(a), s = Math.sin(a), t = 1 - c; return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]]; };
  const go = (M, v) => M.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const facing = n => { const s = SIDES.find(q => q[0] === n); return [s[2], s[3], s[1]]; };  // rows right, down, front: puts side n towards the viewer
  function cube(c, x, y, z, M) {
    for (const [n, f, u, v] of SIDES) {
      const F = go(M, f); if (F[2] <= 0.02) continue; const U = go(M, u), V = go(M, v), h = z / 2;
      c.save(); c.transform(U[0], U[1], V[0], V[1], x + F[0] * h, y + F[1] * h);
      const shade = clamp(0.62 + 0.38 * F[2] - 0.12 * F[1], 0.4, 1); c.fillStyle = DIE_EDGE; box(c, -h - 0.4, -h - 0.4, z + 0.8, z + 0.8, z * 0.13); c.fill(); c.fillStyle = DIE; box(c, -h * 0.94, -h * 0.94, z * 0.94, z * 0.94, z * 0.24); c.fill();
      c.fillStyle = INK; c.beginPath(); for (const [a, b] of PIP[n]) { const R = z * (n === 1 ? 0.13 : 0.098); c.moveTo(a * z * 0.255 + R, b * z * 0.255); c.arc(a * z * 0.255, b * z * 0.255, R, 0, TAU); } c.fill();
      if (shade < 0.99) { c.globalAlpha *= 1 - shade; c.fillStyle = INK; box(c, -h - 0.4, -h - 0.4, z + 0.8, z + 0.8, z * 0.13); c.fill(); }
      c.restore();
    }
  }
  function box(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  const LAND = [0, 0.19, 0.37, 0.5, 0.58].map(t => t / 0.62), HOP = [1, 0.42, 0.16, 0.05]; // the same landings as the dice sound
  function dice(rolls, el, o) {
    o = o || {}; el = el || doc.body;
    const list = rolls.map(r => (typeof r === 'number' ? { roll: r } : r)).filter(r => r.roll >= 1 && r.roll <= 6).slice(0, 12); if (!list.length) return Promise.resolve();
    const quiet = calm(), r = rng(seed++ * 53), judged = list.some(d => d.need != null || d.hit != null), hold = o.hold == null ? 650 : o.hold, fall = quiet ? 160 : 660, dur = fall + hold + 180;
    const D = list.map((d, i) => ({ n: d.roll, ok: d.hit != null ? !!d.hit : d.need != null ? d.roll >= d.need : true, end: mul(turn([0, 0, 1], (r() - 0.5) * 0.35), facing(d.roll)), axis: (a => [Math.cos(a), Math.sin(a), 0])(1.1 + (r() - 0.5) * 1.1), spin: 7 + r() * 5, late: Math.min(0.12, i * 0.012), from: r() - 0.5 }));
    if (!o.silent) { say('dice'); }
    add({ place: boxOf(el), dur, pad: 90, draw(c, p, b) {
      const n = D.length, cols = Math.min(n, n > 6 ? Math.ceil(n / 2) : n, Math.max(1, Math.floor((Math.max(b.w, 120) + 10) / 40))), rows = Math.ceil(n / cols), z = clamp(Math.min((b.w - 8) / cols - 16, (b.h - 8) / rows - 16), 24, 44), gx = z + 16, gy = z + 18, ms = p * dur, fade = 1 - part(ms, fall + hold, dur), x0 = b.x + b.w / 2, y0 = b.y + b.h / 2;
      D.forEach((d, i) => {
        const row = Math.floor(i / cols), inRow = row === rows - 1 ? n - cols * row : cols, X = x0 + (i % cols - (inRow - 1) / 2) * gx, Y = y0 + (row - (rows - 1) / 2) * gy;
        const q = quiet ? 1 : clamp((ms / 620 - d.late) / (1 - d.late)); let up = 0; for (let k = 0; k < 4; k++) if (q >= LAND[k] && q < LAND[k + 1]) { const t = (q - LAND[k]) / (LAND[k + 1] - LAND[k]); up = HOP[k] * (k ? 4 * t * (1 - t) : 1 - t * t); }
        const slide = 1 - out3(q / LAND[4]), x = X + slide * (d.from * 60 + (i % 2 ? 30 : -30)), y = Y + slide * 26, hi = up * z * 1.5, M = q >= LAND[4] ? d.end : mul(turn(d.axis, d.spin * Math.pow(1 - q / LAND[4], 1.6)), d.end), settled = part(ms, fall, fall + 90), dim = judged && !d.ok ? 1 - 0.5 * settled : 1;
        c.globalAlpha = 0.32 * fade * (1 - up * 0.6); c.fillStyle = INK; c.beginPath(); c.ellipse(x + 2, y + z * 0.5 + 2, z * (0.56 + up * 0.18), z * 0.17, 0, 0, TAU); c.fill();
        c.globalAlpha = fade * (quiet ? part(ms, 0, fall) : Math.min(1, ms / 60)); cube(c, x, y - hi, z, M);
        if (dim < 1) { c.globalAlpha = (1 - dim) * fade * 1.05; c.fillStyle = '#5E6E73'; box(c, x - z / 2 - 1, y - z / 2 - 1, z + 2, z + 2, z * 0.14); c.fill(); }
        if (judged && d.ok && settled > 0) { c.globalAlpha = fade; const g = z / 2 + 4.5 + 5 * (1 - out3(settled)); stroke(c, o.color || WAX, 3, () => { const e = g * 0.42; c.moveTo(x - g + e, y - g); c.arcTo(x + g, y - g, x + g, y + g, e); c.arcTo(x + g, y + g, x - g, y + g, e); c.arcTo(x - g, y + g, x - g, y - g, e); c.arcTo(x - g, y - g, x + g, y - g, e); }); }
      });
    } });
    return wait(quiet ? fall : fall + 90).then(() => { feel('dice'); });
  }

  /* ---------- battle stage: every kind of troop attacks in its own way ----------
     Small elements over the battle screen. Only transform and opacity move, so even a weak phone keeps up.
     Feel.stage(box, {card(id) -> element, unit(id) -> troop data, side(id) -> 'atk'|'def', color(side), hold(ms) -> Promise, off() -> true once skipped})
       .enter(ids)                          the attackers arrive, each in its own way
       .volley(hits, k, onHit) -> Promise   one side fires. onHit(h) when a shot lands. k = 1, or less to go faster
       .fall(ids)   .pause(on)   .clear() */
  const WAY = { INF: 'rifle', RKT: 'rocket', TNK: 'cannon', ART: 'shell', AIR: 'bomb', PAR: 'drop' };
  const wayOf = u => WAY[u.base || u.id] || { rocket: 'rocket', artillery: 'shell' }[u.sound] || { vehicle: 'cannon', air: 'bomb' }[u.kind] || 'rifle';
  const star = (n, R, r, turn2) => { let d = ''; for (let i = 0; i < n * 2; i++) { const a = (i / n) * Math.PI + (turn2 || 0), z = i % 2 ? r : R * (i % 4 ? 0.82 : 1); d += (i ? 'L' : 'M') + (24 + Math.cos(a) * z).toFixed(1) + ' ' + (24 + Math.sin(a) * z).toFixed(1); } return d + 'z'; };
  const pic = (w, h, body) => `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%">${body}</svg>`;
  const ART = {
    shots: pic(10, 46, `<g stroke-linecap="round"><path stroke="${INK}" stroke-width="7.500" d="M5 5v5M5 20v5M5 36v5"/><path stroke="#fff" stroke-width="4" d="M5 5v5M5 20v5M5 36v5"/></g>`),
    slug: pic(14, 26, `<path fill="#fff" stroke="${INK}" stroke-width="2" d="M7 1.500c3.500 3 5 7 5 11.500v11H2V13C2 8.500 3.500 4.500 7 1.500z"/>`),
    ball: pic(20, 20, `<circle cx="10" cy="10" r="8.500" fill="${INK}" stroke="#fff" stroke-width="2.500"/>`),
    boom: pic(48, 48, `<path fill="${INK}" d="${star(9, 24, 13)}"/><path fill="#fff" d="${star(9, 20.5, 10.5)}"/><path fill="${GOLD}" d="${star(9, 11, 6)}"/>`),
    ring: pic(48, 48, `<circle cx="24" cy="24" r="21" fill="none" stroke="#fff" stroke-width="3.500"/>`),
    dust: pic(48, 48, `<g fill="#D6D2C2"><circle cx="17" cy="27" r="11"/><circle cx="31" cy="28" r="10"/><circle cx="24" cy="18" r="11"/></g>`),
    shield: pic(48, 48, `<path fill="#fff" stroke="${INK}" stroke-width="3" stroke-linejoin="round" d="M24 3 43 9v14c0 11-7 18.500-19 22.500C12 41.500 5 34 5 23V9z"/>`)
  };
  function stage(box, o) {
    const layer = doc.createElement('div'); layer.className = 'fx'; layer.setAttribute('aria-hidden', 'true'); box.appendChild(layer);
    const anims = new Set(), slip = 'translate' in doc.documentElement.style; let pos = {}, k = 1, held = false;
    const run = (e, frames, ms, more) => { if (!e || !e.animate) return null; let a; try { a = e.animate(frames, Object.assign({ duration: ms * k, easing: 'linear', fill: 'both' }, more)); } catch (x) { return null; } anims.add(a); a.onfinish = a.oncancel = () => anims.delete(a); if (held) a.pause(); return a; };
    /* one thing in the air, w x h pixels, gone when its flight is over */
    function fly(art, w, h, frames, ms, more) {
      const e = doc.createElement('i'); e.style.cssText = `width:${w}px;height:${h}px;margin:${-h / 2}px 0 0 ${-w / 2}px;${more && more.delay ? 'opacity:0;' : ''}${more && more.css || ''}`;      // waiting for its turn: unseen
      e.innerHTML = ART[art] || art; layer.appendChild(e);
      const a = run(e, frames.map(([x, y, turn3, sx, op, sy]) => ({ transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${(turn3 || 0).toFixed(3)}rad) scale(${sx == null ? 1 : sx},${sy == null ? sx == null ? 1 : sx : sy})`, opacity: op == null ? 1 : op })), ms, { easing: more && more.easing || 'linear', delay: (more && more.delay || 0) * k, fill: more && more.delay ? 'forwards' : 'both' });
      if (a) a.finished.then(() => e.remove(), () => e.remove()); else e.remove(); return e;
    }
    const jolt = (e, frames, ms) => { if (slip && e) run(e, frames.map(f => ({ translate: f })), ms, { fill: 'none', easing: 'ease-out' }); };
    const measure = () => { const b = box.getBoundingClientRect(); pos = {}; return id => { if (!pos[id]) { const c = o.card(id); if (!c) return null; const r = c.getBoundingClientRect(); pos[id] = { x: r.left + r.width / 2 - b.left, y: r.top + r.height / 2 - b.top, w: r.width, h: r.height, c, art: c.querySelector('.art') }; } return pos[id]; }; };
    const tint = side => `color:${o.color(side)}`, icon = id => root.Icons.svg(id, { size: 40, cls: 'lit' });
    const tag = (at, text, cls) => fly(`<b class="${cls || ''}">${text}</b>`, 90, 26, [[at.x, at.y + 4, 0, 0.7, 0], [at.x, at.y - 12, 0, 1.15], [at.x, at.y - 16, 0, 1], [at.x, at.y - 18, 0, 1], [at.x, at.y - 24, 0, 1, 0]], 760);
    const boom = (x, y, size2, late) => fly('boom', size2, size2, [[x, y, 0, 0.35, 1], [x, y, 0.25, 1, 1], [x, y, 0.35, 1.12, 0]], 340, { delay: late });

    /* each way of attacking: starts the movement and says how many milliseconds until it lands */
    const ATTACK = {
      // steps out, fires a burst
      rifle(a, s, z, up, ang) { jolt(a.art, ['0 0', `0 ${up * 7}px`, `0 ${up * 4}px`, '0 0'], 240); fly('shots', 10, 46, [[s.x, s.y, ang, 0.5, 1], [z.x, z.y, ang, 1, 1]], 200); return 200; },
      // the rocket gathers speed and leaves a trail of smoke
      rocket(a, s, z, up, ang, h, side) {
        const D = Math.hypot(z.x - s.x, z.y - s.y), ease = 'cubic-bezier(.5,.05,.9,.6)'; jolt(a.art, ['0 0', `0 ${-up * 8}px`, '0 0'], 260); fly('dust', 40, 40, [[s.x, s.y, 0, 0.4, 0.9], [s.x, s.y - up * 14, 0, 1.2, 0]], 380);
        const y = s.y - D / 2, foot = 'transform-origin:50% 100%;'; // turned and stretched from the launcher
        fly('<u></u>', 7, D, [[s.x, y, ang, 1, 0.75, 0], [s.x, y, ang, 1, 0.75, 1]], 340, { easing: ease, css: foot }); fly('<u></u>', 7, D, [[s.x, y, ang, 1, 0.75], [s.x, y, ang, 2, 0, 1]], 260, { delay: 340, css: foot });
        fly(icon('RKT'), 34, 34, [[s.x, s.y, ang - Math.PI / 4, 0.8, 1], [z.x, z.y, ang - Math.PI / 4, 1, 1]], 340, { easing: ease, css: tint(side) }); return 340;
      },
      // rolls forward, then a flat fast shot that throws it back
      cannon(a, s, z, up, ang) { jolt(a.c, ['0 0', `0 ${up * 13}px`, `0 ${up * 3}px`, '0 0'], 460); fly('slug', 14, 26, [[s.x, s.y + up * 12, ang, 1, 1], [z.x, z.y, ang, 1, 1]], 140, { delay: 130 }); boom(s.x, s.y + up * 12, 34, 120); return 270; },
      // high and slow: the shell grows as it rises towards you, and shrinks as it comes down
      shell(a, s, z, up) { jolt(a.art, ['0 0', `0 ${-up * 9}px`, '0 0'], 340); fly('dust', 44, 44, [[s.x, s.y, 0, 0.4, 0.9], [s.x, s.y + up * 16, 0, 1.2, 0]], 360); const bow = (z.x < s.x ? -1 : 1) * 26, at = [0, 0.25, 0.5, 0.75, 1]; fly('ball', 18, 18, at.map(t => [s.x + (z.x - s.x) * t + bow * 4 * t * (1 - t), s.y + (z.y - s.y) * t, 0, 0.8 + 2 * 4 * t * (1 - t) * 0.5, 1]), 460); return 460; },
      // the plane itself leaves, crosses the target, lets go of a bomb and flies on
      bomb(a, s, z, up, ang, h, side, again) {
        const D = Math.hypot(z.x - s.x, z.y - s.y) || 1, more = 1 + 260 / D, ms = 330 * more, ex = s.x + (z.x - s.x) * more, ey = s.y + (z.y - s.y) * more;
        if (!again) { if (a.art) run(a.art, [{ opacity: 0.15 }, { opacity: 0.15, offset: 0.8 }, { opacity: 1 }], 760, { fill: 'none' }); fly(icon('AIR'), 58, 58, [[s.x, s.y, ang, 0.8, 1], [z.x, z.y, ang, 1.35, 1], [ex, ey, ang, 1.5, 0]], ms, { css: tint(side) }); }
        fly('ball', 16, 16, [[z.x, z.y - up * 40, 0, 1.7, 1], [z.x, z.y, 0, 0.6, 1]], 130, { delay: 270 + (again ? 90 : 0) }); return again ? 490 : 400;
      },
      // jumps off its own card and comes down on the enemy under a canopy
      drop(a, s, z, up, ang, h, side) { if (a.art) run(a.art, [{ opacity: 1 }, { opacity: 0.15, offset: 0.2 }, { opacity: 0.15, offset: 0.8 }, { opacity: 1 }], 700, { fill: 'none' }); fly(icon('PAR'), 46, 46, [[s.x, s.y, 0, 0.8, 1], [s.x + (z.x - s.x) * 0.55, Math.min(s.y, z.y) - 34, -0.22, 1.35, 1], [z.x - 6, z.y - 30, 0.16, 1.15, 1], [z.x, z.y - 4, 0, 0.9, 1]], 440, { css: tint(side) }); return 440; }
    };
    const SIZE = { rifle: 42, rocket: 74, cannon: 62, shell: 84, bomb: 84, drop: 54 };

    function land2(h, z, end, way, side, onHit, seen2) {
      if (!h.hit) { fly('dust', 26, 26, [[end.x, end.y, 0, 0.5, 0.9], [end.x, end.y - 8, 0, 1.1, 0]], 300); return; }
      if (h.soaked) { fly('shield', 52, 52, [[z.x, z.y, 0, 0.5, 1], [z.x, z.y, 0, 1.15, 1], [z.x, z.y, 0, 1.05, 1], [z.x, z.y, 0, 1.3, 0]], 560); tag(z, 'Armour'); if (seen2.n++ < 2) say('hit', { rate: 1.7, gain: 0.8 }); onHit(h); return; }
      const push = side === 'atk' ? -1 : 1; boom(end.x, end.y, SIZE[way]); if (way === 'shell' || way === 'bomb') fly('ring', 90, 90, [[z.x, z.y, 0, 0.3, 1], [z.x, z.y, 0, 1.25, 0]], 420);
      jolt(z.c, ['0 0', `-3px ${push * 6}px`, `3px ${-push * 2}px`, '0 0'], 260); tag(z, '−' + (h.dmg || 1), h.dead ? 'out' : ''); if (seen2.n++ < 2) say('hit'); feel('hit'); onHit(h);
    }
    return {
      enter(ids) {
        if (calm() || !slip) return;
        ids.forEach((id, i) => { const c = o.card(id), up = o.side(id) === 'atk' ? 1 : -1, way = wayOf(o.unit(id)); if (!c) return;
          const from = { drop: ['-10px -220px', '8px -90px'], bomb: [`0 ${up * 260}px`, `0 ${-up * 10}px`], cannon: ['-130% 0', '6px 0'], shell: ['130% 0', '-4px 0'], rocket: [`0 ${up * 90}px`, `0 ${up * 20}px`], rifle: [`0 ${up * 60}px`, `0 ${up * 10}px`] }[way];
          run(c, [{ translate: from[0], opacity: 0 }, { translate: from[1], opacity: 1, offset: 0.7 }, { translate: '0 0', opacity: 1 }], 620, { easing: 'cubic-bezier(.2,.7,.3,1)', delay: i * 45, fill: 'backwards' }); });
      },
      async volley(hits, speed, onHit) {
        k = speed || 1; const at = measure(), plan = [], n = hits.length, gap = n > 1 ? Math.min(110, 260 / (n - 1)) : 0, guns = [], seen2 = { n: 0 }, drawn2 = {};
        const still2 = calm(); if (still2) layer.textContent = '';
        const put = (w, hh, x, y, turn3, html) => { const q = doc.createElement('i'); q.innerHTML = html; q.style.cssText = `width:${w}px;height:${hh}px;margin:${-hh / 2}px 0 0 ${-w / 2}px;transform:translate(${x}px,${y}px) rotate(${turn3}rad)`; layer.appendChild(q); };
        hits.forEach((h, i) => {
          const a = at(h.by), z = at(h.target); if (!a || !z) { plan.push([0, () => onHit(h)]); return; }
          const side = o.side(h.by), up = side === 'atk' ? -1 : 1, way = wayOf(o.unit(h.by)), aside = (i % 2 ? 1 : -1) * (z.w / 2 + 4), s = { x: a.x - (a.w > 80 ? 26 : 0), y: a.y + up * 14 }, e = h.hit ? { x: z.x + (i % 3 - 1) * 7, y: z.y - 6 } : { x: z.x + aside, y: z.y + up * 8 };
          const fire = () => { const g = root.Sound && root.Sound.fire(o.unit(h.by)); if (g && !guns.includes(g) && guns.length < 3) { guns.push(g); say(g, { gain: 1 - guns.length * 0.12, pan: clamp((a.x / (box.clientWidth || 360) - 0.5) * 1.2, -0.6, 0.6) }); } };
          if (still2) { plan.push([0, () => { fire(); if (h.hit) { const D = Math.hypot(e.x - s.x, e.y - s.y); put(5, D, (s.x + e.x) / 2, (s.y + e.y) / 2, Math.atan2(e.x - s.x, s.y - e.y), '<u></u>'); put(90, 26, z.x, z.y - 14, 0, `<b class="${h.dead ? 'out' : ''}">${h.soaked ? 'Armour' : '−' + (h.dmg || 1)}</b>`); } onHit(h); }]); return; }   // nothing moves: a line from who fired to who was hit
          const key = h.by + '>' + h.target, again = drawn2[key]; drawn2[key] = 1;
          plan.push([i * gap, () => { fire(); const ms = ATTACK[way](a, s, e, up, Math.atan2(e.x - s.x, s.y - e.y), h, side, again); plan.push([i * gap + ms, () => land2(h, z, e, way, side, onHit, seen2)]); }]);
        });
        let now = 0; while (plan.length) { plan.sort((p, q) => p[0] - q[0]); const [t, f] = plan.shift(); if (t > now) { await o.hold((t - now) * k); now = t; } if (o.off()) break; f(); }
        return now * k;
      },
      fall(ids) { if (!ids.length) return; const at = measure(); say('lost'); feel('loss'); if (!calm()) ids.forEach(id => { const z = at(id); if (z) [[-20, 6], [18, 0]].forEach(([x, y], i) => fly('dust', 60, 60, [[z.x + x, z.y + y, 0, 0.5, 0.9], [z.x + x * 1.5, z.y + y - 20, 0, 1.4, 0]], 480 + i * 60)); }); },
      pause(on) { held = on; anims.forEach(a => { try { on ? a.pause() : a.play(); } catch (e) { /* over already */ } }); },
      clear() { [...anims].forEach(a => { try { a.cancel(); } catch (e) { /* over already */ } }); anims.clear(); layer.textContent = ''; }
    };
  }

  /* ---------- a capital changes hands: the whole screen, for a moment ----------
     Feel.moment(host, {won, from, to: css colours, ink: colour of the star on "to", title, text, have, all, button}) -> Promise, resolves with a tap or by itself */
  function moment(host, o) {
    const pic2 = root.Icons.svg('capital', { size: 96 }), coin = (cls, c, i) => `<span class="coin ${cls}" style="background:${c};color:${i || '#fff'}">${pic2}</span>`, d = doc.createElement('div');
    d.className = `moment ${o.won ? 'won' : 'lost'}${calm() ? ' still' : ''}`; d.setAttribute('role', 'alertdialog'); d.setAttribute('aria-label', o.title); d.style.setProperty('--to', o.to);
    let rays = ''; for (let i = 0; i < 12; i++) rays += `<path d="M100 100 92.500 0h15z" transform="rotate(${i * 30} 100 100)"/>`;
    d.innerHTML = `<div class="show">${o.won ? `<svg class="rays" viewBox="0 0 200 200" aria-hidden="true">${rays}</svg>` : ''}${coin('new', o.to, o.ink)}${o.won ? coin('old', o.from, o.fromInk) : coin('old l', o.from, o.fromInk) + coin('old r', o.from, o.fromInk)}</div>
      <h2>${o.title}</h2><p>${o.text}</p><div class="tally" aria-label="${o.have} of ${o.all} capitals">${Array.from({ length: o.all }, (_, i) => `<span class="${i < o.have ? 'on' : ''}${o.won && i === o.have - 1 ? ' fresh' : ''}">${root.Icons.svg('capital', { size: 26 })}</span>`).join('')}<b>${o.have} of ${o.all} capitals</b></div><button class="btn">${o.button || 'Go on'}</button>`;
    host.appendChild(d); say(o.won ? 'capital' : 'loss'); feel(o.won ? 'capital' : 'warning');
    const t0 = Date.now(), b = d.querySelector('button'); b.focus({ preventScroll: true });
    return new Promise(ok => { let over = false; const close = () => { if (over) return; over = true; clearTimeout(t); d.classList.add('gone'); setTimeout(() => d.remove(), calm() ? 0 : 180); ok(); }, t = setTimeout(close, o.won ? 5000 : 10000); d.addEventListener('click', e => { e.stopPropagation(); if (Date.now() - t0 > 450) close(); }); });
  }

  /* ---------- sound and vibration ---------- */
  const say = (name, o) => (root.Sound ? root.Sound.play(name, o) : false);
  const PULSE = { hit: 14, loss: [24, 30, 40], capture: [18, 40, 30], capital: [30, 50, 30, 50, 80], promotion: [10, 40, 16], dice: 10, warning: [40, 60, 40], turn: 20, buy: 8 };
  let felt = 0;
  function feel(name) { // Android browsers only; iPhones have no vibration for web pages
    const n = root.navigator, t = Date.now(); if (!buzz || !PULSE[name] || !n || !n.vibrate || doc.hidden || t - felt < 90 || (n.userActivation && !n.userActivation.hasBeenActive)) return false;
    felt = t; try { return n.vibrate(PULSE[name]); } catch (e) { return false; }
  }

  /* ---------- engine events ---------- */
  const seen = {}, shown = {};  // troop id -> unit id; troop id -> time its loss was already shown
  const unitOf = id => { const k = seen[id] || set.unit(id), T = set.troops; return (T && T.units && T.units.find(u => u.id === k)) || null; };
  function play(ev, el, o) {
    o = o || {}; if (typeof ev === 'string') ev = { type: ev }; if (!ev) return Promise.resolve();
    const type = ev.type || (ev.roll != null ? 'shot' : ''), mine = set.me == null || ev.player == null || ev.player === set.me, loud = o.gain == null ? (mine ? 1 : 0.5) : o.gain;
    const s = (n, g) => { if (!o.silent && n) say(n, { gain: g == null ? loud : g }); }, at = (id, what) => el || (id != null && set.find(id, what)) || null;
    const show = (name, e, x) => (e && !o.still && fx[name] ? fx[name](e, Object.assign({ color: o.color || set.color(ev.player), mark: o.mark, delay: o.delay }, x)) : Promise.resolve());
    if (ev.troop && typeof ev.troop === 'object') seen[ev.troop.id] = ev.troop.unit; else if (ev.troop && ev.unit) seen[ev.troop] = ev.unit;
    const first = () => unitOf((ev.troops || ev.units || [])[0]);
    switch (type) {
      case 'tap': s('tap'); return Promise.resolve();
      case 'buy': s('buy'); if (mine) feel('buy'); return show('drop', at(ev.at, 'land'));
      case 'trade': s('income'); return Promise.resolve();
      case 'move': if (!ev.hidden || mine) s(root.Sound && root.Sound.move(first())); return show('drop', el || set.find(ev.to, 'land'));
      case 'retreat': s(root.Sound && root.Sound.move(first()), loud * 0.7); return Promise.resolve();
      case 'battle': (ev.attackers || []).concat(ev.defenders || []).forEach(t => { if (t && t.id) seen[t.id] = t.unit; }); return Promise.resolve();
      case 'round': return round(ev, el, o);
      case 'shot': case 'hit': case 'miss': {
        const e = at(ev.target, 'troop'), ok = type === 'hit' || (type === 'shot' && ev.hit);
        if (!ok) { s('miss'); return show('miss', e); }
        if (ev.dead) { shown[ev.target] = Date.now(); s('lost'); feel('loss'); return show('loss', e); }
        s('hit'); feel('hit'); return show('hit', e);
      }
      case 'death': { const id = ev.troop && ev.troop.id || ev.troop; if (shown[id] && Date.now() - shown[id] < 8000) { delete shown[id]; return Promise.resolve(); } s('lost'); if (mine) feel('loss'); return show('loss', at(id, 'troop') || set.find(ev.at, 'land')); }
      case 'promotion': s('promotion'); if (mine) feel('promotion'); return show('promotion', at(ev.troop, 'troop') || set.find(ev.at, 'land'), { rank: ev.rank });
      case 'capture': {
        const me = set.me != null && ev.enemy === set.me, name = ev.capital ? 'capital' : 'capture', T = set.map && set.map.territories, find = id => T && T.find(t => t.id === id), a = find(ev.from), b = find(ev.at), e = at(ev.at, 'land');
        if (me) { s('warning', 1); feel('warning'); } else { s(name, mine ? 1 : 0.5); if (mine) feel(name); }
        const bb = e && ev.capital && !b ? (e.tagName === 'path' ? e : e.querySelector('path') || e).getBBox() : null;
        return show('capture', e, { keep: o.keep || set.find(ev.at, 'badge'), capital: ev.capital, old: o.old || set.color(ev.enemy) || BARE, angle: a && b ? Math.atan2(b.cy - a.cy, b.cx - a.cx) : o.angle, cx: b ? b.cx : bb ? bb.x + bb.width / 2 : 0, cy: b ? b.cy : bb ? bb.y + bb.height / 2 : 0 });
      }
      case 'income': if (mine) s('income'); return Promise.resolve();
      case 'upkeep': if (mine && ((ev.hungry && ev.hungry.length) || (ev.dry && ev.dry.length) || ev.missingFood)) { s('warning'); feel('warning'); } return Promise.resolve();
      case 'reveal': s('warning', loud * 0.6); return show('alert', at(ev.troop, 'troop') || set.find(ev.at, 'land'), { mark: o.mark || WAX });
      case 'warning': s('warning', 1); feel('warning'); return show('alert', at(ev.at, 'land'));
      case 'turn': if (mine) { s('turn'); feel('turn'); return show('alert', el, { mark: o.mark || WAX }); } return Promise.resolve();
      case 'elimination': if (set.me != null && ev.player === set.me) s('loss', 1); return Promise.resolve();
      case 'win': case 'loss': s(type === 'loss' || !mine ? 'loss' : 'win', 1); feel(type === 'win' && mine ? 'capital' : 'loss'); return Promise.resolve();
      default: return Promise.resolve();                                    // phase, heal, digin and anything new: quiet, never an error
    }
  }
  // a whole battle round: at most three weapons, then every mark, but only a few of the sounds
  function round(ev, el, o) {
    const hits = ev.hits || [], guns = [], all = [], S = root.Sound; let n = 0;
    hits.forEach(h => { const g = S ? S.fire(unitOf(h.by)) : null; if (g && guns.indexOf(g) < 0 && guns.length < 3) guns.push(g); });
    if (!o.silent) guns.forEach((g, i) => setTimeout(() => say(g, { gain: 1 - guns.length * 0.12, pan: (i - (guns.length - 1) / 2) * 0.5 }), i * 130));
    const later = calm() ? 0 : 260;
    hits.forEach((h, i) => { const t = (typeof el === 'function' ? el(h.target) : null) || set.find(h.target, 'troop'); all.push(wait(later + Math.min(i * 55, 440)).then(() => play(h, t || (typeof el === 'function' ? null : el), { silent: o.silent || (!h.dead && n++ > 2), still: o.still, color: o.colorOf ? o.colorOf(h.target) : o.color }))); });
    return Promise.all(all).then(() => {});
  }

  // the canvas and the pencil grain are made while the page is idle, so the first effect does not stutter
  if (doc && root.addEventListener) { const prime = () => setTimeout(() => { try { make(); if (doc.body) { doc.body.appendChild(cv); size(); [WAX, GOLD, WARN].forEach(k => wax(cx, k)); smoke(); } } catch (e) { /* made on first use instead */ } }, 500); if (doc.readyState === 'complete') prime(); else root.addEventListener('load', prime); }

  root.Feel = {
    setup(o) { Object.keys(set).forEach(k => { if (o && o[k] !== undefined) set[k] = o[k]; }); },
    play(ev, el, o) { try { return play(ev, el, o); } catch (e) { root.Feel.error = String(e && e.stack || e); return Promise.resolve(); } }, // an effect must never stop the game
    dice, stage, moment, clear() { fxs.slice().forEach(end); },
    get calm() { return calm(); }, set calm(v) { calmPick = v == null ? null : !!v; save(); },
    get buzz() { return buzz; }, set buzz(v) { buzz = !!v; save(); if (!buzz && root.navigator.vibrate) root.navigator.vibrate(0); },
    get canBuzz() { return !!(root.navigator && root.navigator.vibrate); }, get busy() { return fxs.length; },
    error: null, _fx: fx, _stats: stats
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* sound.js - every sound of the game, made in code. Plain script: window.Sound. No files, no network.

   How it works: each recipe below is played once into an OfflineAudioContext, brought to its target
   loudness, and kept as a short buffer. In play, one voice = one buffer, so a phone has very little to do.

   Sound.play(name, {gain, pan, rate})  -> true if it started. Names: Sound.names
   Sound.fire(unit) / Sound.move(unit)  -> sound name for a troop from troops.json (SCHEMA P22): chosen by its
                                           "kind" (foot, vehicle, air; anything else counts as foot). An optional
                                           "sound" field wins: a weapon sound name such as "artillery", "rocket", "flak"
   Sound.bed(on)                        -> quiet looping map sound
   Sound.setVolume(0..1)  Sound.setMuted(bool)  Sound.volume  Sound.muted   (remembered)
   Sound.stopAll()                                                                                       */
(function (root) {
  'use strict';
  const KEY = 'wartable.sound', RATE = 44100, MAX = 6, CEIL = Math.pow(10, -3 / 20);
  const AC = root.AudioContext || root.webkitAudioContext;
  const OAC = root.OfflineAudioContext || root.webkitOfflineAudioContext;

  /* ---------- small synth kit used by the recipes ---------- */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function kit(ctx, seed, out) {
    const rnd = rng(seed), k = { ctx, rnd, out };
    const mkNoise = sec => {
      const b = ctx.createBuffer(1, Math.ceil(sec * ctx.sampleRate), ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
      return b;
    };
    const white = mkNoise(2.3);
    k.mkNoise = mkNoise;
    // struck envelope: up in a, dies away in d, always ends at true zero
    k.hit = (t, a, d, peak, to) => {
      const g = ctx.createGain(), p = g.gain;
      p.setValueAtTime(0, 0); p.setValueAtTime(0, t);
      p.linearRampToValueAtTime(peak, t + a);
      p.exponentialRampToValueAtTime(peak * 0.001, t + a + d);
      p.linearRampToValueAtTime(0, t + a + d + 0.004);
      g.connect(to || out); return g;
    };
    // held envelope: up in a, hold, down in r
    k.hold = (t, a, h, r, peak, to) => {
      const g = ctx.createGain(), p = g.gain;
      p.setValueAtTime(0, 0); p.setValueAtTime(0, t);
      p.linearRampToValueAtTime(peak, t + a); p.setValueAtTime(peak, t + a + h);
      p.setTargetAtTime(0, t + a + h, r / 4); p.setValueAtTime(0, t + a + h + r * 1.6);
      g.connect(to || out); return g;
    };
    k.gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to || out); return g; };
    k.filter = (type, f, q, to) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q == null ? 0.7 : q; n.connect(to || out); return n; };
    k.osc = (type, f, t, dur, to) => { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.connect(to); o.start(t); o.stop(t + dur); return o; };
    // struck tone sliding from f to f2
    k.tone = (t, type, f, f2, d, peak, to, a) => {
      a = a || 0.002;
      const o = k.osc(type, f, t, a + d + 0.02, k.hit(t, a, d, peak, to));
      if (f2 !== f) o.frequency.exponentialRampToValueAtTime(f2, t + a + d * 0.8);
      return o;
    };
    // struck noise through a filter sliding from f to f2
    k.puff = (t, type, f, f2, q, d, peak, to, a) => {
      a = a || 0.001;
      const n = ctx.createBufferSource(); n.buffer = white; n.loop = true;
      const fl = k.filter(type, f, q, k.hit(t, a, d, peak, to));
      if (f2 !== f) { fl.frequency.setValueAtTime(f, t); fl.frequency.exponentialRampToValueAtTime(f2, t + a + d); }
      n.connect(fl); n.start(t, rnd() * 2); n.stop(t + a + d + 0.02);
    };
    // struck metal: a few tones that do not fit one harmonic row
    k.metal = (t, f, ratios, d, peak, to) => ratios.forEach((r, i) => k.tone(t, 'sine', f * r, f * r, d / (1 + i * 0.45), peak / (1 + i * 0.6), to, 0.001));
    // soft horn: three slightly spread saws, opening and closing filter
    k.horn = (t, f, h, peak, a, r, to) => {
      const lp = k.filter('lowpass', f * 1.5, 0.5, k.hold(t, a, h, r, peak, to)), q = lp.frequency;
      q.setValueAtTime(f * 1.5, t); q.linearRampToValueAtTime(f * 5.5, t + a * 1.6); q.linearRampToValueAtTime(f * 2.6, t + a + h + r);
      [-6, 0, 7].forEach(c => { k.osc('sawtooth', f, t, a + h + r * 1.7, lp).detune.setValueAtTime(c, t); });
    };
    // snare stroke
    k.snare = (t, v, to) => { k.puff(t, 'bandpass', 2100, 1700, 0.6, 0.09, v, to); k.tone(t, 'triangle', 240, 170, 0.05, v * 0.6, to); };
    // kettle drum
    k.drum = (t, f, v, d, to) => { k.tone(t, 'sine', f * 1.35, f, d, v * 0.5, to); k.tone(t, 'triangle', f * 2.95, f * 2.7, d * 0.6, v * 0.5, to); k.tone(t, 'triangle', f * 5.3, f * 5, d * 0.35, v * 0.4, to); k.puff(t, 'bandpass', 1100, 700, 0.6, 0.08, v * 0.8, to); };
    // soft saturation: turns part of a deep boom into overtones that a phone speaker can play
    k.push = (amt, to) => {
      const w = ctx.createWaveShaper(), c = new Float32Array(1025);
      for (let i = 0; i < 1025; i++) c[i] = Math.tanh((i / 512 - 1) * amt) / Math.tanh(amt);
      w.curve = c; w.connect(to || out); return w;
    };
    // small outdoor echo; returns a node that feeds both the dry and the wet path
    k.space = (wet, len, to) => {
      const inn = ctx.createGain(), c = ctx.createConvolver(), g = k.gain(wet, to), b = ctx.createBuffer(1, Math.ceil(len * ctx.sampleRate), ctx.sampleRate), d = b.getChannelData(0);
      let lp = 0;
      for (let i = 0; i < d.length; i++) { const x = i / d.length; lp += (0.55 - 0.4 * x) * ((rnd() * 2 - 1) - lp); d[i] = lp * Math.pow(1 - x, 3); }
      c.buffer = b; inn.connect(to || out); inn.connect(c); c.connect(g);
      return inn;
    };
    return k;
  }

  /* ---------- recipes. len = seconds, level = target loudness (LUFS, loudest 0.4 s),
     prio = who gives way when 6 voices are in use, vary = small random change of speed each time ---------- */
  const R = {
    /* table sounds */
    tap: { len: 0.09, level: -27, prio: 1, make(k) {
      k.tone(0, 'sine', 1150, 880, 0.045, 0.6); k.tone(0, 'sine', 2350, 2100, 0.016, 0.22); k.puff(0, 'bandpass', 2600, 2200, 1, 0.012, 0.35);
    } },
    dice: { len: 0.75, level: -25, prio: 1, vary: 0.06, make(k) {
      [0, 0.06, 0.13, 0.19, 0.29, 0.37, 0.5, 0.58].forEach((t, i) => {
        const v = 0.9 - i * 0.07, f = 1500 + k.rnd() * 700;
        k.tone(t, 'sine', f, f * 0.85, 0.022, v * 0.5); k.puff(t, 'bandpass', 2200 + k.rnd() * 1500, 2000, 1.6, 0.018, v); k.tone(t, 'triangle', 420, 300, 0.03, v * 0.35);
      });
    } },
    buy: { len: 0.45, level: -23, prio: 2, make(k) { // rubber stamp, then a latch
      const p = k.push(2);
      k.puff(0, 'bandpass', 1000, 600, 0.6, 0.09, 0.8, p); k.tone(0, 'triangle', 330, 190, 0.1, 0.5, p); k.tone(0, 'triangle', 720, 560, 0.09, 0.45, p);
      k.puff(0.13, 'bandpass', 3000, 2600, 1.2, 0.035, 0.5, p); k.metal(0.13, 1370, [1, 1.52, 2.37], 0.22, 0.26, p);
    } },
    income: { len: 0.75, level: -23, prio: 2, make(k) { // a crate set down, loose coins on the table
      k.puff(0, 'lowpass', 900, 400, 0.7, 0.07, 0.6); k.tone(0, 'triangle', 260, 170, 0.08, 0.5);
      [[0.08, 1730], [0.15, 2210], [0.2, 1580], [0.31, 2480], [0.36, 1960]].forEach(([t, f], i) => { k.metal(t, f, [1, 1.47, 2.09, 2.56], 0.2, 0.2 - i * 0.018); k.puff(t, 'highpass', 4200, 4200, 0.7, 0.008, 0.25); });
    } },
    turn: { len: 1.1, level: -21, prio: 3, make(k) { // two knocks on the table, one soft open chord
      const s = k.space(0.35, 0.5);
      [0, 0.13].forEach(t => { k.tone(t, 'sine', 760, 600, 0.06, 0.5, s); k.tone(t, 'triangle', 330, 250, 0.06, 0.35, s); k.puff(t, 'bandpass', 1900, 1500, 1, 0.012, 0.35, s); });
      [440, 659.26, 987.77].forEach((f, i) => { k.tone(0.27, 'sine', f, f, 0.65, 0.3 - i * 0.07, s, 0.008); k.tone(0.27, 'triangle', f, f, 0.3, 0.1, s, 0.008); });
    } },
    warning: { len: 0.8, level: -22, prio: 4, make(k) { // field buzzer, three short pulses
      const bp = k.filter('bandpass', 1050, 0.8);
      [0, 0.17, 0.34].forEach((t, i) => { const g = k.hold(t, 0.008, i === 2 ? 0.16 : 0.07, 0.05, 0.6, bp); k.osc('sawtooth', 311, t, 0.4, g); k.osc('square', 329.6, t, 0.4, g); });
    } },

    /* moving */
    march: { len: 1.0, level: -23, prio: 2, vary: 0.05, make(k) { // four boot steps on gravel
      const p = k.push(2.4);
      [0, 0.235, 0.47, 0.705].forEach((t, i) => {
        const v = i % 2 ? 0.8 : 1, f = i % 2 ? 820 : 980;
        k.puff(t, 'bandpass', f, f * 0.7, 0.8, 0.09, v, p); k.tone(t, 'triangle', 230, 140, 0.07, v * 0.35, p);
        k.puff(t + 0.028, 'bandpass', 2700 + k.rnd() * 700, 1900, 0.8, 0.1, v * 0.5, p, 0.012);
      });
    } },
    drive: { len: 1.15, level: -23, prio: 2, vary: 0.05, make(k) { // engine pull and track clatter
      const am = k.gain(0.65, k.filter('bandpass', 620, 0.5, k.hold(0, 0.12, 0.45, 0.4, 0.55)));
      k.osc('square', 23, 0, 1.15, k.gain(0.35, am.gain)).frequency.linearRampToValueAtTime(31, 0.6);
      [93.5, 141, 283].forEach(f => k.osc('sawtooth', f, 0, 1.15, am).frequency.linearRampToValueAtTime(f * 1.35, 0.6));
      for (let t = 0.04, i = 0; t < 0.95; t += 0.068 - Math.min(0.018, i * 0.002), i++) {
        const v = 0.62 * Math.sin((t + 0.1) / 1.08 * Math.PI);
        k.puff(t, 'bandpass', 1350 + (i % 2) * 500, 1200, 2, 0.035, v); k.tone(t, 'triangle', 720 + (i % 3) * 90, 640, 0.03, v * 0.35);
      }
    } },

    /* weapons: "sound" in troops.json may name any of these */
    rifles: { len: 0.95, level: -21, prio: 2, vary: 0.07, make(k) {
      const s = k.push(2.2, k.space(0.5, 0.35));
      [0, 0.105, 0.19, 0.335, 0.42, 0.575].forEach(t => {
        const v = 0.65 + k.rnd() * 0.35;
        k.puff(t, 'highpass', 1500, 1100, 0.6, 0.03, v, s, 0.0005); k.puff(t, 'bandpass', 1000, 600, 0.7, 0.08, v * 0.8, s); k.tone(t, 'triangle', 460, 150, 0.035, v * 0.6, s);
      });
    } },
    tankgun: { len: 1.15, level: -20, prio: 3, vary: 0.05, make(k) {
      const p = k.push(2.2, k.space(0.45, 0.6));
      k.puff(0, 'highpass', 900, 700, 0.6, 0.028, 0.6, p, 0.0005); k.puff(0, 'bandpass', 1500, 420, 0.5, 0.36, 1, p); k.tone(0, 'sine', 230, 75, 0.36, 0.4, p); k.tone(0, 'triangle', 620, 210, 0.2, 0.5, p);
      k.metal(0.4, 640, [1, 1.63, 2.55, 3.57], 0.2, 0.09); k.puff(0.4, 'bandpass', 2300, 1800, 1.2, 0.025, 0.14); // empty case out
    } },
    artillery: { len: 1.7, level: -20, prio: 3, vary: 0.05, make(k) { // far thump, falling whistle, impact
      const p = k.push(2, k.space(0.5, 0.7));
      k.puff(0, 'lowpass', 800, 250, 0.7, 0.2, 0.4, p); k.tone(0, 'sine', 150, 60, 0.24, 0.42, p);
      const w = k.gain(0), q = w.gain; q.setValueAtTime(0, 0); q.setValueAtTime(0, 0.18); q.linearRampToValueAtTime(0.11, 0.6); q.linearRampToValueAtTime(0, 0.72);
      k.osc('sine', 1650, 0.18, 0.56, w).frequency.exponentialRampToValueAtTime(760, 0.72);
      k.puff(0.2, 'bandpass', 2300, 1000, 4, 0.2, 0.25, null, 0.35);
      k.puff(0.73, 'bandpass', 1700, 380, 0.45, 0.52, 1.1, p); k.tone(0.73, 'sine', 180, 55, 0.4, 0.45, p); k.puff(0.73, 'highpass', 1200, 900, 0.6, 0.03, 0.5, p, 0.0005);
      for (let i = 0; i < 9; i++) k.puff(0.86 + k.rnd() * 0.42, 'bandpass', 900 + k.rnd() * 1800, 800, 2, 0.03, 0.14 * k.rnd() + 0.04);
    } },
    rocket: { len: 1.25, level: -20, prio: 3, vary: 0.05, make(k) { // hiss away, short bang
      const p = k.push(1.8, k.space(0.4, 0.5));
      k.puff(0, 'bandpass', 520, 2600, 0.9, 0.5, 0.55, null, 0.05); k.puff(0, 'lowpass', 700, 300, 0.7, 0.2, 0.4, null, 0.01); k.tone(0, 'sawtooth', 210, 95, 0.3, 0.12, k.filter('lowpass', 900), 0.02);
      k.puff(0.52, 'bandpass', 2000, 500, 0.5, 0.34, 1, p); k.tone(0.52, 'sine', 210, 75, 0.28, 0.4, p); k.puff(0.52, 'highpass', 1400, 1000, 0.6, 0.025, 0.5, p, 0.0005);
    } },
    flak: { len: 0.95, level: -21, prio: 2, vary: 0.05, make(k) { // even, quick, metallic double barrel
      const s = k.push(2.2, k.space(0.35, 0.4));
      [0, 0.12, 0.24, 0.36, 0.48].forEach((t, i) => {
        k.puff(t, 'bandpass', 1500, 800, 0.9, 0.055, 0.8, s, 0.0005); k.tone(t, 'square', 300, 120, 0.06, 0.28, k.filter('lowpass', 1300, 0.6, s)); k.metal(t, i % 2 ? 1240 : 1110, [1, 1.58, 2.7], 0.07, 0.1, s);
      });
    } },
    aircraft: { len: 1.7, level: -21, prio: 3, vary: 0.05, make(k) { // comes, passes, goes: the pitch drops as it passes
      const N = 64, D = 1.65, bell = new Float32Array(N), pitch = new Float32Array(N), open = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const x = i / (N - 1) * D, u = (x - 0.72) / (x < 0.72 ? 0.3 : 0.36);
        bell[i] = i === 0 || i === N - 1 ? 0 : Math.exp(-u * u) * 0.8; pitch[i] = 1.13 - 0.26 / (1 + Math.exp(-(x - 0.72) * 11)); open[i] = 500 + 2600 * Math.exp(-u * u);
      }
      const g = k.gain(0, k.space(0.3, 0.4)); g.gain.setValueCurveAtTime(bell, 0, D);
      const lp = k.filter('lowpass', 500, 0.7, g); lp.frequency.setValueCurveAtTime(open, 0, D);
      const am = k.gain(0.72, lp); k.osc('triangle', 41, 0, D, k.gain(0.28, am.gain));
      [[118, 0.3], [177.6, 0.22], [236.8, 0.2], [355, 0.12]].forEach(([f, v]) => { const o = k.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueCurveAtTime(pitch.map(p => p * f), 0, D); o.connect(k.gain(v, am)); o.start(0); o.stop(D); });
      const n = k.ctx.createBufferSource(); n.buffer = k.mkNoise(D); n.connect(k.gain(0.55, k.filter('bandpass', 900, 0.6, g))); n.start(0);
    } },

    /* what a shot did */
    hit: { len: 0.32, level: -23, prio: 2, vary: 0.08, make(k) {
      const p = k.push(2.4);
      k.puff(0, 'bandpass', 1700, 900, 0.6, 0.08, 0.9, p, 0.0005); k.tone(0, 'triangle', 420, 170, 0.11, 0.5, p); k.metal(0, 655, [1, 1.61, 2.57], 0.2, 0.42, p);
    } },
    miss: { len: 0.32, level: -26, prio: 1, vary: 0.1, make(k) { // air only, no impact
      k.puff(0, 'bandpass', 3000, 850, 2.2, 0.2, 0.9, null, 0.035); k.tone(0.01, 'sine', 1750, 760, 0.16, 0.08, null, 0.03);
    } },
    lost: { len: 1.05, level: -21, prio: 3, vary: 0.03, make(k) { // muffled drum, sinking tone, rubble
      const s = k.space(0.35, 0.5);
      k.drum(0, 98, 0.6, 0.36, s);
      const lp = k.filter('lowpass', 1500, 0.6, s); k.tone(0.03, 'triangle', 523, 277, 0.65, 0.4, lp, 0.03); k.tone(0.03, 'sawtooth', 526, 276, 0.6, 0.2, lp, 0.03);
      for (let i = 0; i < 10; i++) k.puff(0.1 + 0.5 * Math.pow(k.rnd(), 1.3), 'bandpass', 600 + k.rnd() * 1400, 500, 1.6, 0.05, 0.14 + 0.26 * k.rnd(), s);
    } },

    /* map events. Chords and drums only, no tune, so nothing can recall a known theme */
    promotion: { len: 1.2, level: -21, prio: 3, make(k) { // medal pinned: clink, then one spread bell chord
      const s = k.space(0.3, 0.5);
      k.puff(0, 'bandpass', 3400, 2900, 1.2, 0.014, 0.4, s); k.metal(0, 1490, [1, 1.53, 2.41], 0.12, 0.14, s);
      [523.25, 698.46, 783.99, 1174.66].forEach((f, i) => { const t = 0.1 + i * 0.028; k.tone(t, 'sine', f, f, 0.75, 0.24, s, 0.004); k.tone(t, 'sine', f * 2.76, f * 2.76, 0.16, 0.05, s, 0.002); k.tone(t, 'triangle', f, f, 0.25, 0.1, s, 0.004); });
    } },
    capture: { len: 1.25, level: -20, prio: 4, make(k) { // drum ruff, flag pole in the ground, short horn fifth
      const s = k.space(0.35, 0.5);
      [0, 0.055, 0.105].forEach((t, i) => k.snare(t, 0.28 + i * 0.07, s)); k.snare(0.17, 0.75, s); k.drum(0.17, 98, 0.5, 0.3, s);
      [220, 293.66, 440].forEach((f, i) => k.horn(0.2, f, 0.24, 0.24 - i * 0.03, 0.03, 0.4, s));
    } },
    capital: { len: 2.6, level: -20, prio: 5, make(k) { // the same family as capture, larger and slower
      const s = k.space(0.45, 0.9);
      [0, 0.24].forEach((t, i) => k.drum(t, i ? 73.4 : 98, 0.8, 0.45, s));
      for (let i = 0; i < 12; i++) k.snare(0.3 + i * 0.05, 0.08 + i * 0.022, s);
      k.drum(0.92, 73.4, 0.95, 0.7, s); k.snare(0.92, 0.6, s); k.metal(0.92, 523, [1, 1.41, 2.09, 2.83, 3.9], 0.9, 0.07, s);
      [146.83, 220, 293.66, 369.99, 440].forEach((f, i) => k.horn(0.92, f, 0.65, 0.24 - i * 0.022, 0.06, 0.6, s));
    } },
    win: { len: 3.6, level: -20, prio: 6, make(k) { // two broad chords that share their top note
      const s = k.space(0.5, 1.1);
      k.drum(0, 65.4, 0.8, 0.6, s); [130.81, 196, 293.66, 329.63, 587.33].forEach((f, i) => k.horn(0, f, 0.75, 0.21 - i * 0.022, 0.09, 0.35, s));
      for (let i = 0; i < 9; i++) k.snare(0.62 + i * 0.055, 0.07 + i * 0.025, s);
      k.drum(1.12, 73.4, 1, 0.8, s); k.snare(1.12, 0.6, s); k.metal(1.12, 587.3, [1, 1.41, 2.09, 2.83, 3.9], 1.2, 0.07, s);
      [146.83, 220, 293.66, 369.99, 440, 587.33].forEach((f, i) => k.horn(1.12, f, 1.05, 0.22 - i * 0.02, 0.08, 0.8, s));
      k.drum(1.5, 73.4, 0.5, 0.5, s); k.drum(1.75, 73.4, 0.6, 0.7, s);
    } },
    loss: { len: 3.4, level: -21, prio: 6, make(k) { // slow drum, one dark chord that sinks and closes
      const s = k.space(0.5, 1.1);
      [0, 0.75, 1.5].forEach((t, i) => k.drum(t, 73.4, 0.75 - i * 0.14, 0.6, s));
      const lp = k.filter('lowpass', 1300, 0.5, k.hold(0.1, 0.25, 1.1, 1.1, 0.5, s)); lp.frequency.setValueAtTime(1300, 0.3); lp.frequency.exponentialRampToValueAtTime(420, 2.6);
      [146.83, 220, 233.08, 349.23].forEach((f, i) => { const o = k.osc('sawtooth', f, 0.1, 3.1, lp); o.detune.setValueAtTime(i * 3 - 4, 0.1); o.frequency.setValueAtTime(f, 0.9); o.frequency.exponentialRampToValueAtTime(f * 0.89, 2.4); });
    } },

    /* map bed: wind over a wide field, a held low fifth, guns very far away. 20 s, joins its own start */
    bed: { len: 20, level: -39, prio: 99, loop: 4, rate: 22050, make(k) {
      const L = 24;
      [[7.3, 430, 0.9, 0.5, 0.071, 170], [5.9, 1250, 0.7, 0.13, 0.113, 420]].forEach(([sec, f, q, v, lf, span], i) => {
        const n = k.ctx.createBufferSource(); n.buffer = k.mkNoise(sec); n.loop = true;
        const g = k.gain(v), bp = k.filter('bandpass', f, q, g); n.connect(bp); n.start(0);
        k.osc('sine', lf, 0, L, k.gain(span, bp.frequency)); k.osc('sine', lf * 1.7 + i * 0.03, 0, L, k.gain(v * 0.35, g.gain));
      });
      const lp = k.filter('lowpass', 750, 0.5);
      [[110, 0.05, 0.09], [164.81, 0.045, 0.067], [220, 0.035, 0.12], [329.63, 0.022, 0.081], [440.6, 0.012, 0.053]].forEach(([f, v, lf]) => {
        const g = k.gain(v, lp); k.osc('triangle', f, 0, L, g); k.osc('triangle', f * 1.0021, 0, L, g); k.osc('sine', lf, 0, L, k.gain(v * 0.6, g.gain));
      });
      const s = k.space(0.9, 1.6, k.filter('lowpass', 620, 0.6));
      [[5.4, 0.2], [5.95, 0.13], [13.1, 0.16], [16.6, 0.2], [16.95, 0.12]].forEach(([t, v]) => { k.puff(t, 'lowpass', 500, 160, 0.6, 0.5, v, s, 0.012); k.tone(t, 'triangle', 120, 62, 0.4, v * 0.8, s, 0.01); });
    } }
  };

  /* ---------- loudness (ITU-R BS.1770 weighting, loudest 0.4 s) ---------- */
  function biquad(x, b0, b1, b2, a1, a2) {
    const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
    return y;
  }
  function kWeight(x, fs) {
    let K = Math.tan(Math.PI * 1681.974450955533 / fs), Q = 0.7071752369554196; const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416); let a = 1 + K / Q + K * K;
    const y = biquad(x, (Vh + Vb * K / Q + K * K) / a, 2 * (K * K - Vh) / a, (Vh - Vb * K / Q + K * K) / a, 2 * (K * K - 1) / a, (1 - K / Q + K * K) / a);
    K = Math.tan(Math.PI * 38.13547087602444 / fs); Q = 0.5003270373238773; a = 1 + K / Q + K * K;
    return biquad(y, 1, -2, 1, 2 * (K * K - 1) / a, (1 - K / Q + K * K) / a);
  }
  // a phone speaker plays little below about 500 Hz: a plain 12 dB per octave cut there
  function phoneCut(x, fs) { const w = 2 * Math.PI * 500 / fs, c = Math.cos(w), al = Math.sin(w) / 1.4142, a = 1 + al; return biquad(x, (1 + c) / 2 / a, -(1 + c) / a, (1 + c) / 2 / a, -2 * c / a, (1 - al) / a); }
  function loudest(x, fs) {
    const y = kWeight(x, fs), n = Math.round(fs * 0.4), hop = Math.round(fs * 0.02), c = new Float64Array(y.length + 1); let best = 0, sum = 0;
    for (let i = 0; i < y.length; i++) { sum += y[i] * y[i]; c[i + 1] = sum; }
    for (let i = 0; i === 0 || i + n <= y.length; i += hop) best = Math.max(best, c[Math.min(y.length, i + n)] - c[i]);
    return -0.691 + 10 * Math.log10(best / n + 1e-12);
  }
  function measure(buf) {
    const x = buf.getChannelData(0), fs = buf.sampleRate; let pk = 0;
    for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > pk) pk = v; }
    return { seconds: x.length / fs, peak: 20 * Math.log10(pk + 1e-9), full: loudest(x, fs), phone: loudest(phoneCut(x, fs), fs) };
  }

  /* ---------- render once, keep the buffer ---------- */
  const bufs = {}, jobs = {};
  function finish(name, buf) {
    const r = R[name], fs = buf.sampleRate; let x = buf.getChannelData(0);
    if (r.loop) { // lay the extra tail over the start, equal power, so the loop has no seam
      const n = Math.round(r.len * fs), f = Math.round(r.loop * fs), b = new OAC(1, n, fs).createBuffer(1, n, fs), o = b.getChannelData(0);
      for (let i = 0; i < n; i++) { const u = i / f * Math.PI / 2; o[i] = i < f ? x[i] * Math.sin(u) + x[n + i] * Math.cos(u) : x[i]; }
      buf = b; x = o;
    } else { const f = Math.round(0.012 * fs); for (let i = 0; i < f; i++) x[x.length - 1 - i] *= i / f; }
    // level half by the full sound, half by what a phone speaker keeps; the full sound stays within
    // 1.5 dB of the target, for headphones; never above the peak ceiling
    const m = measure(buf), up = Math.min(r.level - (m.full + m.phone) / 2, r.level + 1.5 - m.full), g = Math.min(Math.pow(10, up / 20), CEIL / Math.pow(10, m.peak / 20));
    for (let i = 0; i < x.length; i++) x[i] *= g;
    return buf;
  }
  function render(name) {
    if (bufs[name]) return Promise.resolve(bufs[name]);
    if (jobs[name]) return jobs[name];
    if (!OAC || !R[name]) return Promise.resolve(null);
    return (jobs[name] = new Promise((ok, no) => {
      const r = R[name], sec = r.len + (r.loop || 0); let c, fs = r.rate || RATE;
      try { c = new OAC(1, Math.ceil(sec * fs), fs); } catch (e) { fs = RATE; c = new OAC(1, Math.ceil(sec * fs), fs); }
      let seed = 7; for (const ch of name) seed = seed * 31 + ch.charCodeAt(0);
      r.make(kit(c, seed, c.destination));
      c.oncomplete = e => ok(e.renderedBuffer);
      const p = c.startRendering(); if (p && p.catch) p.catch(no);
    }).then(b => (bufs[name] = finish(name, b))).catch(e => { Sound.error = name + ': ' + e.message; return null; }));
  }
  // small ones first, one at a time, with a pause between so the page stays smooth
  function warm() {
    const list = ['tap', 'turn', 'buy', 'march', 'dice', 'hit', 'miss', ...Object.keys(R)]; let i = 0;
    const next = () => { if (i < list.length) render(list[i++]).then(() => setTimeout(next, 30)); };
    next();
  }

  /* ---------- live output ---------- */
  let ctx = null, inp = null, vol = null, touched = 0, wantBed = false, volume = 0.7, muted = false;
  const voices = [];
  try { const s = JSON.parse(root.localStorage.getItem(KEY)); if (s) { if (s.v >= 0 && s.v <= 1) volume = s.v; muted = !!s.m; } } catch (e) { /* private mode: keep defaults */ }
  const save = () => { try { root.localStorage.setItem(KEY, JSON.stringify({ v: volume, m: muted ? 1 : 0 })); } catch (e) { /* not remembered, still works */ } };
  const hidden = () => !!(root.document && root.document.hidden);
  const level = () => (muted ? 0 : volume * volume); // squared: the slider feels even to the ear

  // shared end of the chain, also used by the checks. One voice alone passes unchanged (it peaks at -3 dB, the
  // limiter starts there); many together are held down, and a soft edge keeps the sum below 0 dB
  function master(c) {
    const i = c.createGain(), cp = c.createDynamicsCompressor(), back = c.createGain(), v = c.createGain(), w = c.createWaveShaper(), n = 4097, k = new Float32Array(n);
    cp.threshold.value = -9; cp.knee.value = 0; cp.ratio.value = 20; cp.attack.value = 0.002; cp.release.value = 0.12;
    i.gain.value = 0.5; // -6 dB in; the browser itself adds (9 - 9/20) * 0.6 = 5.1 dB of make-up gain
    back.gain.value = Math.pow(10, (6.02 - 5.13) / 20) / 4;
    for (let j = 0; j < n; j++) { const x = ((j / (n - 1)) * 2 - 1) * 4, a = Math.abs(x); k[j] = Math.sign(x) * (a < 0.72 ? a : 0.72 + 0.17 * Math.tanh((a - 0.72) / 0.17)); }
    w.curve = k; i.connect(cp); cp.connect(back); back.connect(w); w.connect(v); v.connect(c.destination);
    return { inp: i, vol: v };
  }
  function wake() { // runs on a touch or key, the only moment a phone lets sound start
    touched = Date.now();
    if (!AC || muted || hidden()) return;
    if (!ctx) {
      try { if (root.navigator.audioSession) root.navigator.audioSession.type = 'ambient'; } catch (e) { /* newer iPhones only: lets the player's own music go on */ }
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { try { ctx = new AC(); } catch (e2) { return; } }
      const m = master(ctx); inp = m.inp; vol = m.vol; vol.gain.value = level();
    }
    if (ctx.state !== 'running') { const p = ctx.resume(); if (p && p.then) p.then(startBed, () => {}); } else startBed();
  }
  function stopVoice(v, fade) {
    const i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1);
    try { const t = ctx.currentTime; v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(v.g.gain.value, t); v.g.gain.linearRampToValueAtTime(0, t + fade); v.src.stop(t + fade + 0.01); } catch (e) { /* already over */ }
  }
  function start(name, o) {
    const r = R[name], now = ctx.currentTime, same = voices.filter(v => v.name === name); let delay = 0;
    if (r.loop) { if (same.length) return false; }
    else {
      if (same.some(v => now - v.t < 0.05)) return false;                 // two at the same instant only add volume
      if (same.length >= 2) { stopVoice(same[0], 0.01); delay = 0.02; }
    }
    if (voices.length >= MAX) {
      const v = voices.reduce((a, b) => (b.prio < a.prio || (b.prio === a.prio && b.t < a.t) ? b : a));
      if (v.prio > r.prio) return false;                                  // all six matter more
      stopVoice(v, 0.01); delay = 0.02;
    }
    const src = ctx.createBufferSource(), g = ctx.createGain(); src.buffer = bufs[name]; src.loop = !!r.loop;
    src.playbackRate.value = (o.rate || 1) * (r.vary ? 1 + (Math.random() * 2 - 1) * r.vary : 1);
    const peak = Math.max(0, Math.min(1, o.gain == null ? 1 : o.gain));   // quieter is allowed, louder is not
    if (r.loop) { g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(peak, now + 2.5); } else g.gain.value = peak;
    src.connect(g);
    if (o.pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-0.6, Math.min(0.6, o.pan)); g.connect(p); p.connect(inp); } else g.connect(inp);
    const v = { name, src, g, prio: r.prio, t: now }; voices.push(v);
    src.onended = () => { const i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1); try { g.disconnect(); } catch (e) { /* gone */ } };
    src.start(now + delay); return true;
  }
  function play(name, o) {
    if (!R[name] || name === 'bed' || muted || !ctx || hidden()) return false;
    if (ctx.state !== 'running' && Date.now() - touched > 400) return false; // never pile up sounds for later
    if (bufs[name]) return start(name, o || {});
    const asked = Date.now(); render(name).then(b => { if (b && !muted && !hidden() && Date.now() - asked < 200) start(name, o || {}); });
    return true;
  }
  const bedOk = () => wantBed && ctx && !muted && !hidden();
  function startBed() { if (bedOk()) render('bed').then(b => { if (b && bedOk()) start('bed', {}); }); }
  function stopAll() { voices.slice().forEach(v => stopVoice(v, 0.02)); }
  function onHide() { if (!ctx) return; stopAll(); if (ctx.state === 'running') ctx.suspend(); }
  function onShow() { if (!ctx || muted || hidden()) return; const p = ctx.resume(); if (p && p.then) p.then(startBed, () => {}); }

  const FIRE = { foot: 'rifles', vehicle: 'tankgun', air: 'aircraft' }, MOVE = { foot: 'march', vehicle: 'drive', air: 'aircraft' };
  const Sound = {
    names: Object.keys(R), play, stopAll,
    bed(on) { wantBed = !!on; if (on) startBed(); else voices.filter(v => v.name === 'bed').forEach(v => stopVoice(v, 0.6)); },
    fire(u) { u = u || {}; return R[u.sound] && u.sound !== 'bed' ? u.sound : FIRE[u.sound] || FIRE[u.kind] || FIRE.foot; },
    move(u) { u = u || {}; return MOVE[u.kind] || MOVE.foot; },
    get volume() { return volume; }, get muted() { return muted; }, get voices() { return voices.length; }, get ready() { return Object.keys(bufs).length; }, get state() { return ctx ? ctx.state : 'none'; },
    setVolume(v) { volume = Math.max(0, Math.min(1, +v || 0)); if (vol) vol.gain.setTargetAtTime(level(), ctx.currentTime, 0.02); save(); },
    setMuted(m) {
      muted = !!m; save(); if (vol) vol.gain.setTargetAtTime(level(), ctx.currentTime, 0.01);
      if (!muted) wake(); else if (ctx) { stopAll(); setTimeout(() => { if (muted && ctx.state === 'running') ctx.suspend(); }, 60); }
    },
    _render: render, _measure: measure, _master: master, _recipes: R
  };
  if (root.document && AC) {
    ['pointerup', 'touchend', 'click', 'keydown'].forEach(e => root.addEventListener(e, wake, { capture: true, passive: true }));
    root.document.addEventListener('visibilitychange', () => (hidden() ? onHide() : onShow()));
    root.addEventListener('pagehide', onHide); root.addEventListener('pageshow', onShow);
    if (root.document.readyState === 'complete') setTimeout(warm, 200); else root.addEventListener('load', () => setTimeout(warm, 200));
  }
  root.Sound = Sound;
  if (typeof module !== 'undefined' && module.exports) module.exports = Sound;
})(typeof window !== 'undefined' ? window : globalThis);

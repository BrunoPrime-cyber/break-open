/* ui.js - the war table: map, sheets, battle replay. Needs icons.js, feel.js (what moves in a battle) and style.css. No framework, no network.

   Every part is a function that takes data and callbacks and knows nothing about the engine:
     WarUI.mount(root, {map, troops, rules, me, cb})  -> ui
       ui.update(state, legal)        draw a new state
       ui.battle(info)                replay a finished fight (shape: see BATTLE REPLAY), resolves when the player closes it
       ui.toast(text, {label, run})   one line, with an optional button
       ui.open(territoryId) / ui.openBuy(at) / ui.openOrder(from,to) / ui.openGuide() / ui.openTrade() / ui.close()
     cb = { act(action), odds(from,to,unitIds,kind) -> 0..1, endTurn(), hurry() }
     WarUI.connect(root, Engine, state, opts)  wires all of that to engine/engine.js.
   If the engine names a state field differently, change READ below and nothing else. */
(function (root) {
  'use strict';
  const Icons = root.Icons;
  const RES = ['food', 'steel', 'oil', 'money'];
  const RES_NAME = { food: 'Food', steel: 'Steel', oil: 'Oil', money: 'Money' };
  /* Tested for red-green and blue-yellow colour blindness; each also has a shape and a border pattern. */
  const PALETTE = ['#1F55A5', '#C2402A', '#E3AE2B', '#B77BB0', '#33393D', '#7FA65A'];
  const DASH = ['', '9 6', '2 5', '18 4 3 4', '4 9', '14 9'];

  /* ---------- the only place that knows field names of the state ---------- */
  const READ = {
    players: s => s.players,
    current: s => first(s.current, s.player, s.turn && s.turn.player, 0),
    round: s => first(s.round, s.turnNo, typeof s.turn === 'number' ? s.turn : undefined, 1),
    land: (s, id) => s.territories[id],
    res: (s, p) => { const q = s.players[p]; return q.res || q.resources || q.bank || {}; }
  };
  function first() { for (const v of arguments) if (v !== undefined && v !== null) return v; }

  /* ---------- small helpers ---------- */
  const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const calm = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  /* the chance is a sample, so it never claims to be certain; free land is the exception and says so in words */
  const pct = v => v === FREE ? 'Free' : v < .01 ? '<1%' : v > .99 ? '>99%' : Math.round(v * 100) + '%';
  const FREE = 1.5;
  const count = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const rgb = h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16));
  const hex = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { a = rgb(a); b = rgb(b); return hex(a.map((v, i) => v * (1 - t) + b[i] * t)); };
  const lum = h => { const c = rgb(h).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
  const inkOn = h => lum(h) > .2 ? '#16242B' : '#FFFFFF';
  const el = (cls, html, tag) => { const d = document.createElement(tag || 'div'); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; };

  /* ---------- look-ups shared by all parts ---------- */
  function makeBook(o) {
    const units = {}; o.troops.units.forEach((u, i) => { units[u.id] = u; u._i = u.base ? units[u.base]._i + .5 : i; });
    const lands = {}; o.map.territories.forEach(t => { lands[t.id] = t; });
    const book = {
      map: o.map, troops: o.troops, rules: o.rules || {}, me: o.me || 0, units, lands, state: null, legal: null,
      stack: o.troops.stack || 6,
      unit: id => units[id] || { id, name: id, hp: 1, cost: {}, hit: {}, bestAt: '', weakness: '' },
      color: p => p == null ? '#A9AF9B' : (READ.players(book.state)[p].color || PALETTE[p % PALETTE.length]),
      name: p => p == null ? 'Nobody' : p === book.me ? 'You' : READ.players(book.state)[p].name,
      vars: p => { const c = book.color(p); return `--pc:${c};--pi:${inkOn(c)};--pd:${mix(c, '#101A20', .42)}`; },
      land: id => READ.land(book.state, id) || { owner: null, troops: [] },
      /* armies (factions): what player p has instead of the common troops and prices. Without an army: the plain six. */
      army: p => (p == null ? null : (o.factions || []).find(f => f.id === (READ.players(book.state)[p] || {}).faction)) || null,
      base: id => (units[id] || {}).base || id,
      list: p => { const a = book.army(p); return o.troops.units.filter(u => !u.base).map(u => a && a.troop.base === u.id ? units[a.troop.id] : u); },
      price: u => { const c = Object.assign({}, book.unit(u).cost), more = ((book.army(book.me) || {}).cost || {})[u] || {}; for (const r in more) c[r] = (c[r] || 0) + more[r]; return c; },
      pays: (t, p) => { const most = ((book.army(p) || {}).rules || {}).landPays || 99, extra = t.capital && book.rules.capitalIncome || {}; return RES.reduce((s, r) => { s[r] = Math.min(most, t.income[r] || 0) + (extra[r] || 0); return s; }, {}); },
      cost: u => RES.map(r => [r, (book.unit(u).cost || {})[r] || 0]).filter(x => x[1]),
      costSum: u => book.cost(u).reduce((a, x) => a + x[1], 0) || 1,
      rank: xp => { const r = o.troops.ranks || []; let k = 0; r.forEach((q, i) => { if ((xp || 0) >= q.xp) k = i; }); return k; },
      rankName: xp => ((o.troops.ranks || [])[book.rank(xp)] || {}).name || '',
      free: id => book.stack - book.land(id).troops.length,
      ready: id => { const l = book.land(id); if (l.owner !== book.me || !book.mine()) return []; const can = new Set(); Object.values(book.targets(id)).forEach(k => Object.values(k).forEach(m => m.units.forEach(i => can.add(i)))); return l.troops.filter(t => can.has(t.id)); },
      mine: () => READ.current(book.state) === book.me && !book.busy,
      /* the roll a troop needs here: base + terrain + rank, kept within 2 to 6, 7 = never */
      need: (a, b, terrain, side, xp) => {
        const base = first((book.unit(a).hit || {})[b], 7); if (base >= 7) return 7;
        const t = (o.troops.terrain || {})[terrain] || {}; const m = ((t[side] || {})[a] || 0) + ((((o.troops.ranks || [])[book.rank(xp)]) || {}).roll || 0);
        return Math.max(2, Math.min(6, base + m));
      },
      targets: from => { const out = {}; ((book.legal && book.legal.moves) || []).forEach(m => { if (m.from === from && m.units && m.units.length) (out[m.to] = out[m.to] || {})[m.kind] = m; }); return out; },
      /* everyone who can go: as many as may leave, and at least one who can hold land when it is an attack.
         Whoever has to stay is the cheapest and most damaged. */
      crew: (from, to, kind) => {
        const m = (book.targets(from)[to] || {})[kind]; if (!m) return [];
        const T = book.land(from).troops, worth = id => { const t = T.find(q => q.id === id); return t ? book.costSum(t.unit) * 10 + t.hp : 0; };
        const ids = m.units.slice().sort((a, b) => worth(b) - worth(a)), go = ids.slice(0, m.max == null ? ids.length : m.max);
        if (m.needs && m.needs.length && go.length && !go.some(i => m.needs.includes(i))) go[go.length - 1] = ids.find(i => m.needs.includes(i));
        /* guns cannot hold land: unless the player picks otherwise, one fighter stays with them. An army that may leave nobody behind still keeps one in a capital. */
        const fights = i => book.unit(T.find(q => q.id === i).unit).capture !== false, stay = T.filter(q => !go.includes(q.id));
        if (kind !== 'strike' && (stay.length ? !stay.some(q => fights(q.id)) : book.lands[from].capital) && go.filter(fights).length > 1) go.splice(go.lastIndexOf(go.filter(fights).pop()), 1);
        return go;
      },
      most: (from, to, kind) => { const m = (book.targets(from)[to] || {})[kind]; return m ? (m.max == null ? m.units.length : m.max) : 0; }
    };
    return book;
  }

  /* Who beats whom, worked out from the troop data so the guide can never disagree with it: both sides spend the same,
     fight on ground that changes nothing, and every die gives its average. Special rules are not counted. */
  function duel(book, a, b) {
    const S = [a, b].map((u, i) => ({ u, hp: u.hp, n: 12 / book.costSum(u.id), pool: 12 / book.costSum(u.id) * u.hp, p: (u.dice || 1) * (7 - book.need(u.id, (i ? a : b).id, '', 'atk', 0)) / 6 })), full = S.map(x => x.pool);
    for (let r = 1; r <= (book.troops.rounds || 8) && S[0].pool > 0 && S[1].pool > 0; r++) for (const ph of r === 1 ? [1, 0] : [-1]) {
      const d = S.map(x => ph < 0 || (x.u.first ? 1 : 0) === ph ? x.pool / x.hp * x.p : 0); S[0].pool = Math.max(0, S[0].pool - d[1]); S[1].pool = Math.max(0, S[1].pool - d[0]); }
    return S[0].pool / full[0] - S[1].pool / full[1];
  }
  function matchups(book) {
    const U = book.troops.units, out = {};
    U.forEach(a => { const rows = U.filter(b => b !== a).map(b => ({ id: b.id, s: duel(book, a, b) })).sort((x, y) => y.s - x.s);
      out[a.id] = { beats: rows.filter(q => q.s > .25).slice(0, 3).map(q => q.id), loses: rows.filter(q => q.s < -.25).reverse().slice(0, 3).map(q => q.id) }; });
    return out;
  }

  /* ---------- pieces used on several screens ---------- */
  const resLine = (o, cls, size) => RES.filter(r => o && o[r]).map(r => `<span class="res ${cls || ''}">${Icons.svg(r, { size: size || 18, title: RES_NAME[r] })}<b>${o[r]}</b></span>`).join('');
  const words = o => list(RES.filter(r => o && o[r]).map(r => o[r] + ' ' + r));
  const pips = (hp, max) => { let s = ''; for (let i = 0; i < Math.max(max, hp); i++) s += `<i class="${i < hp ? 'on' : ''}"></i>`; return `<span class="pips" role="img" aria-label="health ${hp} of ${max}">${s}</span>`; };
  const chevron = (book, t, size) => { const k = Math.min(2, book.rank(t.xp)); return k ? Icons.svg('rank' + k, { size: size || 16, title: book.rankName(t.xp), cls: 'rk' }) : ''; };
  const block = (book, unit, owner, size) => `<span class="block" style="${owner === undefined ? '' : book.vars(owner)};--bs:${size}px">${Icons.svg(unit, { size: Math.round(size * .74) })}</span>`;
  /* one troop in one glance: its role, its one ability, whom it beats and who beats it */
  const foes = (book, ids, cls) => ids.map(i => `<span class="g ${cls}">${Icons.svg(i, { size: 22, title: book.unit(i).name })}</span>`).join('');
  const points = (u, book) => `<div class="pw"><p><b>${esc(u.role)}.</b> ${esc(u.power)}</p><div class="vs"><span>Beats</span>${foes(book, u.strong || [], 'w')}<span>Loses to</span>${foes(book, u.weak || [], 'l')}</div></div>`;
  /* an army in three lines: what it does better, what it does worse, and the one troop only it has */
  const armyCard = (f, chosen) => !f ? '' : `<div class="army">${chosen ? `<h4>${esc(f.line)}</h4>` : `<h4>${Icons.svg(f.id, { size: 24 })}<span><b>${esc(f.name)}</b>${esc(f.line)}</span></h4>`}
      <p class="good">${Icons.svg('plus', { size: 15 })}<span><b>Strong:</b> ${esc(f.strong)}</span></p><p class="bad">${Icons.svg('minus', { size: 15 })}<span><b>Weak:</b> ${esc(f.weak)}</span></p><p>${Icons.svg(f.troop.id, { size: 19 })}<span><b>${esc(f.troop.name)}:</b> ${esc(f.troop.short)}</span></p></div>`;
  const onlyYours = u => u.base ? '<small class="own">Only yours</small>' : '';
  const tab = (book, owner, title, extra) => `<header class="tab" style="${book.vars(owner)}"><h2>${owner == null ? '' : Icons.emblemSvg(owner, 16)}<span>${esc(title)}</span>${extra || ''}</h2><button class="x" data-do="close" aria-label="Close">${Icons.svg('close', { size: 20 })}</button></header>`;

  /* ================================================================== MAP
     Takes any map.json. Optional keys: scenery (land nobody can enter; rock when the map also has peaks), peaks, rivers, links, cityAt.
     Panning and pinching only slide a ready-drawn layer; the map is drawn again when the finger lifts. */
  function createMap(host, o) {
    const NS = 'http://www.w3.org/2000/svg', M = o.map, T = M.territories, W = M.viewBox[0], H = M.viewBox[1];
    const by = {}; T.forEach(t => { by[t.id] = t; });
    /* distance to the nearest other block decides how much a block can try to show */
    const nn = {}; T.forEach(t => { nn[t.id] = Math.min(...T.filter(q => q !== t).map(q => Math.hypot(q.cx - t.cx, q.cy - t.cy)), 1e9); });
    const med = T.map(t => nn[t.id]).sort((a, b) => a - b)[Math.floor(T.length / 2)] || 100, tall = H / W > 1.2;

    /* coast rings do not need every wiggle: drop points closer than a small step */
    const thin = (d, gap) => { let x = 0, y = 0; return d.replace(/([ML])\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/g, (m, c, a, b) => { a = +a; b = +b; if (c === 'M' || Math.hypot(a - x, b - y) >= gap) { x = a; y = b; return c + a.toFixed(1) + ' ' + b.toFixed(1); } return ''; }); };
    const all = T.map(t => t.path).join(''), coast = thin(all + (M.scenery || ''), med * .045);
    const groups = M.continents.map(c => T.filter(t => t.continent === c.id)), rest = T.filter(t => !M.continents.some(c => c.id === t.continent)); if (rest.length) groups.push(rest);
    const seaPath = ([a, b]) => { const dx = b.cx - a.cx, dy = b.cy - a.cy; return `M${a.cx} ${a.cy}Q${(a.cx + b.cx) / 2 - dy * .12} ${(a.cy + b.cy) / 2 + dx * .12} ${b.cx} ${b.cy}`; };
    const run = (p, x) => `M${p[0]} ${p[1]}H${x}`;           // a lane that leaves the map and comes back on the other side
    const lanes = M.links ? M.links.map(l => { if (!l.wrap) return `M${l.from}L${l.to}`; const [p, q] = l.from[0] < l.to[0] ? [l.from, l.to] : [l.to, l.from]; return run(p, -W * .06) + run(q, W * 1.06); }).join('')
      : T.flatMap(t => (t.sea || []).filter(s => t.id < s && by[s]).map(s => seaPath([t, by[s]]))).join('');
    let grid = ''; const gs = med * 1.5; for (let x = -gs * 6; x < W + gs * 6; x += gs) grid += `M${x.toFixed(0)} ${-gs * 8}V${(H + gs * 8).toFixed(0)}`; for (let y = -gs * 8; y < H + gs * 8; y += gs) grid += `M${-gs * 6} ${y.toFixed(0)}H${(W + gs * 6).toFixed(0)}`;
    /* the far side of every peak in shadow */
    const shade = (M.peaks || '').replace(/M(-?[\d.]+)[ ,](-?[\d.]+)L(-?[\d.]+)[ ,](-?[\d.]+)L(-?[\d.]+)[ ,](-?[\d.]+)Z/g, (m, a, b, c, d, e, f) => `M${c} ${d}L${e} ${f}L${(+a + +e * 2) / 3} ${f}Z`);

    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'map');
    svg.innerHTML = `<defs>${T.map(t => `<clipPath id="cp-${t.id}"><path d="${t.path}"/></clipPath>`).join('')}</defs>
      <g class="world"><path class="grid" d="${grid}"/><g class="shelf">${[.5, .3, .12].map(q => `<path d="${coast}" style="stroke-width:${med * q}"/>`).join('')}</g>
      ${M.scenery ? `<path class="scenery${M.peaks ? ' rock' : ''}" d="${M.scenery}"/>` : ''}
      <g class="lands">${groups.map(g => `<g><path class="rim" d="${g.map(t => t.path).join('')}"/>${g.map(t => `<g class="land" data-t="${t.id}" role="button" tabindex="0" aria-label="${esc(t.name)}"><path class="ground" d="${t.path}"/><g class="relief"></g><path class="band" d="${t.path}" clip-path="url(#cp-${t.id})"/><path class="edge" d="${t.path}"/><path class="shade" d="${t.path}"/><path class="wax" d="${t.path}"/></g>`).join('')}</g>`).join('')}</g>
      ${M.rivers ? `<path class="river case" d="${M.rivers}"/><path class="river" d="${M.rivers}"/>` : ''}${M.peaks ? `<path class="peaks" d="${M.peaks}"/><path class="peaks dark" d="${shade}"/>` : ''}<path class="lanes" d="${lanes}"/>
      <g class="names"></g><g class="badges"></g><g class="caps"></g><g class="chips"></g><g class="marks"></g></g>`;
    host.appendChild(svg);
    const overlay = document.createElementNS(NS, 'svg'); overlay.setAttribute('class', 'orders'); host.appendChild(overlay);   // arrows live on their own light layer
    const $ = s => svg.querySelector(s), world = $('.world'), gB = $('.badges'), gN = $('.names'), gK = $('.caps'), gC = $('.chips'), gM = $('.marks');
    const mk = (tag, cls, into) => { const e = document.createElementNS(NS, tag); e.setAttribute('class', cls); into.appendChild(e); return e; };
    const land = {}, badge = {}, label = {}, cap = {}, box = {}; svg.querySelectorAll('.land').forEach(g => { land[g.dataset.t] = g; });
    T.forEach(t => { badge[t.id] = mk('g', 'badge', gB); badge[t.id].setAttribute('data-b', t.id); label[t.id] = mk('text', 'nm', gN); label[t.id].textContent = t.name; box[t.id] = land[t.id].querySelector('.ground').getBBox();
      if (t.capital) { cap[t.id] = mk('g', 'cap', gK); cap[t.id].innerHTML = `<circle r="16"/><circle class="coin2" r="14.500"/><g transform="translate(-9.500 -9.500) scale(${19 / 24})">${Icons.paths('capital')}</g>`; land[t.id].classList.add('capital'); } });
    const pen = document.createElement('canvas').getContext('2d'); let wide = {}; const measureNames = () => { pen.font = "800 13px 'Fira Table','Fira Sans',sans-serif"; T.forEach(t => { wide[t.id] = pen.measureText(t.name).width + 4; }); }; measureNames();

    /* relief drawn from the shape itself, so any map gets hills, streets and fields */
    (function relief() {
      let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, f = v => v.toFixed(1);
      T.forEach(t => {
        const p = new Path2D(t.path), bb = box[t.id], step = Math.max(med / 5.2, Math.sqrt(bb.width * bb.height) / 9), s = step * .5; let line = '', fill = '', row = 0;
        for (let y = bb.y + step * .5; y < bb.y + bb.height; y += step * .8, row++) for (let x = bb.x + (row % 2 ? step * .5 : 0); x < bb.x + bb.width + step; x += step) {
          const px = x + (rnd() - .5) * step * .4, py = y + (rnd() - .5) * step * .35;
          if (![[-s, 0], [s, 0], [0, -s], [0, s * .6]].every(d => pen.isPointInPath(p, px + d[0], py + d[1]))) continue;
          if (t.terrain === 'mountain') { const h = s * (.8 + rnd() * .5), w = s * .85; line += `M${f(px - w)} ${f(py + s * .5)}L${f(px)} ${f(py + s * .5 - h)}L${f(px + w)} ${f(py + s * .5)}`; fill += `M${f(px)} ${f(py + s * .5 - h)}L${f(px + w)} ${f(py + s * .5)}L${f(px + w * .15)} ${f(py + s * .5)}Z`; }
          else if (t.terrain === 'city') { if (rnd() < .22) continue; const w = s * (.7 + rnd() * .5), h = s * (.55 + rnd() * .5); fill += `M${f(px - w / 2)} ${f(py - h / 2)}h${f(w)}v${f(h)}h${f(-w)}z`; if (rnd() < .5) fill += `M${f(px + w * .62)} ${f(py - h / 2)}h${f(w * .3)}v${f(h * .6)}h${f(-w * .3)}z`; }
          else if (rnd() < .42) { const w = s * .75; line += `M${f(px - w)} ${f(py)}h${f(w * 1.6)}M${f(px - w * .5)} ${f(py + s * .32)}h${f(w * 1.3)}`; }
        }
        land[t.id].querySelector('.relief').innerHTML = `<path class="r-fill ${t.terrain}" d="${fill}"/><path class="r-line ${t.terrain}" d="${line}" style="stroke-width:${(s * .11).toFixed(2)}"/>`;
      });
    })();

    /* ----- view: v is what the player sees, drawn is what the layer holds ----- */
    const v = { k: 1, x: 0, y: 0 }, drawn = { k: 0, x: 0, y: 0 }; let vw = 0, vh = 0, mx = 0, my = 0, inset = { top: 0, bottom: 0 }, kMin = .1, kMax = 4, anim = 0;
    const fitK = () => Math.min((vw - 12) / W, (vh - inset.top - inset.bottom - 12) / H);
    function measure() { const r = host.getBoundingClientRect(); vw = r.width; vh = r.height; mx = Math.round(vw * .45); my = Math.round(vh * .22); svg.style.cssText = `left:${-mx}px;top:${-my}px;width:${vw + 2 * mx}px;height:${vh + 2 * my}px`; const f = fitK(); kMin = f * .94; kMax = Math.max(f * 2, 230 / med); }
    /* the map may leave the screen by a small margin only; an open sheet adds room below so covered places can be lifted clear of it */
    let extra = 0, kept = null; const EDGE = 60;
    const lim = (pos, size, a, b) => size <= b - a ? Math.max(a + (b - a - size) / 2 - EDGE, Math.min(a + (b - a - size) / 2 + EDGE, pos)) : Math.max(b - size - EDGE, Math.min(a + EDGE, pos));
    const clampTo = q => { q.k = Math.max(kMin, Math.min(kMax, q.k)); q.x = lim(q.x, W * q.k, 0, vw); q.y = lim(q.y, H * q.k, inset.top, vh - Math.max(inset.bottom, extra)); return q; };
    const place = (g, x, y) => g.setAttribute('transform', `translate(${x} ${y}) scale(${1 / drawn.k})`);
    function commit(to) {
      const q = to || v, zoomed = q.k !== drawn.k; Object.assign(drawn, { k: q.k, x: q.x, y: q.y }); world.setAttribute('transform', `translate(${(mx + q.x).toFixed(2)} ${(my + q.y).toFixed(2)}) scale(${q.k.toFixed(5)})`);
      if (zoomed) { svg.style.setProperty('--band', Math.max(2, Math.min(8, med * q.k * .06)) + 'px'); svg.style.setProperty('--rim', Math.max(1.6, Math.min(5, med * q.k * .036)) + 'px'); layout(); }
      slide();
    }
    function slide() { const s = v.k / drawn.k; svg.style.transform = `translate(${v.x + mx - s * (mx + drawn.x)}px,${v.y + my - s * (my + drawn.y)}px) scale(${s})`; if (arrowNow) arrow(...arrowNow); }
    /* follow the finger; draw again only if it has nearly reached the edge of the ready-drawn layer */
    function follow() { clampTo(v); const s = v.k / drawn.k; if (Math.abs(v.x - drawn.x * s) > mx * .92 * Math.max(1, s) || Math.abs(v.y - drawn.y * s) > my * .92 * Math.max(1, s) || s < .55) commit(); else slide(); }
    const said = () => { if (o.onView) o.onView(); };
    const rest2 = () => { if (v.k !== drawn.k || v.x !== drawn.x || v.y !== drawn.y) commit(); said(); };
    function glide(k, x, y) {
      cancelAnimationFrame(anim); const z = clampTo({ k, x, y }), a = { ...v }; if (calm() || (Math.abs(z.k - a.k) < 1e-4 && Math.hypot(z.x - a.x, z.y - a.y) < 1)) { Object.assign(v, z); commit(); return said(); }
      if (z.k < a.k) commit(z);                                   // zooming out: draw the end first so there is no empty edge on the way
      const t0 = performance.now(), go = t => { const p = Math.max(0, Math.min(1, (t - t0) / 240)), e = 1 - Math.pow(1 - p, 3); v.k = a.k + (z.k - a.k) * e; v.x = a.x + (z.x - a.x) * e; v.y = a.y + (z.y - a.y) * e; if (p < 1) { slide(); anim = requestAnimationFrame(go); } else { Object.assign(v, z); commit(); said(); } }; anim = requestAnimationFrame(go);
    }
    /* bring a set of places into the free part of the screen, never so far out that the blocks turn into numbers */
    function show(ids, bottom, main, size) {
      if (bottom && !kept) kept = { k: v.k, x: v.x, y: v.y }; if (!bottom) kept = null; extra = bottom || 0; const top = inset.top, bot = vh - Math.max(extra, inset.bottom), q = ids.map(i => by[i]).filter(Boolean), xs = q.map(t => t.cx), ys = q.map(t => t.cy), m = by[main || ids[0]];
      const wx = Math.max(...xs) - Math.min(...xs), wy = Math.max(...ys) - Math.min(...ys), best = 128 / med; let k = Math.min((vw - 120) / Math.max(1, wx), (bot - top - 124) / Math.max(1, wy), best * (size || 1)); const lo = Math.min(56 / nn[m.id], best * 1.25, kMax);
      if (k < lo) return glide(lo, vw / 2 - m.cx * lo, (top + bot) / 2 - m.cy * lo);
      k = Math.max(kMin, Math.min(kMax, k)); glide(k, vw / 2 - (Math.max(...xs) + Math.min(...xs)) / 2 * k, (top + bot) / 2 + 6 - (Math.max(...ys) + Math.min(...ys)) / 2 * k);
    }
    /* closing a sheet puts the map back where the player had it, unless they moved it meanwhile */
    const settle = () => { if (!extra && !kept) return; extra = 0; const q = kept || v; kept = null; glide(q.k, q.x, q.y); };
    function fitAll() { extra = 0; kept = null; const k = fitK(); glide(k, (vw - W * k) / 2, inset.top + (vh - inset.top - inset.bottom - H * k) / 2); }

    /* ----- blocks: the mix of troops, as much of it as there is room for -----
       3 = every troop, 2.5 = up to three types with a tally, 2 = two types, 1 = main type and number, 0 = number only */
    let data = {}, level = {}, size = {}; const LEVELS = [3, 2.5, 2, 1, 0], side = d => d.owner == null ? 2 : 13;   // the side strip carries the owner's shape
    const mixOf = d => { const m = {}; d.troops.forEach(q => { m[q.unit] = (m[q.unit] || 0) + 1; }); return Object.keys(m).sort((a, b) => m[b] - m[a]).map(u => [u, m[u]]); };
    function dims(d, L) { const n = d.troops.length, E = side(d); if (!n) return L ? [22, 20] : [15, 14]; if (L === 3) { const c = n <= 3 ? n : n === 4 ? 2 : 3; return [E + c * 23 + 5, Math.ceil(n / c) * 25 + 5]; }
      if (L >= 2) { const m = mixOf(d).length, room = L > 2 ? 3 : 2; return [E + Math.min(m, room) * 21 + 4 + (m > room ? 7 : 0), 29]; } return L === 1 ? [E + 24, 19] : [17, 16]; }
    const hitBox = (a, b, pad) => a[0] < b[2] + pad && b[0] < a[2] + pad && a[1] < b[3] + pad && b[1] < a[3] + pad;
    const rect = (x, y, w, h) => [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
    /* decides the size of every block, then where stars and names go, so that nothing covers anything else */
    function layout() {
      const k = drawn.k, live = T.filter(t => data[t.id]); if (!live.length) return; const at = t => rect(t.cx * k, t.cy * k + 1.5, size[t.id][0], size[t.id][1] + 3);
      live.forEach(t => { const d = nn[t.id] * k; level[t.id] = d >= 66 ? 3 : d >= 48 ? 2.5 : d >= 38 ? 2 : d >= 26 ? 1 : 0; size[t.id] = dims(data[t.id], level[t.id]); });
      for (let g = 0, again = true; again && g < 8; g++) { again = false; for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) { const a = live[i], b = live[j]; if (Math.abs(a.cx - b.cx) * k > 100 || Math.abs(a.cy - b.cy) * k > 70 || !hitBox(at(a), at(b), 2)) continue;
        const big = level[a.id] > level[b.id] || (level[a.id] === level[b.id] && size[a.id][0] >= size[b.id][0]) ? a : b, q = level[big.id] > 0 ? big : big === a ? b : a; if (level[q.id] <= 0) continue; level[q.id] = LEVELS[LEVELS.indexOf(level[q.id]) + 1]; size[q.id] = dims(data[q.id], level[q.id]); again = true; } }
      const taken = live.map(at); live.forEach(t => { drawBadge(t, level[t.id]); place(badge[t.id], t.cx, t.cy); });
      Object.keys(cap).forEach(id => { const t = by[id], [w, h] = size[id] || [22, 20], s = level[id] ? 1 : .8, r = 33 * s, off = level[id] < 3 ? 12 : 3, spots = [[t.cx * k - w / 2 - 3, t.cy * k - h / 2 - 2], [t.cx * k + w / 2 + off, t.cy * k - h / 2 - 2], [t.cx * k + w / 2 + off, t.cy * k + h / 2 + 2]];
        if (t.cityAt && level[id]) spots.unshift([t.cityAt[0] * k, t.cityAt[1] * k]); const own = at(t), free = spots.find((p, i) => { const b = rect(p[0], p[1], r, r); return !taken.some(q => hitBox(b, q, 0) && !(q[0] === own[0] && q[1] === own[1] && !(t.cityAt && level[id] && i === 0))); }) || spots[t.cityAt && level[id] ? 1 : 0];
        taken.push(rect(free[0], free[1], r, r)); cap[id].setAttribute('transform', `translate(${free[0] / k} ${free[1] / k}) scale(${s / k})`); });
      const first = t => (data[t.id].mine ? 4 : 0) + (t.capital ? 2 : 0) + Math.min(1, box[t.id].width / 1e4);
      live.slice().sort((a, b) => first(b) - first(a)).forEach(t => { const w = wide[t.id], h = size[t.id][1], y = t.cy * k, spot = [y + h / 2 + 12.5, y - h / 2 - 9].find(c => { const b = rect(t.cx * k, c, w, 14); return !taken.some(q => hitBox(b, q, 1)); }), n = label[t.id];
        const show2 = spot != null && box[t.id].width * k > w * .62; n.style.display = show2 ? '' : 'none'; if (show2) { taken.push(rect(t.cx * k, spot, w, 14)); place(n, t.cx, t.cy); n.setAttribute('y', (spot - y + 4.5).toFixed(1)); } });
      if (chipsNow) chips(chipsNow); if (marksNow.length) marks(marksNow);
    }
    const ic = (id, x, y, s, cls) => `<g transform="translate(${x} ${y}) scale(${s / 24})" class="${cls || ''}">${Icons.paths(id)}</g>`;
    function drawBadge(t, L) {
      const g = badge[t.id], d = data[t.id], tr = d.troops, n = tr.length, [w, h] = size[t.id], E = side(d), key = JSON.stringify([L, d]); if (g._key === key) return; g._key = key; let body = '';
      if (n && L === 3) { const cols = n <= 3 ? n : n === 4 ? 2 : 3; tr.forEach((q, i) => { const x = E + 3 + (i % cols) * 23, y = 4 + Math.floor(i / cols) * 25; body += ic(q.unit, x, y, 20, q.acted ? 'spent' : ''); if (q.hp < q.max) for (let j = 0; j < q.max; j++) { const bw = (20 - (q.max - 1) * 2) / q.max; body += `<rect x="${x + j * (bw + 2)}" y="${y + 20.5}" width="${bw}" height="2.5" class="${j < q.hp ? 'hpon' : 'hpoff'}"/>`; } }); }
      else if (n && L >= 2) { const m = mixOf(d), room = L > 2 ? 3 : 2; m.slice(0, room).forEach(([u, k], i) => { const x = E + 2 + i * 21; body += ic(u, x + .5, 3, 18); const x0 = x + 9.5 - (k * 3.6 - 1) / 2; for (let j = 0; j < k; j++) body += `<rect class="hpon" x="${x0 + j * 3.6}" y="23" width="2.6" height="3"/>`; }); if (m.length > room) body += `<text class="more" x="${w - 5}" y="16">+</text>`; }
      else if (n && L) body = ic(mixOf(d)[0][0], E - .5, 2, 15) + `<text class="num" x="${E + 18}" y="14.5">${n}</text>`; else if (n) body = `<text class="num" x="8.5" y="12.7">${n}</text>`;
      const e = !n ? (L ? 12 : 8) : L === 1 ? 8 : 9, ex = !n ? (w - e) / 2 : L === 1 ? 1.5 : 2, strip = n && L && d.owner != null ? `<path class="strip" d="M2.5 0H${L === 1 ? 11 : 12}V${h}H2.5A2.5 2.5 0 0 1 0 ${h - 2.5}V2.5A2.5 2.5 0 0 1 2.5 0z"/>` : '';
      g.innerHTML = `<g transform="translate(${-w / 2} ${-h / 2})"><rect class="foot" y="3" width="${w}" height="${h}" rx="2.5"/><rect class="plate" width="${w}" height="${h}" rx="2.5"/>${strip}${n && !L || d.owner == null ? '' : `<g class="${n ? 'emb' : 'emb solo'}" transform="translate(${ex} ${(h - e) / 2}) scale(${e / 24})">${Icons.emblem(d.owner)}</g>`}${body}</g><rect class="hit" x="${-Math.max(44, w) / 2}" y="${-Math.max(44, h) / 2}" width="${Math.max(44, w)}" height="${Math.max(44, h)}"/>`;
      g.classList.toggle('nobody', d.owner == null); g.style.cssText = d.vars; g.classList.toggle('grab', !!d.grab); g.classList.toggle('rest', !!d.rest);
    }
    function update(fn) {
      T.forEach(t => { const d = fn(t.id), key = JSON.stringify(d), g = land[t.id]; if (g._key === key) return; g._key = key; data[t.id] = d; g.style.cssText = `--fill:${d.fill};--own:${d.color}`; g.querySelector('.band').style.strokeDasharray = d.owner == null ? '0 99' : DASH[d.owner % DASH.length] || 'none'; g.setAttribute('aria-label', d.say); if (cap[t.id]) cap[t.id].style.cssText = `--pc:${d.color};--pi:${inkOn(d.color)};--was:${t.flag && t.flag !== d.color ? t.flag : '#fff'}`; });
      if (drawn.k) layout();
    }

    /* ----- orders in white pencil: one arrow at a time, never a tangle ----- */
    let targets = {}, chipsNow = null, arrowNow = null;
    function select(id, tg) {
      targets = tg || {}; const aim = Object.keys(targets).length > 0; T.forEach(t => { const c = land[t.id].classList; c.toggle('picked', t.id === id); c.toggle('target', !!targets[t.id]); c.toggle('dim', aim && t.id !== id && !targets[t.id]); });
      if (id && land[id]) land[id].parentNode.appendChild(land[id]); chipsNow = null; gC.innerHTML = ''; gN.querySelectorAll('.off').forEach(n => n.classList.remove('off'));
    }
    function chips(items) {      // [{id, text, kind, say}] a button in place of the name of each place the chosen army can go
      chipsNow = items; gN.querySelectorAll('.off').forEach(n => n.classList.remove('off'));
      gC.innerHTML = items.map(c => { const tight = level[c.id] < 2.5 || nn[c.id] * drawn.k < 74, war = c.kind === 'attack', icon = !tight || !war, text = !tight || war, w = tight ? (war ? 18 + c.text.length * 8.6 : 40) : Math.max(54, 34 + c.text.length * 8.6), y = size[c.id][1] / 2 + (tight ? 10 : 13), hw = Math.max(46, w + 8); label[c.id].classList.add('off');
        return `<g class="chip ${c.kind}" data-c="${c.id}" role="button" tabindex="0" aria-label="${esc(c.say)}"><rect class="hit" x="${-hw / 2}" y="${y - 14}" width="${hw}" height="46"/><rect class="pill" x="${-w / 2}" y="${y - 7}" width="${w}" height="27" rx="13.5"/>${icon ? `<g transform="translate(${text ? -w / 2 + 8 : -7} ${y - .5}) scale(${14 / 24})">${Icons.paths(c.kind)}</g>` : ''}${text ? `<text x="${icon ? 9 : 0}" y="${y + 11.5}">${esc(c.text)}</text>` : ''}</g>`; }).join('');
      gC.querySelectorAll('.chip').forEach(c => place(c, by[c.dataset.c].cx, by[c.dataset.c].cy));
    }
    /* where a commander power struck: a ring that beats and a small flag in the colour of whoever used it. [{id, icon, text, vars}], [] takes them away */
    let marksNow = [];
    function marks(items) {
      marksNow = items; gM.innerHTML = items.map(m => { const [bw, bh] = size[m.id], w = 25 + m.text.length * 9, y = -bh / 2 - 25; return `<g class="mark" data-m="${m.id}" style="${m.vars}"><circle class="beat" r="${Math.max(bw, bh) / 2 + 8}"/><path class="pole" d="M0 ${y + 20}l-6 0 6 8 6-8z"/><rect class="pill" x="${-w / 2}" y="${y}" width="${w}" height="22" rx="3"/><g transform="translate(${-w / 2 + 5} ${y + 4}) scale(${14 / 24})">${Icons.paths(m.icon)}</g><text x="${9.5}" y="${y + 16}">${esc(m.text)}</text></g>`; }).join('');
      gM.querySelectorAll('.mark').forEach(m => place(m, by[m.dataset.m].cx, by[m.dataset.m].cy));
    }
    function arrow(x1, y1, x2, y2, color) {   // map coordinates, drawn in screen pixels
      arrowNow = [x1, y1, x2, y2, color]; [x1, x2] = [x1, x2].map(q => q * v.k + v.x); [y1, y2] = [y1, y2].map(q => q * v.k + v.y);
      const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1; if (L < 14) { overlay.innerHTML = ''; return; } const bend = Math.min(L * .1, 26), ax0 = (x1 + x2) / 2 - dy / L * bend, ay0 = (y1 + y2) / 2 + dx / L * bend, ex = x2 - ax0, ey = y2 - ay0, l2 = Math.hypot(ex, ey) || 1, ax = ex / l2, ay = ey / l2, h = 17, f = q => q.toFixed(1);
      const d = `M${f(x1)} ${f(y1)}Q${f(ax0)} ${f(ay0)} ${f(x2 - ax * h * .6)} ${f(y2 - ay * h * .6)}`, head = `M${f(x2)} ${f(y2)}L${f(x2 - ax * h - ay * h * .62)} ${f(y2 - ay * h + ax * h * .62)}L${f(x2 - ax * h + ay * h * .62)} ${f(y2 - ay * h - ax * h * .62)}Z`;
      overlay.innerHTML = `<g style="--ac:${color || '#fff'}"><path class="a-case" d="${d}" stroke-width="11"/><path class="a-case hd" d="${head}" stroke-width="5"/><path class="a-line" d="${d}" stroke-width="6.5"/><path class="a-head" d="${head}"/></g>`;
    }
    const clearArrow = () => { arrowNow = null; overlay.innerHTML = ''; };
    const over2 = (p, q) => Math.abs(p.cx - q.cx) > W * .6;   // across the edge of the world: a short arrow that points off the map
    const ends = (p, q) => over2(p, q) ? [p.cx, p.cy, p.cx < q.cx ? -W * .04 : W * 1.04, p.cy] : [p.cx, p.cy, q.cx, q.cy];
    async function showOrder(from, to, color, ms) { const a = by[from], b = by[to]; if (!a || !b) return; const [x1, y1, x2, y2] = ends(a, b); if (!calm()) for (let i = 2; i <= 12; i++) { arrow(x1, y1, x1 + (x2 - x1) * i / 12, y1 + (y2 - y1) * i / 12, color); await wait(14); } else arrow(x1, y1, x2, y2, color); await wait(ms || 220); clearArrow(); }

    /* ----- fingers: pan on the land, pinch anywhere, push a block to give an order ----- */
    const pt = new Map(); let mode = null, from = null, start = null, vel = [0, 0], lastT = 0, over = null, pan = 0, pinch = null, under = null; const aimBox = el('aim'); host.appendChild(aimBox);
    const toMap = (x, y) => [(x - v.x) / v.k, (y - v.y) / v.k], local = e => { const r = host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const landAt = (x, y) => { const r = host.getBoundingClientRect(); for (const q of document.elementsFromPoint(x + r.left, y + r.top)) { const g = q.closest && q.closest('.land'); if (g) return g.dataset.t; } return null; };
    const near = (x, y, max, ok) => { let best = null, bd = max; T.forEach(t => { if (ok && !ok(t.id)) return; const d = Math.hypot(t.cx * v.k + v.x - x, t.cy * v.k + v.y - y); if (d < bd) { bd = d; best = t.id; } }); return best; };
    function aimAt(x, y) {
      const inside = landAt(x, y); let id = inside && targets[inside] ? inside : near(x, y, 34, q => !!targets[q]); if (id === from) id = null;
      const m = toMap(x, y), a = by[from], b = id && by[id]; b ? arrow(...(over2(a, b) ? [a.cx, a.cy, m[0], m[1]] : [a.cx, a.cy, b.cx, b.cy])) : arrow(a.cx, a.cy, m[0], m[1]);
      if (id !== over || inside !== under || !aimBox.innerHTML) { under = inside; if (over && land[over]) land[over].classList.remove('hot'); over = id; if (id) land[id].classList.add('hot'); const r = o.describe(from, id, inside); aimBox.innerHTML = r.html; aimBox.className = 'aim on ' + r.kind; }
      const bw = aimBox.offsetWidth, bh = aimBox.offsetHeight; aimBox.style.transform = `translate(${Math.max(8, Math.min(vw - bw - 8, x - bw / 2))}px,${Math.max(inset.top + 4, y - bh - 46)}px)`;
    }
    function edgePan() { if (mode !== 'aim') return; const p = [...pt.values()][0]; if (p) { const m = 40, dx = p[0] < m ? 7 : p[0] > vw - m ? -7 : 0, dy = p[1] < inset.top + m ? 7 : p[1] > vh - inset.bottom - m ? -7 : 0; if (dx || dy) { v.x += dx; v.y += dy; follow(); aimAt(p[0], p[1]); } } pan = requestAnimationFrame(edgePan); }
    function endAim(run2) { cancelAnimationFrame(pan); const f = from, t = over, miss = !over && under; under = null; if (over && land[over]) land[over].classList.remove('hot'); over = null; from = null; aimBox.className = 'aim'; aimBox.innerHTML = ''; clearArrow(); rest2(); o.onAimEnd(); if (run2 && t) o.onOrder(f, t); else if (run2 && miss) o.onMiss(miss); }
    svg.addEventListener('pointerdown', e => {
      cancelAnimationFrame(anim); const p = local(e); pt.set(e.pointerId, p); try { svg.setPointerCapture(e.pointerId); } catch (x) { /* synthetic pointers */ }
      if (pt.size === 2) { if (mode === 'aim') endAim(false); const [a, b] = [...pt.values()]; mode = 'pinch'; kept = null; pinch = { d: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])), k: v.k, m: toMap((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) }; return; }
      start = { p, chip: e.target.closest && e.target.closest('.chip') }; vel = [0, 0]; lastT = e.timeStamp; mode = 'tap';
      const id = near(p[0], p[1], 27, q => o.canOrder(q)); from = !start.chip && id && near(p[0], p[1], 27) === id ? id : null;
    });
    svg.addEventListener('pointermove', e => {
      if (!pt.has(e.pointerId)) return; const p = local(e), q = pt.get(e.pointerId); pt.set(e.pointerId, p);
      if (mode === 'pinch' && pt.size >= 2) { const [a, b] = [...pt.values()], k = Math.max(kMin, Math.min(kMax, pinch.k * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d)); v.k = k; v.x = (a[0] + b[0]) / 2 - pinch.m[0] * k; v.y = (a[1] + b[1]) / 2 - pinch.m[1] * k; return follow(); }
      if (mode === 'tap' && Math.hypot(p[0] - start.p[0], p[1] - start.p[1]) > 9) { if (from) { mode = 'aim'; o.onAim(from); pan = requestAnimationFrame(edgePan); } else { mode = 'pan'; kept = null; const q = !start.chip && near(start.p[0], start.p[1], 24); if (q && o.onStuck) o.onStuck(q); } }
      if (mode === 'aim') return aimAt(p[0], p[1]);
      if (mode === 'pan') { v.x += p[0] - q[0]; v.y += p[1] - q[1]; const dt = Math.max(8, e.timeStamp - lastT); vel = [(p[0] - q[0]) / dt, (p[1] - q[1]) / dt]; lastT = e.timeStamp; follow(); }
    });
    const up = e => {
      if (!pt.has(e.pointerId)) return; pt.delete(e.pointerId); const m = mode;
      if (m === 'pinch') { mode = pt.size ? 'pan' : null; return rest2(); }
      if (m === 'aim') { mode = null; return endAim(e.type === 'pointerup'); }
      mode = null; from = null;
      if (m === 'pan') { let [a, b] = vel.map(q => q * 16); if (calm() || Math.hypot(a, b) < 2.4) return rest2(); const coastOn = () => { a *= .9; b *= .9; v.x += a; v.y += b; follow(); if (Math.hypot(a, b) > .5) anim = requestAnimationFrame(coastOn); else rest2(); }; anim = requestAnimationFrame(coastOn); return; }
      if (m === 'tap' && e.type === 'pointerup') { rest2(); const [x, y] = start.p; if (start.chip) o.onChip(start.chip.dataset.c); else o.onTap(near(x, y, 24) || landAt(x, y) || near(x, y, 34)); }
    };
    svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
    let idle = 0; svg.addEventListener('wheel', e => { e.preventDefault(); const p = local(e), m = toMap(p[0], p[1]); v.k = Math.max(kMin, Math.min(kMax, v.k * Math.exp(-e.deltaY * .0015))); v.x = p[0] - m[0] * v.k; v.y = p[1] - m[1] * v.k; follow(); clearTimeout(idle); idle = setTimeout(rest2, 160); }, { passive: false });
    svg.addEventListener('keydown', e => { if (e.key !== 'Enter' && e.key !== ' ') return; const c = e.target.closest('.chip'), g = e.target.closest('.land'); if (c) o.onChip(c.dataset.c); else if (g) o.onTap(g.dataset.t); e.preventDefault(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { measureNames(); if (drawn.k) layout(); });

    return { svg, update, select, chips, marks, fitAll, fitOver(px) { fitAll(); extra = px; }, showOrder, clearArrow, show, settle, view: v, tall, zoomed: () => v.k > fitK() * 1.12,
      setInset(i) { inset = i; measure(); clampTo(v); commit(); }, home(ids) { show(ids, 0); }, link(a, b) { arrow(...ends(by[a], by[b])); },
      /* a tall map fits a phone whole, so it opens whole; a wide one opens on the player's own land */
      open(ids) { if (tall) { const k = fitK(); Object.assign(v, clampTo({ k, x: (vw - W * k) / 2, y: inset.top + (vh - inset.top - inset.bottom - H * k) / 2 })); commit(); said(); } else show(ids, 0); },
      screen: id => [by[id].cx * v.k + v.x, by[id].cy * v.k + v.y], els: id => ({ land: land[id], badge: badge[id] }) };
  }

  /* ================================================================== BARS */
  function topBar(book) {
    const s = book.state, cur = READ.current(s), P = READ.players(s), R = READ.res(s, book.me), inc = book.income ? book.income(book.me) : null, lim = book.rules.turnLimit;
    const caps = p => book.map.territories.filter(t => t.capital && book.land(t.id).owner === p).length;
    return `<div class="who" style="${book.vars(cur)}"><div class="now">${Icons.emblemSvg(cur, 18)}<b>${cur === book.me ? 'Your turn' : esc(P[cur].name) + '’s turn'}</b></div>
      <div class="rnd">Round ${READ.round(s)}${lim ? ' of ' + lim : ''}${book.online ? '<span class="clk"></span>' : ''}</div></div>
      <div class="race" aria-label="Capitals held">${P.map((p, i) => `<${rivalTag(book, i, p)} class="pl${i === cur ? ' cur' : ''}${p.out || p.alive === false ? ' out' : ''}" style="${book.vars(i)}" aria-label="${esc(book.name(i))}: ${count(caps(i), 'capital')}${truceSay(book, i)}">${Icons.emblemSvg(i, 14)}<b>${caps(i)}</b>${truceMark(book, i)}</${rivalTag(book, i, p).split(' ')[0]}>`).join('')}
      <span class="goal">${Icons.svg('capital', { size: 16 })}${'Take all ' + book.map.territories.filter(t => t.capital).length + ' capitals'}</span></div>
      <button class="bank" data-do="trade" aria-label="Your resources: ${esc(words(R) || 'nothing')}. Open trading.">${RES.map(r => `<span>${Icons.svg(r, { size: 20 })}<b>${R[r] || 0}</b>${inc && inc[r] ? `<i class="${inc[r] < 0 ? 'less' : ''}">${inc[r] > 0 ? '+' : '−'}${Math.abs(inc[r])}</i>` : ''}</span>`).join('')}</button>`;
  }
  function bottomBar(book, o) {
    const mine = book.mine(), can = mine && book.legal && book.legal.buy, n = o.ready;
    const ph = book.state.phase, at = !mine ? -1 : ph === 'fortify' ? 2 : ph === 'war' ? 1 : 0, names = ['Build and move', 'Attack', 'Fortify'], playing = READ.current(book.state) === book.me ? 'A bot ends your turn' : esc(book.name(READ.current(book.state))) + ' is playing';
    const caps = book.map.territories.filter(t => t.capital), home = caps.find(t => t.founder === book.me), without = home && !caps.some(t => book.land(t.id).owner === book.me);
    const hint = book.over ? 'The match is over.' : !mine ? (READ.players(book.state)[book.me].alive === false ? 'You are out: no land left. ' : '') + playing + '.' : without && at < 2 ? `Your capital ${esc(home.name)} is lost, but you are still in. Raise an army and take it back.` : o.newPower ? 'New: your one power is ready. Tap Power to see what it can do.' : at === 0 ? (o.attacks ? 'Buy and move in any order. To attack, drag an army onto a land next to it.' : 'Buy troops, and move your army to the edge of your land. You attack from there.') : at === 1 ? (o.attacks ? 'Your armies can attack again and again. Press Fortify when you are done.' : 'No more attacks possible. Press Fortify.') : 'Move troops up to 2 lands to guard what you took. Each moves once.';
    const tip = !book.over && o.tip, ring = k => tip && tip.ring === k ? 'class="ring"' : '';
    const main = at === 1 ? ['tofortify', 'Fortify', 'Stop attacking'] : ['end', 'End turn', at === 0 ? 'Without attacking' : n ? count(n, 'troop') + ' can move' : 'All done'];
    return `<div class="steps"><ol>${names.map((q, i) => `<li data-do="step" data-id="${i}" class="${i === at ? 'on' : i < at ? 'done' : ''}"${i === at ? ' aria-current="step"' : ''}><b>${i + 1}</b>${q}</li>`).join('')}</ol>${tip ? `<p class="tip"><span>${tip.text}</span><button data-do="notips" aria-label="Switch tips off">${Icons.svg('close', { size: 16 })}</button></p>` : `<p>${hint}</p>`}</div>
      <button data-do="guide" ${ring('guide')}>${Icons.svg('guide', { size: 22 })}<span>Troops</span></button>
      <button data-do="zoom">${Icons.svg('map', { size: 22 })}<span>${o.zoomed ? 'Whole map' : 'Zoom in'}</span></button>
      <button data-do="buy" ${ring('buy')} ${can && !book.buyClosed ? '' : 'aria-disabled="true"'}>${Icons.svg('buy', { size: 22 })}<span>Buy</span></button>
      ${powersOn(book) && !book.over && READ.players(book.state)[book.me].alive !== false && !powerUsed(book, book.me) ? `<button class="pw${o.newPower ? ' ring' : ''}" data-do="power" ${mine && powersOpen(book) ? '' : 'aria-disabled="true"'}>${Icons.svg('power', { size: 22 })}<span>Power${powersOpen(book) ? '' : `<br><i>from </i>round ${book.rules.powerFrom}`}</span></button>` : ''}
      ${book.over ? `<button class="end" data-do="over" style="${book.vars(book.state.winner)}"><b>Match over</b><span>${book.state.winner === book.me ? 'You won' : esc(book.name(book.state.winner)) + ' won'}</span></button>` : `<button class="end${tip && tip.ring === 'end' ? ' ring' : ''}" ${book.online && !mine ? 'disabled' : ''} data-do="${mine ? main[0] : 'hurry'}" style="${book.vars(READ.current(book.state))}"><b>${mine ? main[1] : book.online ? 'Wait' : 'Skip ahead'}</b><span>${mine ? main[2] : playing}</span></button>`}`;
  }

  /* ================================================================== SHEETS (each returns html) */
  function terrainNote(book, terrain, owner) { const a = book.army(owner == null ? book.me : owner), n = (a && a.notes || {})[terrain] || ((book.troops.terrain || {})[terrain] || {}).note; return n ? `<p class="gnote">${esc(n)}</p>` : ''; }
  const terrainName = (book, k) => { const n = ((book.troops.terrain || {})[k] || {}).name; return n && n !== k ? n : k === 'open' ? 'Open ground' : k.charAt(0).toUpperCase() + k.slice(1); };
  function troopCard(book, t, owner, o) {
    o = o || {}; const u = book.unit(t.unit);
    const tag = o.btn ? 'button' : 'div';
    return `<${tag} class="tc ${o.cls || ''}" ${o.btn ? `data-do="${o.btn}" data-id="${esc(t.id)}" aria-pressed="${!!o.on}"` : ''}>
      <span class="face">${block(book, t.unit, owner, o.size || 46)}${chevron(book, t)}${o.mark || ''}</span><span class="nm">${esc(u.name)}</span>${pips(t.hp, u.hp)}${o.note ? `<span class="nt ${o.noteCls || ''}">${o.note}</span>` : ''}</${tag}>`;
  }
  function continentLine(book, t) {
    const c = book.map.continents.find(q => q.id === t.continent); if (!c) return ''; const all = book.map.territories.filter(q => q.continent === c.id), own = all.filter(q => book.land(q.id).owner === book.me).length;
    return `<span>${own === all.length ? `All of <b>${esc(c.name)}</b> is yours` : `<b>${esc(c.name)}</b>, you hold ${own} of ${all.length}`}</span><span class="inc">${own === all.length ? 'Extra' : 'All gives'} ${resLine(c.bonus, '', 16)}</span>`;
  }

  const nextTo = (book, a, b) => { const t = book.lands[a]; return (t.adj || []).concat(t.sea || []).includes(b); };
  const thirsty = (book, q) => ((book.unit(q.unit).upkeep || {}).oil || 0) > (READ.res(book.state, book.me).oil || 0);
  /* one sentence on why nobody here can be sent anywhere; empty when somebody can */
  function idle(book, id) {
    const L = book.land(id), T = L.troops, ph = book.state.phase; if (L.owner !== book.me || !book.mine() || !T.length || Object.keys(book.targets(id)).length) return '';
    if (T.length === 1) return 'One troop must always stay on each land.' + (ph === 'buy' ? ' Buy or move more here to go on from it.' : ' This one cannot leave.');
    const next = book.map.territories.filter(t => nextTo(book, id, t.id) && book.land(t.id).owner !== book.me);
    if (ph !== 'fortify' && next.length && next.every(t => pactWith(book, book.land(t.id).owner))) return 'Every land next to this one is under a truce with you.';
    if (T.every(q => q.acted)) return ph === 'war' ? 'These troops are done for this turn.' : ph === 'buy' ? 'These troops have moved, and no enemy is next to them.' : 'These troops have moved. Each moves once.';
    if (ph === 'fortify') return 'No other land of yours is in reach with room.';
    return !next.length ? 'No enemy is next to this land.' : T.some(q => thirsty(book, q)) ? 'No oil left. Tanks and Aircraft cannot attack without it.' : 'These troops cannot attack the lands next to them.';
  }

  function territorySheet(book, id, ui) {
    const t = book.lands[id], L = book.land(id), mine = L.owner === book.me, ready = book.ready(id), tg = book.targets(id);
    const sel = ui.troop && L.troops.find(q => String(q.id) === ui.troop), over = q => mine && book.mine() && q.acted;      // a troop that has moved may still attack
    const cards = L.troops.map(q => troopCard(book, q, L.owner, { btn: 'troop', on: sel === q, cls: (sel === q ? 'on ' : '') + (over(q) && !ready.includes(q) ? 'spent' : ''), size: 40, note: !over(q) ? '' : book.state.phase === 'war' ? 'Done' : 'Moved', mark: q.dry ? Icons.svg('cutoff', { size: 16, title: 'No oil, can only defend', cls: 'mk' }) : q.hp < book.unit(q.unit).hp ? Icons.svg('damaged', { size: 16, title: 'Damaged', cls: 'mk' }) : q.dug ? Icons.svg('dugin', { size: 16, title: 'Dug in', cls: 'mk' }) : '' })).join('');
    const empty = Math.max(0, book.stack - L.troops.length);
    const u = sel && book.unit(sel.unit);
    const detail = sel ? `<div class="detail"><p><b>${esc(u.name)}</b> <span class="rn">${esc(book.rankName(sel.xp))}, health ${sel.hp} of ${u.hp}</span></p>${points(u, book)}</div>` : '';
    let go = '';
    const btn = (from, to, kind, big, small, off) => `<button class="go ${kind}" data-do="${kind === 'strike' ? 'strike' : kind === 'move' && tg[to].move.units.length === 1 ? 'moveall' : 'order'}" data-from="${from}" data-to="${to}" ${off ? 'disabled' : ''} style="${book.vars(kind === 'move' ? book.me : book.land(to).owner)}">${big}<span>${small}</span></button>`;
    const guns = (from, to) => { const c = book.crew(from, to, 'strike'); return count(c.length, 'gun'); };
    if (mine && Object.keys(tg).length) {
      const to = k => Object.keys(tg).filter(x => tg[x][k]), sec = (title, list) => list.length ? `<h3>${title}</h3><div class="gos">${list.join('')}</div>` : '';
      go = sec('Attack', to('attack').map(x => [x, ui.odds(id, x, book.crew(id, x, 'attack'))]).sort((a, b) => b[1] - a[1]).map(([x, v]) => btn(id, x, 'attack', `<b>${pct(v)}</b>`, esc(book.lands[x].name))))
        + sec('Bombard from here', to('strike').map(x => btn(id, x, 'strike', Icons.svg('strike', { size: 18 }), `${esc(book.lands[x].name)}, ${guns(id, x)}`)))
        + sec('Move to', to('move').map(x => { const full = !book.crew(id, x, 'move').length; return btn(id, x, 'move', Icons.svg('move', { size: 18 }), esc(book.lands[x].name) + (full ? ', full' : ''), full); }));
    } else if (mine) { const w = idle(book, id); go = w && `<p class="quiet">${esc(w)}</p>`;
    } else if (book.mine()) {
      const src = book.map.territories.filter(q => (book.targets(q.id)[id] || {}).attack), far = book.map.territories.filter(q => (book.targets(q.id)[id] || {}).strike);
      const shells = far.length ? `<h3>Bombard it from</h3><div class="gos">${far.map(q => btn(q.id, id, 'strike', Icons.svg('strike', { size: 18 }), `${esc(q.name)}, ${guns(q.id, id)}`)).join('')}</div>` : '';
      go = src.length ? `<h3>Attack from</h3><div class="gos">${src.map(q => { const crew = book.crew(q.id, id, 'attack'); return `<button class="go attack" data-do="order" data-from="${q.id}" data-to="${id}" style="${book.vars(book.me)}"><b>${pct(ui.odds(q.id, id, crew))}</b><span>${esc(q.name)}, ${count(crew.length, 'troop')}</span></button>`; }).join('')}</div>` + shells : shells || `<p class="quiet">${book.state.phase === 'fortify' ? 'You have finished attacking this turn.' : 'None of your troops can reach it now.'}</p>`;
    }
    if (!mine && pactWith(book, L.owner)) go = truceLine(book, L.owner) + `<div class="gos"><button class="txt" data-do="rival" data-id="${L.owner}">Break the truce…</button></div>`;
    else if (truceCan(book).offer.includes(L.owner)) go += `<div class="gos"><button class="txt" data-do="rival" data-id="${L.owner}">Offer ${esc(book.name(L.owner))} a truce…</button></div>`;
    const buyable = mine && book.mine() && !book.buyClosed && ui.places().includes(id) && book.free(id) > 0;
    return tab(book, L.owner, t.name, (t.capital ? Icons.svg('capital', { size: 20, title: 'Capital' + (t.city ? ': ' + t.city : ''), cls: 'capm' }) : '') + `<small>${t.capital && t.founder != null ? (t.founder === book.me ? 'Your home capital' : 'Capital of ' + esc(book.name(t.founder))) + (L.owner !== t.founder ? ', held by ' + esc(L.owner === book.me ? 'you' : book.name(L.owner)) : '') : L.owner == null ? 'No owner' : mine ? 'Yours' : esc(book.name(L.owner))}${!mine && book.army(L.owner) ? ', ' + esc(book.army(L.owner).name) : ''}</small>`) +
      `<div class="body"><div class="facts"><div class="ter">${Icons.svg(t.terrain, { size: 26 })}<div><div class="tl"><b>${esc(terrainName(book, t.terrain))}</b><span class="inc">Pays ${resLine(book.pays(t, L.owner == null ? book.me : L.owner)) || 'nothing'}</span></div>${t.capital ? '<p class="gnote">Capital: pays 1 of everything each turn.</p>' : terrainNote(book, t.terrain, L.owner)}</div></div>
      <p class="tl cont">${continentLine(book, t)}</p></div>
      <div class="cards">${cards}${mine ? (buyable && empty ? `<button class="tc slot buy" data-do="buyat" data-id="${id}"><span class="face">${Icons.svg('plus', { size: 22 })}</span><span class="nm">Buy here</span><span class="nt">${count(empty, 'free slot')}</span></button>` : empty ? `<div class="tc slot"><span class="face"></span><span class="nm">${count(empty, 'free slot')}</span></div>` : '') : !L.troops.length ? '<p class="quiet wide">Nobody is guarding it. A troop that can hold land may walk in.</p>' : ''}</div>${detail}${go}${mine ? '' : armyCard(book.army(L.owner))}</div>`;
  }

  function buySheet(book, ui) {
    const at = ui.at, R = READ.res(book.state, book.me), spent = ui.spent(), here = ui.basket.filter(b => b.at === at), places = ui.places(), room = at ? book.free(at) - here.length : 0;
    const left = r => (R[r] || 0) - (spent[r] || 0);
    const rows = book.list(book.me).map(u => {
      const price = RES.map(r => [r, book.price(u.id)[r] || 0]).filter(c => c[1]), n = here.filter(b => b.unit === u.id).length, lack = price.filter(c => left(c[0]) < c[1]); const ok = !lack.length && room > 0 && ((book.legal && book.legal.buy) || []).some(b => b.unit === u.id && b.territories.includes(at));
      const spot = ((book.legal && book.legal.buy) || []).find(b => b.unit === u.id), here2 = !spot || spot.territories.includes(at); const why = !here2 ? 'Cannot be built here' : room > 0 && lack.length ? 'Needs ' + list(lack.map(c => (c[1] - left(c[0])) + ' more ' + c[0])) : '';
      return `<li class="${n ? 'in' : ''}"><div class="top">${block(book, u.id, book.me, 48)}<div class="id"><b>${esc(u.name)}</b>${onlyYours(u)}<span class="cost">${resLine(book.price(u.id))}</span></div>
        <div class="step"><button data-do="less" data-id="${esc(u.id)}" aria-label="One ${esc(u.name)} fewer" ${n ? '' : 'disabled'}>${Icons.svg('minus', { size: 18 })}</button><output>${n}</output><button data-do="more" data-id="${esc(u.id)}" aria-label="One ${esc(u.name)} more" ${ok ? '' : 'disabled'}>${Icons.svg('plus', { size: 18 })}</button></div></div>
        ${points(u, book)}${why ? `<p class="why">${esc(why)}</p>` : ''}</li>`;
    }).join('');
    const N = ui.basket.length;
    return tab(book, book.me, 'Buy troops') + `<div class="places" role="group" aria-label="Where the troops appear">${places.map(p => `<button data-do="at" data-id="${p}" class="${p === at ? 'on' : ''}" aria-pressed="${p === at}"><b>${esc(book.lands[p].name)}</b><span>${count(book.free(p) - ui.basket.filter(b => b.at === p).length, 'free slot')}</span></button>`).join('') || '<p class="quiet">You have nowhere to build this turn.</p>'}</div>
      ${at && room <= 0 ? `<p class="full">${esc(book.lands[at].name)} is full: ${book.stack} troops at most.${places.some(p => book.free(p) > ui.basket.filter(b => b.at === p).length) ? ' Tap another land above.' : ''}</p>` : ''}<ul class="body shop">${rows}</ul><footer class="foot"><div class="left"><span>Left after buying</span><div>${RES.map(r => `<span class="res">${Icons.svg(r, { size: 18, title: RES_NAME[r] })}<b>${left(r)}</b></span>`).join('')}</div></div><button class="btn" data-do="paybuy" ${N ? '' : 'disabled'}>${N ? 'Buy ' + count(N, 'troop') : 'Pick troops'}</button></footer>`;
  }

  function orderSheet(book, ui) {
    const { from, to, kind } = ui.order, A = book.land(from), D = book.land(to), t = book.lands[to]; const move = book.targets(from)[to][kind], all = move.units, most = book.most(from, to, kind), picked = A.troops.filter(q => ui.picked.has(q.id)), war = kind !== 'move';
    const chance = war && picked.length ? ui.odds(from, to, picked.map(q => q.id), kind) : 0; const n = picked.length; const canHold = picked.some(q => book.unit(q.unit).capture !== false);
    const hint = q => { if (!war || !D.troops.length) return {}; const u = book.unit(q.unit), a = D.troops.reduce((n, d) => n + ((u.strong || []).includes(book.base(d.unit)) ? 1 : 0) - ((u.weak || []).includes(book.base(d.unit)) ? 1 : 0), 0); return a > 0 ? { note: 'Strong here', noteCls: 'good' } : a < 0 ? { note: 'Weak here', noteCls: 'bad' } : {}; };
    const burn = war ? picked.reduce((n, q) => n + ((book.unit(q.unit).upkeep || {}).oil || 0), 0) : 0;
    const cards = A.troops.filter(q => all.includes(q.id)).map(q => { const on = ui.picked.has(q.id); return troopCard(book, q, book.me, Object.assign({ btn: 'pick', on, cls: on ? 'on' : 'off', size: 42, mark: on ? Icons.svg('check', { size: 16, cls: 'mk' }) : '' }, on ? hint(q) : { note: 'Stays' })); }).join('');
    /* those who cannot go are shown too, with the reason */
    const barred = q => q.acted && book.state.phase !== 'buy' ? 'Done' : war && ((book.troops.terrain[t.terrain] || {}).bars || []).includes(q.unit) ? 'No mountains' : war && thirsty(book, q) ? 'No oil' : !nextTo(book, from, to) ? 'Too far' : 'Stays';
    const rest = A.troops.filter(q => !all.includes(q.id)).map(q => troopCard(book, q, book.me, { cls: 'spent', size: 42, note: barred(q) })).join('');
    const stay = A.troops.length - n;
    const word = !n ? 'Pick at least one troop' : !canHold ? 'These troops cannot take land' : chance === FREE ? 'Nobody is there to stop you' : chance >= .85 ? 'Very likely to win' : chance >= .6 ? 'Likely to win' : chance >= .4 ? 'Could go either way' : chance >= .15 ? 'Likely to lose' : 'Very likely to lose';
    return tab(book, D.owner == null && war ? null : D.owner, (war ? 'Attack ' : 'Move to ') + t.name) + `<div class="body">` +
      (war ? `<div class="foe"><div class="mini" style="${book.vars(D.owner)}">${D.troops.map(d => `<span class="m">${block(book, d.unit, D.owner, 38)}${pips(d.hp, book.unit(d.unit).hp)}${chevron(book, d, 13)}</span>`).join('') || '<p class="quiet">Nobody is guarding it.</p>'}</div><div class="ter">${Icons.svg(t.terrain, { size: 24 })}<div><b>${esc(terrainName(book, t.terrain))}</b>${terrainNote(book, t.terrain)}</div></div></div>
        <div class="front" role="img" aria-label="Win chance ${pct(chance)}" style="--w:${Math.max(4, Math.min(chance === 1.5 ? 100 : 96, chance * 100))}%;${book.vars(book.me)};--dc:${book.color(D.owner)}"><i></i><b>${n ? pct(chance) : '–'}</b></div><p class="odd">${n && chance !== FREE ? '<b>Win chance</b> ' : ''}${word}</p>` : `<p class="quiet">${esc(t.name)} has ${count(book.free(to), 'free slot')}. Tap a troop to leave it behind.</p>`) +
      `<div class="hd"><h3>From ${esc(book.lands[from].name)}</h3><button class="txt" data-do="pickall">${n >= most ? 'Pick none' : 'Pick all'}</button></div><div class="cards">${cards}${rest}</div></div>
      <footer class="foot"><div class="left"><span>${stay ? count(stay, 'troop stays', 'troops stay') + ' behind' : 'Nobody stays behind'}${most < all.length && n >= most ? '. Tap another to swap.' : ''}${burn ? `<br>Burns ${burn} oil` : ''}</span></div><button class="btn" data-do="send" ${n && (!war || canHold || !D.troops.length) ? '' : 'disabled'}>${war ? 'Attack' : 'Move'}${n ? ' with ' + n : ''}</button></footer>`;
  }

  function tradeSheet(book, ui) {
    const R = READ.res(book.state, book.me), k = (book.rules.bank || {}).give || 3, g = (book.rules.bank || {}).get || 1; const ok = book.mine() && book.legal && book.legal.trade !== false && ui.give && ui.get && ui.give !== ui.get && R[ui.give] >= k;
    const row = (key, title, dis) => `<h3>${title}</h3><div class="four">${RES.map(r => `<button data-do="${key}" data-id="${r}" class="${ui[key] === r ? 'on' : ''}" aria-pressed="${ui[key] === r}" ${dis(r) ? 'disabled' : ''}>${Icons.svg(r, { size: 26 })}<b>${RES_NAME[r]}</b><span>${key === 'give' ? 'You have ' + (R[r] || 0) : 'Get ' + g}</span></button>`).join('')}</div>`;
    return tab(book, book.me, 'Trade') + `<div class="body">${row('give', 'Give ' + k, r => (R[r] || 0) < k)}${row('get', 'For ' + g, r => r === ui.give)}</div><footer class="foot"><div class="left"><span>${!book.mine() ? 'You can trade on your turn.' : book.buyClosed ? 'You can trade only before your first attack. Wait for your next turn.' : RES.some(r => (R[r] || 0) >= k) ? 'As often as you like, until your first attack.' : `You need ${k} of one kind to trade.`}</span></div><button class="btn" data-do="paytrade" ${ok ? '' : 'disabled'}>${ok ? `Trade ${k} ${ui.give} for ${g} ${ui.get}` : 'Pick two'}</button></footer>`;
  }

  function guideScreen(book, ui) {
    return `<header class="tab" style="${book.vars(book.me)}"><h2><span>Your six troops</span></h2><button class="x" data-do="close" aria-label="Close">${Icons.svg('close', { size: 20 })}</button></header>
      <div class="body six"><p class="rule"><b>Every die:</b> 4 or more is a hit. <span class="good">Strong: 3 or more.</span> <span class="bad">Weak: only 5 or more.</span></p>${armyCard(book.army(book.me))}${book.list(book.me).map(u => `<article>${block(book, u.id, book.me, 60)}<div><h3>${esc(u.name)}${onlyYours(u)}</h3><div class="cost">${resLine(book.price(u.id))}<span class="hpz">${pips(u.hp, u.hp)}</span></div>${points(u, book)}</div></article>`).join('')}</div>${ui.extra || ''}`;
  }

  /* ================================================================== TRUCES
     state.truces = {offers: [{from, to}], pacts: [{a, b, left}]} (missing until somebody uses one), legal.truces = {offer, answer, end}: player numbers. */
  const NONE = { offers: [], pacts: [], offer: [], answer: [], end: [] };
  const trucesOn = book => book.rules.truceRounds > 0 && READ.players(book.state).length > 2;
  const trucesOf = book => book.state.truces || NONE, truceCan = book => (book.mine() && book.legal && book.legal.truces) || NONE;
  const pactWith = (book, q) => q == null || q === book.me ? null : trucesOf(book).pacts.find(x => (x.a === book.me && x.b === q) || (x.b === book.me && x.a === q)) || null;
  const offered = (book, from, to) => trucesOf(book).offers.some(x => x.from === from && x.to === to);
  const rounds = n => count(n, 'round');
  const rivalTag = (book, i, p) => i === book.me || p.alive === false || !(trucesOn(book) || book.army(i)) ? 'span' : `button data-do="rival" data-id="${i}"`;
  const truceSay = (book, i) => { const x = pactWith(book, i); return x ? `, truce, ${rounds(x.left)} left` : ''; };
  const truceMark = (book, i) => { const x = pactWith(book, i), t = x ? x.left : offered(book, i, book.me) ? '!' : offered(book, book.me, i) ? '?' : ''; return t === '' ? '' : `<i class="tr">${Icons.svg('truce', { size: 13 })}${t}</i>`; };
  const truceLine = (book, q) => `<div class="truce">${Icons.svg('truce', { size: 26 })}<p><b>Truce with ${esc(book.name(q))}: ${rounds(pactWith(book, q).left)} left</b><br>You cannot attack or bombard each other.</p></div>`;
  /* breaking a truce costs this much, and it must all be in hand */
  const trucePrice = book => Object.fromEntries(RES.map(r => [r, book.rules.trucePrice || 0]));
  const truceLack = book => { const R = READ.res(book.state, book.me), o = {}; RES.forEach(r => { const n = (book.rules.trucePrice || 0) - (R[r] || 0); if (n > 0) o[r] = n; }); return o; };

  /* one rival: what they hold, the truce between you, and their army */
  function rivalSheet(book, ui) {
    const q = ui.id, n = esc(book.name(q)), can = truceCan(book), x = pactWith(book, q), T = book.map.territories.filter(t => book.land(t.id).owner === q), caps = T.filter(t => t.capital).length, lack = words(truceLack(book));
    const other = trucesOf(book).pacts.filter(p => p !== x && (p.a === q || p.b === q)).map(p => `${esc(book.name(p.a === q ? p.b : p.a))} (${rounds(p.left)} left)`), alive = READ.players(book.state).filter(p => p.alive !== false).length;
    const say = (title, text) => `<div class="truce">${Icons.svg('truce', { size: 26 })}<p><b>${title}</b><br>${text}</p></div>`, btn = (act, label, cls) => `<button class="btn ${cls || ''}" data-do="${act}" data-id="${q}">${label}</button>`;
    let body, foot = '';
    if (!trucesOn(book)) body = '';
    else if (x && ui.sure && can.end.includes(q)) { body = say(`Break the truce with ${n}?`, `You pay them ${resLine(trucePrice(book), '', 16)}. Everyone is told. Then you may attack them at once.`); foot = btn('trucekeep', 'Keep it', 'ghost') + btn('trucebreak', 'Break the truce'); }
    else if (x) { body = truceLine(book, q); if (can.end.includes(q)) foot = btn('trucesure', 'Break the truce…', 'ghost');
      else if (book.mine() && book.state.phase !== 'fortify' && lack) { body += `<p class="quiet">Breaking it costs ${book.rules.trucePrice} of each resource. <b class="bad">You are missing ${lack}.</b></p>`; foot = '<button class="btn" disabled>Break the truce</button>'; }
      else body += `<p class="quiet">${book.mine() ? 'Your attacks are over this turn, so it can be broken on your next turn.' : 'It can be broken on your own turn.'}</p>`; }
    else if (offered(book, q, book.me)) { body = say(`${n} offers a truce`, `No attacks between you for ${rounds(book.rules.truceRounds)}.`); if (can.answer.includes(q)) foot = btn('truceno', 'Refuse', 'ghost') + btn('truceyes', 'Accept'); else body += '<p class="quiet">You can answer on your turn.</p>'; }
    else if (offered(book, book.me, q)) body = say('Your offer is open', `${n} answers on their next turn. If they do not, it lapses. If you attack them first, it is off.`);
    else { body = say(`Offer ${n} a truce?`, `If they accept, neither of you can attack or bombard the other for ${rounds(book.rules.truceRounds)}.`); if (can.offer.includes(q)) foot = btn('truceoffer', 'Offer a truce');
      else body += `<p class="quiet">${alive < 3 ? 'Only two players are left, so there can be no truce.' : !book.mine() ? 'You can offer it on your turn.' : book.state.phase !== 'buy' ? 'You can offer it in step 1, Build and move.' : 'The two of you hold every capital, so there can be no truce.'}</p>`; }
    return tab(book, q, book.name(q), `<small>${count(caps, 'capital')}, ${count(T.length, 'land')}</small>`) + `<div class="body">${body}${other.length ? `<p class="quiet">Also has a truce with ${list(other)}.</p>` : ''}${powersOn(book) ? `<p class="quiet">${powerPast(book, q)}</p>` : ''}${ui.sure ? '' : armyCard(book.army(q))}</div>${foot ? `<footer class="foot">${foot}</footer>` : ''}`;
  }

  /* an offer that waits for an answer: a small card under the top bar. The map stays usable, and playing on is an answer too */
  function offerCard(book) {
    const q = truceCan(book).answer[0]; if (q == null) return '';
    return `<div class="offer" role="group" aria-label="Offer of a truce" style="${book.vars(q)}"><span class="em2">${Icons.emblemSvg(q, 18)}</span><p><b>${esc(book.name(q))} offers a truce</b><br>No attacks for ${rounds(book.rules.truceRounds)}</p><button data-do="truceno" data-id="${q}">Refuse</button><button class="yes" data-do="truceyes" data-id="${q}">Accept</button></div>`;
  }

  /* one line for each piece of truce news, from this player's side; '' = not worth a line */
  function truceNews(book, e) {
    const mine = e.player === book.me, on = e.enemy === book.me, A = book.name(e.player), B = book.name(e.enemy), foe = mine ? B : A;
    switch (e.kind) {
      case 'offer': return mine ? `Truce offered to ${B}. They answer on their turn.` : '';
      case 'accept': return mine ? `Truce with ${B}: no attacks for ${rounds(e.left)}` : on ? `${A} accepts your truce for ${rounds(e.left)}` : `${A} and ${B} made a truce`;
      case 'refuse': return mine ? `You refused the truce with ${B}` : on ? `${A} refuses your truce` : '';
      case 'lapse': return mine ? (e.reason === 'attack' ? `You attacked ${B}, so your truce offer is off` : '') : on && e.reason !== 'attack' ? `${A} did not answer your truce offer` : '';
      case 'broken': return mine ? `You broke the truce with ${B}. You may attack them now.` : on ? `${A} broke the truce with you${e.paid && words(e.paid) ? ` and paid ${words(e.paid)}` : ''}!` : `${A} broke the truce with ${B}`;
      case 'over': return !mine && !on || e.reason === 'out' ? '' : e.reason === 'time' ? `Your truce with ${foe} has run out` : e.reason === 'two' ? `Only you and ${foe} are left: the truce is over` : `You and ${foe} hold every capital: the truce is over`;
    }
    return '';
  }

  /* ================================================================== COMMANDER POWERS
     rules.powers = [{id, name, text, does}], rules.powerFrom = the first round (0 = none in this match).
     state.powers = {player: {id, turn, at}} (missing until somebody uses one), legal.powers = [{id, at: [lands]}] ("at" is missing when it needs no land).
     Pictures and words hang on "does", what the power is able to do, so another power of the same kind needs no change here. */
  const powersOn = book => book.rules.powerFrom > 0 && (book.rules.powers || []).length > 0;
  const powersOpen = book => READ.round(book.state) >= book.rules.powerFrom;
  const powerOf = (book, id) => (book.rules.powers || []).find(w => w.id === id) || { id, name: id, text: '', does: 'power' };
  const powerUsed = (book, p) => (book.state.powers || {})[p] || null;
  const powerNow = (book, id) => ((book.mine() && book.legal && book.legal.powers) || []).find(w => w.id === id) || null;
  const powerPast = (book, p) => { const u = powerUsed(book, p); return u ? `Used ${esc(powerOf(book, u.id).name)}${u.at ? ' on ' + esc(book.lands[u.at].name) : ''} in round ${u.turn}.` : 'Has not used a power yet.'; };
  const damaged = book => book.map.territories.flatMap(t => book.land(t.id).owner === book.me ? book.land(t.id).troops.filter(q => q.hp < book.unit(q.unit).hp).map(q => ({ ...q, at: t.id })) : []);

  function powerSheet(book) {
    const open = powersOpen(book), say = !open ? `You can use one of these from round ${book.rules.powerFrom}, once in the whole match.` : !book.mine() ? 'You can use one of these on your turn, once in the whole match.' : 'Choose one. You get one in the whole match, and everyone will see it.';
    const none = { bomb: book.state.phase === 'fortify' ? 'Your attacks are over this turn.' : 'No rival land can be bombed now.', troops: 'None of your lands has room.' };
    return tab(book, book.me, 'Your one power') + `<div class="body"><p class="quiet">${say}</p><div class="pwrs">${book.rules.powers.map(w => { const can = powerNow(book, w.id); return `<button data-do="powerpick" data-id="${esc(w.id)}" ${can ? '' : 'disabled'}><span class="pic">${Icons.svg(w.does, { size: 30 })}</span><span class="tx"><b>${esc(w.name)}</b>${esc(w.text)}${!can && open && book.mine() && none[w.does] ? `<i>${none[w.does]}</i>` : ''}</span></button>`; }).join('')}</div></div>`;
  }

  /* pick a marked land, look once more, then do it: it works only once, so the last tap is always a separate one */
  function powerAtSheet(book, ui) {
    const w = powerOf(book, ui.power), can = powerNow(book, w.id), t = ui.at && book.lands[ui.at], L = t && book.land(ui.at);
    const mini = (T, owner) => `<div class="mini" style="${book.vars(owner)}">${T.map(d => `<span class="m">${block(book, d.unit, owner, 36)}${pips(d.hp, book.unit(d.unit).hp)}</span>`).join('')}</div>`;
    let body = '', go = '';
    if (can && can.at && !t) body = `<p class="pwat">${Icons.svg(w.does, { size: 24 })}<span>${ui.why ? esc(ui.why) : `Tap one of the marked lands${w.does === 'bomb' ? ' to bomb it' : ''}.`}</span></p><p class="quiet">${esc(w.text)}</p>`;
    else if (w.does === 'bomb') { body = `<p class="pwat"><span><b>${esc(t.name)}, ${esc(book.name(L.owner))}</b></span></p>${mini(L.troops, L.owner)}<p class="quiet">${ui.why ? esc(ui.why) : `${count(w.dice, 'die', 'dice')} for each troop, ${w.need} or more takes 1 health. The last troop survives.${book.state.phase === 'buy' ? ' This is an attack: buying ends for this turn.' : ''}`}</p>`; go = `Bomb ${esc(t.name)}`; }
    else if (w.does === 'troops') { body = `<p class="pwat"><span><b>${esc(t.name)}</b></span></p>${mini(L.troops.concat(w.troops.map(u => Engine.side(book.state, book.me).own[u] || u).map(u => ({ unit: u, hp: book.unit(u).hp }))), book.me)}<p class="quiet">${ui.why ? esc(ui.why) : book.state.phase === 'buy' ? 'They are ready at once.' : 'This turn they can only guard.'}</p>`; go = `Send them to ${esc(t.name)}`; }
    else { const h = damaged(book); body = `<p class="pwat"><span>${h.length ? `<b>${count(h.length, 'damaged troop')}</b> will be healed.` : '<b>None of your troops is damaged now.</b>'}</span></p>${mini(h.slice(0, 14), book.me)}${w.gives ? `<p class="pwat"><span>You get</span>${resLine(w.gives)}</p>` : ''}${book.state.phase === 'buy' ? '' : '<p class="quiet">Buying is over this turn, so you spend it on your next turn.</p>'}`; go = `Use ${esc(w.name)}`; }
    return tab(book, book.me, w.name) + `<div class="body">${body}</div>${go ? `<footer class="foot"><button class="btn ghost" data-do="power">Back</button><button class="btn" data-do="powergo">${go}</button></footer>` : ''}`;
  }

  /* what happened, in words: {head, line} */
  function powerNews(book, e) {
    const w = powerOf(book, e.power), who = e.player === book.me ? 'You' : book.name(e.player), at = e.at ? book.lands[e.at].name : '';
    if (e.hits) { const dead = e.hits.filter(h => !h.hp).length, hurt = e.hits.filter(h => h.hp && h.hp < h.was).length;
      return { head: `${who} used ${w.name} on ${at}`, line: (e.enemy === book.me ? 'Your troops: ' : '') + (dead || hurt ? list([dead ? `${dead} destroyed` : '', hurt ? `${hurt} damaged` : ''].filter(Boolean)) : 'every bomb missed') }; }
    if (e.healed) return { head: `${who} used ${w.name}`, line: [e.healed.length ? `${count(e.healed.length, 'troop')} healed` : '', w.gives ? (RES.every(r => w.gives[r] === w.gives[RES[0]]) ? `${w.gives[RES[0]]} of each resource` : words(w.gives)) : ''].filter(Boolean).join(', ') || 'nobody was hurt' };
    return { head: `${who} used ${w.name} in ${at}`, line: `${count(e.troops.length, 'new troop')} there` };
  }
  const powerMarks = (book, e) => { const icon = powerOf(book, e.power).does, vars = book.vars(e.player), one = (id, text) => ({ id, icon, text, vars }); if (e.hits) return [one(e.at, '−' + e.hits.reduce((n, h) => n + h.was - h.hp, 0))]; if (e.troops) return [one(e.at, '+' + e.troops.length)];
    const n = {}; (e.healed || []).forEach(h => { n[h.at] = (n[h.at] || 0) + 1; }); return Object.keys(n).map(id => one(id, '' + n[id])); };

  /* the dice of an air strike, for everyone to read */
  function powerShowSheet(book, ui) {
    const e = ui.e, w = powerOf(book, e.power), said = powerNews(book, e);
    return tab(book, e.player, `${w.name}: ${book.lands[e.at].name}`) + `<div class="body"><p class="pwat">${Icons.svg(w.does, { size: 24 })}<span><b>${esc(said.head)}</b><br>${esc(said.line.charAt(0).toUpperCase() + said.line.slice(1))}. Dark die: a hit, ${e.need} or more.</span></p>
      <div class="cards">${e.hits.map(h => `<div class="tc${h.hp ? '' : ' spent'}"><span class="face">${block(book, h.unit, e.enemy, 40)}</span><span class="nm">${esc(book.unit(h.unit).name)}</span>${pips(h.hp, book.unit(h.unit).hp)}<span class="dd">${h.rolls.map(r => Icons.die(r, 24, r >= e.need ? 'yes' : 'no')).join('')}</span><span class="nt ${h.hp < h.was ? 'bad' : ''}">${!h.hp ? 'Destroyed' : h.hp < h.was ? `Lost ${h.was - h.hp}` : 'Not hit'}</span></div>`).join('')}</div></div>`;
  }

  /* ================================================================== WHILE YOU WAITED
     What Engine.recap found, in one short line each: {who: the players whose colours stand in front, say, more, bad: it hurts, at: lands to look at, rival: whose card to open} */
  const RECAP = 5;
  const andNow = (book, x) => x.now !== x.p && x.now !== book.me ? ` ${x.now == null ? 'Nobody' : book.name(x.now)} holds it now.` : '';
  const lands = (book, at) => list(at.map(id => book.lands[id].name));
  /* a capital in the words of its history: whose it was at the start, and from whom it was taken */
  function capitalSay(book, p, e, id) {
    const f = book.lands[id].founder, n = book.lands[id].name, their = f === book.me ? 'your' : f == null ? 'the' : book.name(f) + '’s';
    return f === p ? `${book.name(p)} took back ${p === book.me ? 'your' : 'their'} capital, ${n}` : `${book.name(p)} took ${their} capital, ${n}${e != null && e !== f ? ', from ' + (e === book.me ? 'you' : book.name(e)) : ''}`;
  }
  function recapLine(book, x) {
    const n = x.at.length, fell = x.dead ? `${count(x.dead, 'troop')} of yours fell` : 'None of your troops fell';
    switch (x.k) {
      case 'lost': return { who: [x.p], bad: true, at: x.at, say: x.home ? capitalSay(book, x.p, book.me, x.at[0]) : n === 1 ? `${book.name(x.p)} took ${lands(book, x.at)} from you` : `${book.name(x.p)} took ${n} lands from you`, more: n > 1 ? lands(book, x.at) : andNow(book, x).trim() };
      case 'broken': return { who: [x.p], bad: true, at: [], rival: x.p, say: `${book.name(x.p)} broke the truce with you` };
      case 'held': return { who: x.by, at: x.at, say: x.n === 1 ? `You held ${lands(book, x.at)} against ${book.name(x.by[0])}` : n === 1 ? `You held ${lands(book, x.at)} against ${x.n} attacks` : `You held off ${x.n} attacks`, more: (n > 1 ? lands(book, x.at) + '. ' : '') + fell };
      case 'shell': return { who: x.by, at: x.at, say: `${x.by.length === 1 ? book.name(x.by[0]) : 'They'} bombarded ${n > 2 ? count(n, 'land') + ' of yours' : lands(book, x.at)}`, more: fell };
      case 'power': return { who: [x.p], power: x.p, bad: x.e === book.me, at: x.at, say: `${book.name(x.p)} used ${powerOf(book, x.w).name}${n ? ` ${x.e == null ? 'in' : 'on'} ${lands(book, x.at)}` : ''}`, more: x.e == null ? '' : x.e === book.me ? fell : x.dead ? `${count(x.dead, 'troop')} of ${book.name(x.e)} fell` : 'Nobody fell' };
      case 'capital': return { who: [x.p], at: x.at, say: capitalSay(book, x.p, x.e, x.at[0]) };
      case 'out': return { who: [x.p], at: x.at, say: `${book.name(x.p)} knocked ${book.name(x.e)} out of the match` };
      case 'grew': return { who: [x.p], at: x.at, say: `${book.name(x.p)} grew by ${x.n} lands, to ${x.has}` };
      case 'truce': return { who: [x.p, x.e].filter(p => p !== book.me), at: [], rival: x.p === book.me ? x.e : x.p, say: truceNews(book, { kind: x.w, player: x.p, enemy: x.e, left: x.left, reason: x.r }) };
    }
    return null;
  }
  /* If nothing touched you, one line is enough, unless somebody used the one power of the match. */
  const recapLines = (book, items) => { const all = items.map(x => Object.assign({ k: x.k }, recapLine(book, x))).filter(x => x.say); return all.slice(0, items.some(x => x.me || x.k === 'power') ? RECAP : 1); };
  /* past = {lines, at: number of the line whose place is on show} */
  function recapCard(book, past) {
    if (!past) return ''; const one = past.at != null || past.lines.length === 1, x = `<button class="x" data-do="recapok" aria-label="Close">${Icons.svg('close', { size: 18 })}</button>`;
    const row = (q, i) => `<button class="rl${q.bad ? ' bad' : ''}" data-do="recap" data-id="${i}"${past.at === i ? ' aria-expanded="false"' : ''}><span class="cs">${q.who.slice(0, 3).map(p => `<i style="${book.vars(p)}">${Icons.emblemSvg(p, 14)}</i>`).join('')}</span><span class="rt"><b>${esc(q.say)}</b>${q.more ? `<small>${esc(q.more)}</small>` : ''}</span></button>`;
    return `<div class="recap${one ? ' one' : ''}" role="group" aria-label="While you waited">${one ? '' : `<header><h3>While you waited</h3>${x}</header>`}${past.lines.map((q, i) => past.at == null || past.at === i ? row(q, i) : '').join('')}${one ? (past.at != null && past.fight ? '<button class="rw" data-do="recapwatch">Watch</button>' : '') + x : ''}</div>`;
  }
  /* The same for both kinds of match: once as each turn of yours starts, and again after a reload until it has been put away.
     kept = {was(round), now(round)}: remembers on this phone that the recap of a round was put away */
  function waited(Engine, me, kept) {
    let told = 0, fights = [];
    return {
      add(f) { fights = fights.concat(f.filter(q => q.defOwner === me)).slice(-40); },
      turn(ui, S, mine) {
        if (!mine) { if (told) { told = 0; fights = []; } return ui.recap(null); }
        if (told === S.turn) return; told = S.turn; if (kept && kept.was(S.turn)) return;
        ui.recap(Engine.recap ? Engine.recap(S, me) : [], fights, () => { if (kept) kept.now(S.turn); });
      }
    };
  }

  /* ================================================================== THE END OF A MATCH
     Who won and how, then the match in numbers that the engine counted while it was played (Engine.ending). The page adds its own buttons.
     The troops and rules are those the match was played with. o = {map, me}, as for mount */
  function ending(Engine, s, o) {
    const D = s.data, book = makeBook({ map: o.map, me: o.me, rules: D.rules, troops: Object.assign({}, D.troops, { units: D.troops.units.map(u => Object.assign({}, u)) }) }); book.state = s; const E = Engine.ending(s), w = E.winner, st = E.story, P = READ.players(s), me = book.me, own = p => book.map.territories.filter(t => book.land(t.id).owner === p), caps = p => own(p).filter(t => t.capital).length;
    const W = book.name(w), S = book.name(E.second), was = p => p === me ? 'were' : 'was', all = book.map.territories.filter(t => t.capital).length;
    const tie = { capitals: 'more capitals', land: 'more land', army: 'the stronger army' }[E.tie];
    const how = E.how === 'capitals' ? `${W} took all ${all} capitals, in round ${E.round}.` : E.how === 'last' ? `${W} ${was(w).replace('was', 'is').replace('were', 'are')} the last one standing, in round ${E.round}.`
      : E.tie ? `The last round is over. ${W} and ${S === 'You' ? 'you' : S} both had ${E.points[w]} points${tie ? `, and ${W === 'You' ? 'you' : W} had ${tie}` : ''}.` : `The last round is over. ${W} had the most points: ${E.points[w]}, ${S === 'You' ? 'you' : S} had ${E.points[E.second]}.`;
    const t = E.turning, most = 'had the most land', since = E.lead == null || (t && E.lead === E.round) ? '' : E.lead === E.round && E.round > 1 ? `${W} pulled ahead in land only in the last round.` : E.lead < st.since ? `${W} ${most} from start to finish.` : t && t.round === E.lead ? `From then on ${W === 'You' ? 'you' : W} ${most}.` : `${W} ${most} from round ${E.lead} on.`;
    const turn = t ? `<b>Turning point, round ${t.round}:</b> ${esc(capitalSay(book, w, t.from, t.at))}. ${esc(since)}` : esc(since) || (E.how === 'points' && !E.tie && E.points[w] - E.points[E.second] <= 3 ? 'It stayed close to the very end.' : '');
    const rows = P.map((p, i) => i).sort((a, b) => (b === w) - (a === w) || E.points[b] - E.points[a]), pts = E.how === 'points';
    const best = q => q ? `${Icons.svg(q.unit, { size: 18 })}<span><b>${esc(book.unit(q.unit).name)}</b> destroyed ${q.kills}${q.fell ? `, fell in round ${q.fell}` : ''}</span>` : '<span>No troop destroyed another</span>';
    const table = st ? `<table class="tale"><thead><tr><th>Player and best troop</th><th>Capitals taken</th><th>Battles won</th><th>Troops lost</th>${pts ? '<th>Points</th>' : ''}</tr></thead>${rows.map(p => { const q = st.of[p]; return `<tbody><tr><td><span class="pn"><i style="${book.vars(p)}">${Icons.emblemSvg(p, 13)}</i><b>${esc(book.name(p))}</b></span></td><td>${q.caps}</td><td>${q.won}</td><td>${q.lost}</td>${pts ? `<td>${E.points[p]}</td>` : ''}</tr><tr><td colspan="${pts ? 5 : 4}"><span class="bt1">${best(q.top)}</span></td></tr></tbody>`; }).join('')}</table>`
      : `<table class="tale"><thead><tr><th></th><th>Capitals</th><th>Land</th><th>Points</th></tr></thead>${rows.map(p => `<tbody><tr><td><span class="pn"><i style="${book.vars(p)}">${Icons.emblemSvg(p, 13)}</i><b>${esc(book.name(p))}</b></span></td><td>${caps(p)}</td><td>${own(p).length}</td><td>${E.points[p]}</td></tr></tbody>`).join('')}</table>`;
    return `<div class="won" style="${book.vars(w)}">${Icons.emblemSvg(w, 34)}<div><h2>${w === me ? 'You won the war' : esc(W) + ' won the war'}</h2><p>${esc(how)}</p></div></div>${turn ? `<p class="turning">${Icons.svg('capital', { size: 22 })}<span>${turn}</span></p>` : ''}${st && st.lands.length > 1 ? landChart(book, st, E, rows) : ''}${table}${st && st.late ? `<p class="quiet2">Counted from round ${st.since} on.</p>` : ''}`;
  }
  /* lands of every player after each round: the winner's line is the thickest, the shape at its end says whose line it is */
  function landChart(book, st, E, rows) {
    const L = st.lands, n = L.length, a = st.since - 1, W = 328, H = 150, x0 = 22, x1 = W - 44, y0 = H - 20, y1 = 10, top = Math.max(4, ...L.flat()), step = top > 24 ? 10 : top > 10 ? 5 : 2, max = Math.ceil(top / step) * step;
    const X = i => x0 + (x1 - x0) * i / (n - 1), Y = v => y0 - (y0 - y1) * v / max, f = v => v.toFixed(1); let grid = '', marks = '';
    for (let v = 0; v <= max; v += step * (max / step > 5 ? 2 : 1)) grid += `<path class="${v ? 'gl' : 'gl base'}" d="M${x0} ${f(Y(v))}H${x1}"/><text class="yt" x="${x0 - 5}" y="${f(Y(v) + 4)}">${v}</text>`;
    const last = a + n - 1, every = [1, 2, 5, 10].find(k => (last - a) / k <= 6) || 10; for (let r = a; r <= last; r++) if (r === last || (r > a && r % every === 0 && last - r >= every * .6)) marks += `<text class="xt${r === last ? ' last' : ''}" x="${f(X(r - a))}" y="${H - 4}">${r}</text>`;
    const t = E.turning, cut = t && t.round - a > 0 && t.round - a < n ? `<path class="tp" d="M${f(X(t.round - a))} ${y1 - 4}V${y0}"/>` : '';
    const lines = rows.slice().reverse().map(p => { const d = 'M' + L.map((c, i) => f(X(i)) + ' ' + f(Y(c[p]))).join('L'), k = p === E.winner ? 3.5 : 2; return `<path class="lc" style="stroke-width:${k + 1.6}" d="${d}"/><path class="ll" style="stroke:${book.color(p)};stroke-width:${k}" d="${d}"/>`; }).join('');
    /* the ends, pushed apart until no two touch */
    const ends = rows.map(p => ({ p, v: L[n - 1][p], y: Y(L[n - 1][p]) })).sort((q, r) => q.y - r.y || rows.indexOf(q.p) - rows.indexOf(r.p)), gap = 17;
    ends.forEach((q, i) => { if (i) q.y = Math.max(q.y, ends[i - 1].y + gap); }); for (let i = ends.length - 1, lim = y0 + 2; i >= 0; i--) { ends[i].y = Math.min(ends[i].y, lim); lim = ends[i].y - gap; }
    const tags = ends.map(q => `<g style="${book.vars(q.p)}" transform="translate(${x1 + 6} ${f(q.y - 8)})"><rect class="tag" width="16" height="16" rx="2"/><g class="te" transform="translate(2.5 2.5) scale(${11 / 24})">${Icons.emblem(q.p)}</g><text class="tn" x="20" y="12.5">${q.v}</text></g>`).join('');
    const say = 'Lands at the end: ' + rows.map(p => `${book.name(p)} ${L[n - 1][p]}`).join(', ');
    return `<figure class="chart"><figcaption>Lands after each round</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(say)}">${grid}${marks}${cut}${lines}${tags}</svg></figure>`;
  }

  /* ================================================================== BATTLE REPLAY
     info = {from, to, terrain, atkOwner, defOwner, attackers:[troops before], defenders:[troops before], winner:'atk|def', outcome,
             rounds:[{hits:[{by,target,roll,need,hit,dead,soaked}], heals:[{troop,hp}], note}], promoted:[{troop,name}], fled:[troopId], why}
     The fight is already decided; this only plays it back. */
  function battleScreen(host, book, info) {
    const u = id => book.unit(id).name, place = book.lands[info.to], A = info.attackers.map(t => ({ ...t, side: 'atk' })), D = info.defenders.map(t => ({ ...t, side: 'def' })), all = A.concat(D);
    const T = {}; all.forEach(t => { T[t.id] = t; t.start = t.hp; }); const mineAtk = info.atkOwner === book.me, mineDef = info.defOwner === book.me, own = s => s === 'atk' ? info.atkOwner : info.defOwner;
    const whose = s => own(s) == null ? 'The' : own(s) === book.me ? 'Your' : book.name(own(s)) + '’s', where = place ? place.name : 'the territory', whoName = p => p == null ? 'Local troops' : book.name(p);
    const label = (s, p) => p === book.me ? (s === 'atk' ? 'You attack' : 'You defend') : p == null ? 'Local troops defend' : book.name(p) + (s === 'atk' ? ' attacks' : ' defends');
    /* two lines: fighters in front, towards the enemy, guns and planes behind them. Infantry stands behind sandbags, armour is a shield that is used up */
    const LINE = { INF: 0, TNK: 1, RKT: 2, PAR: 3, ART: 4, AIR: 5 }, line2 = t => { const q = LINE[book.unit(t.unit).base || t.unit]; return q == null ? 2 : q; }, far = info.kind === 'strike';
    const trait = t => { const q = book.unit(t.unit).special || {}; return far ? '' : q.key === 'armour' ? `<span class="arm">${Icons.svg('shield', { size: 15, title: 'Armour stops a hit' }).repeat(q.value || 1)}</span>` : q.key === 'shield' ? '<span class="bags"></span>' : ''; };
    const tile = t => `<div class="bt" data-u="${esc(t.id)}">${trait(t)}<span class="art">${Icons.svg(t.unit, { size: 50 })}</span><span class="nm">${esc(u(t.unit))}</span>${pips(t.hp, book.unit(t.unit).hp)}${chevron(book, t, 14)}<span class="roll"></span></div>`;
    const side = (arr, s, p) => { const q = arr.slice().sort((a, b) => line2(a) - line2(b)), n = q.length < 4 ? q.length : Math.ceil(q.length / 2), rows = [q.slice(0, n), q.slice(n)].filter(r => r.length); if (s === 'def') rows.reverse();
      return `<section class="side ${s} r${rows.length}${p == null ? ' none' : ''}" style="${book.vars(p)}"><h3>${p == null ? '' : Icons.emblemSvg(p, 14)}${esc(label(s, p))}</h3>${rows.map(r => `<div class="row n${r.length}">${r.map(tile).join('')}</div>`).join('')}</section>`; };
    /* the ground they fight on, in the same strokes as the map */
    const G = { mountain: ['M4 58 30 14 56 58M44 66 66 30 88 66', 'M30 14 56 58H36zM66 30 88 66H71z'], city: ['', 'M8 10h26v20H8zM42 10h12v12H42zM42 28h36v14H42zM10 42h16v28H10zM34 52h22v18H34zM64 52h16v24H64z'], open: ['M8 20h40M20 28h34M52 58h34M40 66h30', ''] }[info.terrain] || ['', ''];
    const box = el('battle ' + info.terrain + (place && place.capital ? ' forcap' : ''), `<svg class="field" aria-hidden="true"><defs><pattern id="gr" width="92" height="80" patternUnits="userSpaceOnUse"><path class="r-fill" d="${G[1]}"/><path class="r-line" d="${G[0]}" stroke-width="2.5"/></pattern></defs><rect width="100%" height="100%" fill="url(#gr)"/></svg>
      <header${place && place.capital ? ` style="${book.vars(info.defOwner)}"` : ''}><h2>${place && place.capital ? Icons.svg('capital', { size: 22, title: 'Capital' }) : ''}${info.kind === 'strike' ? 'Bombarding ' : 'Battle for '}${esc(where)}</h2><span>${Icons.svg(info.terrain, { size: 18 })}${esc(terrainName(book, info.terrain))}</span></header>${side(D, 'def', info.defOwner)}
      <div class="mid" style="--ac:${book.color(info.atkOwner)};--dc:${book.color(info.defOwner)}"><div class="front2"><i></i></div><p class="ln their" aria-live="polite"></p><p class="rd" aria-live="polite"></p><p class="ln" aria-live="polite"></p></div>${side(A, 'atk', info.atkOwner)}
      <footer><button class="btn ghost" data-b="pause">${Icons.svg('pause', { size: 18 })}Pause</button><button class="btn" data-b="skip">${Icons.svg('skip', { size: 18 })}Skip to result</button></footer>`);
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Battle for ' + where);
    host.appendChild(box);
    const $ = s => box.querySelector(s), lnA = box.querySelector('.ln:not(.their)'), lnD = $('.ln.their'), cards = {}, born = Date.now(); box.querySelectorAll('[data-u]').forEach(c => { cards[c.dataset.u] = c; });
    const score = {}, luck = { atk: [0, 0], def: [0, 0] }; let skip = false, paused = false, wake = null, done = false;
    let late = 0; const hold = async ms => { let left = ms - late; late = 0; while (left > 0 && !skip) { if (paused) { await new Promise(r => { wake = r; }); continue; } const t = performance.now(); await wait(Math.min(60, left)); left -= performance.now() - t; } if (!skip) late = Math.min(150, -left); };      // a slow phone's delays are made up for
    const setHp = t => { const c = cards[t.id]; if (c) c.querySelector('.pips').outerHTML = pips(t.hp, book.unit(t.unit).hp); }, fall = () => all.filter(t => t.hp <= 0 && cards[t.id] && !cards[t.id].classList.contains('dead')).map(t => { cards[t.id].classList.add('dead'); return t.id; });
    const share = () => { const h = q => q.reduce((a, t) => a + t.hp, 0), a = h(A), d = h(D); $('.front2').style.setProperty('--w', (a + d ? a / (a + d) * 100 : 50) + '%'); };
    const seen = new Set(), apply = h => { if (seen.has(h)) return; seen.add(h); const t = T[h.target], b = T[h.by]; if (b) { luck[b.side][0] += h.hit ? 1 : 0; luck[b.side][1] += Math.max(0, 7 - h.need) / 6; } if (!t || !h.hit) return; if (h.soaked) { const q = cards[t.id] && cards[t.id].querySelector('.arm .ic'); if (q) q.remove(); return; } t.hp = h.dead ? 0 : Math.max(0, t.hp - (h.dmg || 1)); setHp(t); if (b) { const k = b.side + '|' + b.unit + '|' + t.unit; score[k] = (score[k] || 0) + 1; } };
    /* what one side did in this clash, in a few words */
    const line = hs => { const s = hs.find(h => h.soaked), k = hs.find(h => h.dead) || hs.find(h => h.hit && !h.soaked), n = hs.filter(h => h.hit && !h.soaked).length - 1; if (!k || !T[k.by] || !T[k.target]) return s && T[s.target] ? `Armour of the ${u(T[s.target].unit)} stops the hit` : 'Every shot misses';
      const many = /s$/.test(u(T[k.by].unit)) ? '' : 's'; return `${u(T[k.by].unit)} ${k.dead ? 'destroy' : 'hit'}${many} ${u(T[k.target].unit)}${n > 0 ? `, ${count(n, 'more hit')}` : ''}`; };
    const says = (s, text) => { (s === 'atk' ? lnA : lnD).innerHTML = text ? `<b>${own(s) === book.me ? 'You' : own(s) == null ? 'They' : esc(book.name(own(s)))}:</b> ${esc(text)}` : ''; };
    const clear = () => box.querySelectorAll('.fires').forEach(c => { c.classList.remove('fires'); c.querySelector('.roll').innerHTML = ''; });
    const roll = hs => hs.forEach(h => { const c = cards[h.by]; if (!c) return; const q = c.querySelector('.roll'), two = (book.unit(T[h.by].unit).dice || 1) > 1 || far, old = [...q.querySelectorAll('svg')].map(x => x.outerHTML).join(''); c.classList.add('fires'); q.classList.toggle('two', two); q.innerHTML = old + Icons.die(h.roll, two ? 24 : 32, h.hit ? 'yes' : 'no') + `<em>${h.need >= 7 ? 'no target' : h.need === 6 ? 'needs 6' : 'needs ' + h.need + '+'}</em>`; });
    const stage = root.Feel.stage(box, { card: id => cards[id], unit: id => book.unit(T[id].unit), side: id => T[id].side, color: s => book.color(own(s)), hold: ms => hold(ms), off: () => skip });
    /* the shots of a clash in the order they count: each side in turn; whoever is hit still fires back, and falls at the end */
    const turns = r => { const out = []; r.hits.forEach(h => { const s = T[h.by] ? T[h.by].side : 'atk', q = out[out.length - 1]; if (q && q.side === s && q.first === !!h.first) q.hits.push(h); else out.push({ side: s, first: !!h.first, hits: [h] }); }); return out; };
    (async function play() {
      share(); $('.rd').textContent = far ? 'The guns take aim' : 'Both sides take position'; lnA.textContent = 'White die: a miss. Dark die: a hit.'; stage.enter(A.map(t => t.id)); await hold(900);
      for (let i = 0; i < info.rounds.length; i++) { const r = info.rounds[i], q = turns(r), ms = Math.min(980, 1960 / Math.max(1, q.length)) * (i < 3 ? 1 : .75);     // a long battle speeds up
        if (!skip) { $('.rd').textContent = far ? 'Fire!' : `Clash ${i + 1}`; if (!i) says('atk', ''); }
        for (let j = 0; j < q.length; j++) { const v = q[j]; if (!skip) { clear(); roll(v.hits); await hold(ms * .2); } if (!skip) { let told = false; const t = await stage.volley(v.hits, ms / 1000, h => { apply(h); if (!told) { told = true; says(v.side, line(v.hits)); } share(); }); if (!told && !skip) says(v.side, line(v.hits)); await hold(ms * .8 - t); }
          v.hits.forEach(apply); if (!q[j + 1] || q[j + 1].first !== v.first) { const gone = fall(); if (!skip) stage.fall(gone); } }
        (r.heals || []).forEach(h => { const t = T[h.troop]; if (t) { t.hp = h.hp; setHp(t); } }); share(); if (!skip) await hold(30); }
      finish();
    })();
    function finish() {
      done = true; stage.clear(); clear(); fall(); lnD.remove(); box.classList.add('over'); const win = info.winner === 'atk', iWon = win ? mineAtk : mineDef, ws = win ? 'atk' : 'def', ls = win ? 'def' : 'atk';
      const up = info.promoted || []; up.forEach(p => { const c = cards[p.troop], t = T[p.troop]; if (!c || !t) return; t.xp = p.xp != null ? p.xp : t.xp; const k = c.querySelector('.rk'), s = Icons.svg('rank' + Math.min(2, p.rank || book.rank(t.xp) || 1), { size: 14, title: p.name, cls: 'rk' }); if (k) k.outerHTML = s; else c.insertAdjacentHTML('beforeend', s); c.classList.add('up'); });
      const head = mineAtk ? (win ? `You took ${where}` : `${where} held out`) : mineDef ? (win ? `You lost ${where}` : `You held ${where}`) : `${whoName(own(ws))} ${win ? 'took' : 'held'} ${where}`;
      /* one reason, the biggest: time ran out, nobody left to hold land, or the pairing that did the most damage, plus the dice if they were far from average */
      let why = info.why || '', duo = ''; if (!why) { const pairs = Object.keys(score).filter(k => k.startsWith(ws)).map(k => k.split('|')), sum2 = v => pairs.filter(q => q[1] === v).reduce((n, q) => n + score[q.join('|')], 0), beats = q => (book.unit(q[1]).strong || []).includes(book.unit(q[2]).base || q[2]);
        /* the kind of troop with the most hits, and whom it hit most */
        const best = pairs.sort((a, b) => sum2(b[1]) - sum2(a[1]) || score[b.join('|')] - score[a.join('|')] || beats(b) - beats(a))[0], alive = s => s.some(t => t.hp > 0);
        if (info.outcome === 'held') why = `After ${count(info.rounds.length, 'clash', 'clashes')} the defenders were still standing, so they keep it.`;
        else if (alive(ls === 'atk' ? A : D) && !(info.fled || []).length && /Lost$/.test(info.outcome || '')) why = `${ls === 'atk' && mineAtk ? 'You had' : 'They had'} nobody left who can hold land.`;
        else if (best && sum2(best[1]) > 1) { const n = sum2(best[1]), all1 = n === score[best.join('|')]; why = `${whose(ws)} ${u(best[1])} decided it: ${count(n, 'hit')}${all1 ? '' : ', most'} on ${u(best[2])}${beats(best) ? ', which it beats' : ''}.`;
          duo = `<span class="duo">${block(book, best[1], own(ws), 40)}${Icons.svg('move', { size: 20 })}${block(book, best[2], own(ls), 40)}</span>`; } else why = `${whose(ws)} troops landed ${count(luck[ws][0], 'hit')}, the other side ${luck[ls][0]}.`;
        const m = mineAtk ? 'atk' : 'def', l = luck[m]; if ((mineAtk || mineDef) && l[1] >= 2 && Math.abs(l[0] - l[1]) / l[1] >= .4) why += ` Your dice were ${l[0] > l[1] ? 'lucky' : 'unlucky'}: ${count(l[0], 'hit')}, about ${Math.round(l[1])} expected.`; }
      const lost = s => s.filter(t => t.hp <= 0).length, fell = (info.fled || []).length, me = mineAtk ? A : mineDef ? D : null, foe = mineAtk ? D : A;
      const sum = (me ? `Lost: you ${lost(me)}, them ${lost(foe)}.` : `Lost: attackers ${lost(A)}, defenders ${lost(D)}.`) + (fell ? ` ${count(fell, 'troop')} fell back.` : '') + (up.length ? ` Promoted: ${list(up.map(p => T[p.troop] ? u(T[p.troop].unit) : '').filter(Boolean))}.` : '');
      const shelled = info.outcome === 'struck', dmg = shelled ? info.rounds.reduce((n, q) => n + q.hits.filter(h => h.hit && !h.soaked && T[h.by] && T[h.by].side === 'atk').reduce((m, h) => m + (h.dmg || 1), 0), 0) : 0;
      if (shelled) { why = D.every(t => t.hp <= 0) ? 'Nobody is left there. Send a troop to walk in.' : 'The damage stays until they heal.'; }
      $('.rd').textContent = shelled ? (dmg ? `${count(dmg, 'point')} of damage` : 'Every shot missed') : head; lnA.innerHTML = `${duo}${esc(why)}<span>${esc(sum)}</span>`; $('.mid').classList.add(!me ? 'plain' : iWon ? 'won' : 'lost'); $('footer').innerHTML = `<button class="btn" data-b="close">Back to map</button>`; share(); box._t = Date.now();
    }
    return new Promise(res => box.addEventListener('click', e => { const b = e.target.closest('[data-b]'), k = b ? b.dataset.b : !done && !e.target.closest('footer') && Date.now() - born > 500 ? 'skip' : ''; if (!k) return;      // a tap anywhere skips
      if (k === 'skip') { skip = true; paused = false; stage.clear(); if (wake) wake(); } else if (k === 'pause') { paused = !paused; stage.pause(paused); b.innerHTML = paused ? Icons.svg('play', { size: 18 }) + 'Play' : Icons.svg('pause', { size: 18 }) + 'Pause'; if (!paused && wake) wake(); }
      else if (k === 'close' && done && Date.now() - box._t > 250) { box.classList.add('gone'); setTimeout(() => box.remove(), calm() ? 0 : 160); res(); } }));
  }

  /* ================================================================== MOUNT */
  function mount(rootEl, o) {
    const book = makeBook(o), cb = o.cb; rootEl.classList.add('war');
    const mapEl = el('mapbox'), top = el('topbar', null, 'header'), bot = el('botbar', null, 'nav'), sheet = el('sheet', null, 'section'), toastEl = el('toast'), newsEl = el('news'); newsEl.setAttribute('aria-live', 'polite'); toastEl.setAttribute('aria-live', 'polite'); sheet.setAttribute('role', 'dialog');
    rootEl.append(mapEl, top, newsEl, toastEl, bot, sheet);
    book.income = o.income || (p => { const s = { food: 0, steel: 0, oil: 0, money: 0 }, add = x => RES.forEach(r => { s[r] += (x || {})[r] || 0; }); book.map.territories.forEach(t => { if (book.land(t.id).owner === p) { add(t.income); if (t.capital) add(book.rules.capitalIncome); } }); book.map.continents.forEach(c => { if (book.map.territories.filter(t => t.continent === c.id).every(t => book.land(t.id).owner === p)) add(c.bonus); }); return s; });
    const ASK = o.askBelow == null ? .15 : o.askBelow; let view = null, memo = {}, fresh = true;   // view = {type, ...}
    const odds = (from, to, ids, kind) => { if (!ids.length) return 0; const k = from + '>' + to + ':' + ids.join() + (kind || ''); if (!(k in memo)) memo[k] = book.land(to).troops.length ? cb.odds(from, to, ids, kind || 'attack') : FREE; return memo[k]; };
    const homes = () => { const a = book.map.territories.filter(t => book.land(t.id).owner === book.me).sort((x, y) => (y.capital ? 1 : 0) - (x.capital ? 1 : 0)).map(t => t.id); return a.length ? a : book.map.territories.slice(0, 1).map(t => t.id); };
    const places = () => { const s = new Set(); ((book.legal && book.legal.buy) || []).forEach(b => b.territories.forEach(t => s.add(t))); return [...s].sort((a, b) => (book.lands[b].capital ? 1 : 0) - (book.lands[a].capital ? 1 : 0)); };
    const map = createMap(mapEl, {
      map: o.map, canOrder: id => !(view && view.type === 'powerat') && Object.keys(book.targets(id)).length > 0,
      onTap: id => { if (book.locked) return; if (view && view.type === 'powerat') return id && powerTap(id); id ? openLand(id) : (lead = null, close()); },
      onView: () => { if (book.state) bars(); },
      onChip: id => { const from = (view && view.id) || lead; const k = from && book.targets(from)[id]; if (!k) return; k.attack || (k.move && chosen(from)) ? openOrder(from, id) : k.strike ? strikeAll(from, id) : moveAll(from, id); },
      onStuck: id => { if (stuck === id) return; stuck = id; const w = idle(book, id); if (w) toast(w); },
      onAim: id => { rootEl.classList.remove('coach'); hideSheet(); map.select(id, warTargets(id)); }, onAimEnd: () => { map.select(null); view = null; point(); },
      /* one gesture is the whole order; only a near-hopeless attack (under askBelow) stops at the attack sheet first */
      onOrder: (f, t) => { const k = book.targets(f)[t]; if (!k) return; if (k.attack && odds(f, t, book.crew(f, t, 'attack')) < ASK) return openOrder(f, t); k.attack ? run({ type: 'attack', from: f, to: t, units: book.crew(f, t, 'attack') }) : k.strike ? strikeAll(f, t) : moveAll(f, t); },
      onMiss: id => { const q = book.land(id).owner, x = pactWith(book, q); if (x) toast(`You have a truce with ${book.name(q)}: ${rounds(x.left)} left`, { label: 'Open', run: () => DO.rival({ id: q }) }); },
      describe: (f, t, at) => { const x = !t && at && pactWith(book, book.land(at).owner); if (x) return { kind: 'none', html: `${Icons.svg('truce', { size: 22 })}<span>Truce with ${esc(book.name(book.land(at).owner))}: no attack<small>${rounds(x.left)} left</small></span>` }; if (!t) return { kind: 'none', html: '<span>Push onto a marked place, or let go to cancel</span>' }; const k = book.targets(f)[t], nm = esc(book.lands[t].name); const closes = book.legal.movesEndBuying && !book.buyClosed ? '<small>Buying ends for this turn</small>' : '';
        if (k.attack) { const c = book.crew(f, t, 'attack'); return { kind: 'attack', html: `<b>${pct(odds(f, t, c))}</b><span>${book.land(t).troops.length ? 'Attack' : 'Walk into'} ${nm} with ${c.length}${odds(f, t, c) < ASK ? '<small>Very low. You will be asked first.</small>' : closes}</span>` }; }
        if (k.strike) return { kind: 'attack', html: `${Icons.svg('strike', { size: 20 })}<span>Bombard ${nm} with ${count(book.crew(f, t, 'strike').length, 'gun')}<small>They cannot shoot back</small></span>` };
        const c = book.crew(f, t, 'move'), n = k.move.units.length; return { kind: 'move', html: `${Icons.svg('move', { size: 20 })}<span>${c.length ? `Move ${c.length < n ? c.length + ' of ' + n : c.length} to ${nm}` : nm + ' is full'}</span>` }; }
    });
    const warTargets = id => { const t = book.targets(id), r = {}; for (const k in t) r[k] = t[k]; return r; };
    let lead = null;     // the army that has just won: its next targets stay marked on the map
    const chipsFor = (id, tg) => Object.keys(tg).map(to => { const kind = tg[to].attack ? 'attack' : tg[to].strike ? 'strike' : 'move', c = book.crew(id, to, kind); return c.length ? { id: to, kind, text: kind === 'attack' ? pct(odds(id, to, c)) : kind === 'strike' ? 'Bombard' : 'Move', say: { attack: 'Attack ', strike: 'Bombard ', move: 'Move to ' }[kind] + book.lands[to].name } : null; }).filter(Boolean);
    /* only the parts of a bar that changed are redrawn, so a finger already on a button never loses it */
    const put = (e, html) => { if (e._html === html) return; e._html = html; const n = el('', html), a = [...e.children], b = [...n.children]; if (a.length !== b.length) { e.innerHTML = html; return; } b.forEach((q, i) => { if (q.outerHTML !== a[i].outerHTML) a[i].replaceWith(q); }); };
    /* ----- first match: the hint line turns into a tip for what to do now, with an arrow on the map or a ring on the button.
       It follows the player, never blocks anything, and is gone for good after round 2 or with one tap. o.tips = {on(), off()} ----- */
    const known = {}; let tip = null;
    function tipNow() {      // an offer of a truce comes first: its card lies over the top of the map, where an arrow could start
      const s = book.state, ph = s.phase, round = READ.round(s); if (!o.tips || !o.tips.on() || book.over || !book.mine()) return null; if (round > 2) { o.tips.off(); return null; }
      const asks = truceCan(book).answer[0]; if (asks != null) return { text: `${esc(book.name(asks))} offers a truce. Answer at the top, or just play on.` };
      const moves = book.legal.moves, size = id => book.land(id).troops.length, mine = id => book.land(id).owner === book.me, cap = book.map.territories.find(t => t.founder === book.me);
      if (cap && !book.map.territories.some(t => t.capital && mine(t.id))) return null;      // the hint line then says that you are still in
      const arrow = (m, text) => ({ text, from: m.from, to: m.to }), big = (a, b) => size(b.from) - size(a.from);
      if (ph === 'fortify') { const g = cap && mine(cap.id) && size(cap.id) < 3 && moves.filter(m => m.to === cap.id && size(m.from) > 2).sort(big)[0]; return g ? arrow(g, 'Guard your capital: drag troops to it. Then press End turn.') : { text: 'Last step: guard your land if you like. Then press End turn.', ring: 'end' }; }
      if (ph === 'war') return { text: moves.some(m => m.kind === 'attack') ? 'Go on: drag an army onto another land. Or press Fortify to stop.' : 'No attacks left. Press Fortify for the last step.', ring: 'end' };
      if (round === 2) return known.guide ? null : { text: 'Each troop beats two others. Tap Troops to see which.', ring: 'guide' };
      if (!known.buy && places().length) return { text: 'Your army is at the star, your capital. Tap Buy to add troops.', ring: 'buy' };
      const hit = moves.filter(m => m.kind === 'attack').sort((a, b) => (book.land(b.to).owner == null) - (book.land(a.to).owner == null) || big(a, b)).find(m => odds(m.from, m.to, book.crew(m.from, m.to, 'attack')) >= .6);
      if (hit) return arrow(hit, book.land(hit.to).owner == null ? 'Grey land belongs to nobody. Drag your army onto it to attack.' : 'Drag your army along the arrow to attack.');
      const edge = id => book.map.territories.filter(t => nextTo(book, id, t.id) && !mine(t.id)).map(t => (book.land(t.id).owner == null ? 0 : 10) + size(t.id)).sort((a, b) => a - b)[0];
      const go = moves.filter(m => m.kind === 'move' && edge(m.to) != null).sort((a, b) => big(a, b) || edge(a.to) - edge(b.to))[0];
      return go ? arrow(go, 'Attacks start at the edge of your land. Drag your army there.') : null;
    }
    const point = () => { const a = tip && tip.from && !view && !lead; if (!a && rootEl.classList.contains('coach')) map.clearArrow(); rootEl.classList.toggle('coach', !!a); if (a) map.link(tip.from, tip.to); };
    const newPower = () => powersOn(book) && book.mine() && READ.round(book.state) === book.rules.powerFrom && !powerUsed(book, book.me) && !known.power;
    const bars = () => { const b = book; tip = tipNow(); put(top, topBar(b)); let n = 0; b.map.territories.forEach(t => { if (Object.keys(b.targets(t.id)).length) n += b.ready(t.id).length; }); put(bot, bottomBar(b, { ready: n, tip, newPower: newPower(), zoomed: map.zoomed(), attacks: ((b.legal && b.legal.moves) || []).some(m => m.kind !== 'move') })); notes(); rootEl.style.cssText = b.vars(b.me); point(); };
    const paint = () => { map.update(id => { const l = book.land(id), t = book.lands[id], c = book.color(l.owner), go = book.ready(id); return { owner: l.owner, mine: l.owner === book.me, color: c, vars: book.vars(l.owner), fill: l.owner == null ? '#C9CDB9' : mix('#D9DCCB', c, t.capital ? .82 : l.owner === book.me ? .66 : .54), grab: l.owner === book.me && book.mine() && Object.keys(book.targets(id)).length > 0 && go.length > 0, rest: l.owner === book.me && book.mine() && !go.length,
      troops: l.troops.map(q => ({ unit: q.unit, hp: q.hp, max: book.unit(q.unit).hp, acted: !!(q.acted && l.owner === book.me && book.mine() && !go.includes(q)) })).sort((a, b) => (book.unit(a.unit)._i || 0) - (book.unit(b.unit)._i || 0)),
      say: `${t.name}, ${terrainName(book, t.terrain)}${t.capital ? ', capital' : ''}, ${l.owner == null ? 'no owner' : l.owner === book.me ? 'yours' : book.name(l.owner)}, ${l.troops.length ? l.troops.map(q => book.unit(q.unit).name).join(', ') : 'no troops'}` }; }); };

    /* ----- truces: the offer that waits, and news that leaves by itself ----- */
    let news = [], newsT = 0;
    let told = []; const struck = {};     // the powers just used by rivals: [event], and the air strikes this phone has seen: {player: event}
    const powerCard = (e, i) => { const s = powerNews(book, e); return `<button class="lines pwn" data-do="powersee" data-id="${i}" style="${book.vars(e.player)}"><span class="em2">${Icons.svg(powerOf(book, e.power).does, { size: 24 })}</span><span><b>${esc(s.head)}</b><br>${esc(s.line)}${e.hits ? ' <u>See the dice</u>' : ''}</span></button>`; };
    const notes = () => put(newsEl, offerCard(book) + recapCard(book, past) + told.map(powerCard).join('') + (news.length ? `<button class="lines" data-do="newsok">${Icons.svg('truce', { size: 22 })}<span>${news.map(esc).join('<br>')}</span></button>` : ''));
    const fade = () => { clearTimeout(newsT); newsT = setTimeout(() => { if (document.hidden || rootEl.querySelector('.battle')) return fade(); news = []; told = []; map.marks([]); notes(); }, 9000); };
    function tell(events) {      // your own step is answered below like any other order, what others do is told above
      let n = 0; (events || []).forEach(e => { if (e.type === 'power') { powerTell(e); if (e.player !== book.me) n++; return; } if (e.type !== 'truce') return; const s = truceNews(book, e); if (!s) return; if (e.player === book.me && /offer|accept|refuse|broken/.test(e.kind)) return toast(s); news = news.concat(s).slice(-4); n++; }); if (n) { notes(); fade(); }
    }

    /* a power is shown on the map to everyone, and told above; your own is answered with its dice, or in one line */
    function powerTell(e) {
      const all = powerMarks(book, e), key = m => m.id; map.marks(told.flatMap(q => powerMarks(book, q)).filter(m => !all.some(q => key(q) === key(m))).concat(all)); fade();
      if (e.hits) struck[e.player] = e; if (e.player !== book.me) { told = told.concat(e).slice(-3); if (e.at && !view && map.zoomed()) map.show([e.at], 0, e.at); return; }
      if (e.hits) return powerShow(e); const s = powerNews(book, e); toast(`${s.head}: ${s.line}`);
    }
    const powerShow = e => { map.select(null); const v = { type: 'powershow', e }; show(v); setTimeout(() => { if (view === v) map.show([e.at], sheetH(), e.at, .82); }, calm() ? 0 : 280); };      // the sheet before it is still sliding away
    /* the land to use it on: every land that will do is lit, and the map stays free for the finger */
    function powerAim(id) {
      const can = powerNow(book, id); if (!can) return; show({ type: 'powerat', power: id, at: null, why: '' }); if (!can.at) return map.select(null);
      const size = q => book.land(q).troops.length, main = can.at.slice().sort((a, b) => (book.land(b).owner === book.me ? !!book.lands[b].capital - !!book.lands[a].capital : 0) || size(b) - size(a))[0];
      map.select(null, Object.fromEntries(can.at.map(q => [q, 1]))); map.tall ? map.fitOver(sheetH()) : map.show(can.at, sheetH(), main);
    }
    function powerTap(id) {
      const can = powerNow(book, view.power), w = powerOf(book, view.power); if (!can || !can.at) return; const ok = can.at.includes(id);
      if (ok) { Object.assign(view, { at: id, why: '' }); draw(true); map.select(id, Object.fromEntries(can.at.map(q => [q, 1]))); return map.show([id], sheetH(), id, .82); }
      view.why = (cb.why && cb.why({ type: 'power', id: w.id, at: id })) || 'Choose one of the marked lands.'; draw(true);
    }

    /* ----- while you waited: lies on the map under the top bar, stops nothing, and goes with one tap or with your first order ----- */
    let past = null;      // {lines, at, fight, fights, done}
    for (const k of ['act', 'endTurn', 'toFortify']) { const go = cb[k]; if (go) cb[k] = (...a) => { putAway(); return go.apply(cb, a); }; }
    const putAway = () => { if (!past) return; const q = past; past = null; if (q.at != null) close(); notes(); if (q.done) q.done(); };
    function recap(items, fights, done) {
      if (!items) { if (past) { past = null; notes(); } return; }
      const lines = recapLines(book, items); if (!lines.length) return; past = { lines, at: null, fights: fights || [], done, touched: items.some(x => x.me) };
      const same = s => s.replace(/!$/, ''); news = news.filter(s => !lines.some(q => s.startsWith(same(q.say)))); told = told.filter(e => !lines.some(q => q.power === e.player)); notes();      // a truce or a power is told once, not twice
    }
    /* a tap on a line leaves only that line, so that its place can be seen; one more tap brings the others back */
    function lookBack(i) {
      const x = past && past.lines[i]; if (!x) return; if (x.rival != null) return DO.rival({ id: x.rival }); if (!x.at.length) return; const dice = x.power != null && struck[x.power]; if (dice) return powerShow(dice);
      if (past.at === i) { past.at = null; close(); return notes(); }
      if (view) close(); lead = null; past.at = i; past.fight = past.fights.filter(f => x.at.includes(f.to) && (x.k === 'lost' ? f.winner === 'atk' : x.k === 'held' ? f.winner === 'def' && f.kind !== 'strike' : x.k === 'shell' && f.kind === 'strike')).pop(); notes();
      map.select(null, Object.fromEntries(x.at.map(id => [id, 1]))); map.show(x.at, bot.offsetHeight, x.at[0]);
    }

    /* ----- sheet handling ----- */
    const draw = keep => { if (!view) return; const b = sheet.querySelector('.body'), y = keep && b ? b.scrollTop : 0, p = sheet.querySelector('.places'), px = keep && p ? p.scrollLeft : 0; const f = { land: () => territorySheet(book, view.id, view), buy: () => buySheet(book, view), order: () => orderSheet(book, view), trade: () => tradeSheet(book, view), rival: () => rivalSheet(book, view), power: () => powerSheet(book), powerat: () => powerAtSheet(book, view), powershow: () => powerShowSheet(book, view), guide: () => guideScreen(book, view) }[view.type];
      const foc = keep && document.activeElement && document.activeElement.dataset ? document.activeElement.dataset : null;
      sheet.innerHTML = f(); sheet.className = 'sheet on ' + view.type + (view.type === 'land' && book.land(view.id).owner === book.me ? ' mine' : ''); const n = sheet.querySelector('.body'); if (n) n.scrollTop = y; const q = sheet.querySelector('.places'); if (q) q.scrollLeft = px;
      if (foc && foc.do) { const a = sheet.querySelector(`[data-do="${foc.do}"]${foc.id ? `[data-id="${foc.id}"]` : ''}`); if (a) a.focus({ preventScroll: true }); } };
    const hideSheet = () => { sheet.className = 'sheet ' + (view ? view.type : ''); };
    const close = () => { hideSheet(); view = null; map.select(null); map.clearArrow(); map.settle(); if (tip) bars(); };
    const show = v => { const same = view && view.type === v.type; view = v; point(); draw(same); };
    const sheetH = () => sheet.getBoundingClientRect().height;
    /* the winner may go on: mark where it can strike next, without covering the map */
    function again(id) { const tg = {}, t = book.targets(id); for (const k in t) if (t[k].attack) tg[k] = t[k]; if (!Object.keys(tg).length) return false; lead = id; map.select(id, tg); map.chips(chipsFor(id, tg)); return true; }
    function openLand(id) { lead = null; map.clearArrow();
      const mine = book.land(id).owner === book.me; const tg = mine ? warTargets(id) : {}; show({ type: 'land', id, odds, places, troop: null }); map.select(id, tg);
      map.chips(chipsFor(id, tg));
      map.show([id].concat(Object.keys(tg)), sheetH(), id);
    }
    /* a tap on something that is off, or on a step, gets an answer */
    const closed = what => book.over ? 'The match is over.' : !book.mine() ? `You can ${what} on your turn.` : `You can ${what} only before your first attack. Wait for your next turn.`;
    const stepText = i => { const ph = book.mine() ? book.state.phase : ''; return [ph === 'buy' ? 'Step 1, now: buy troops and move armies, in any order.' : 'Step 1: buy troops and move armies, in any order.',
      ph === 'buy' ? 'Step 2 starts by itself when you attack. Then buying is over.' : 'Step 2: drag an army onto a land next to it. It may attack again and again.',
      ph === 'war' ? 'Step 3 is next: press Fortify when you are done attacking.' : ph === 'fortify' ? 'Step 3, now: move troops to guard your land. Then press End turn.' : 'Step 3 comes after your attacks: move troops to guard what you took.'][i]; };
    let stuck = null;    // the land that has just told why it cannot send anyone
    /* the troop picked on the sheet of this land: an order from there is for that one */
    const chosen = from => view && view.type === 'land' && view.id === from && view.troop ? book.land(from).troops.filter(q => String(q.id) === view.troop).map(q => q.id) : null;
    function openOrder(from, to) { const kind = book.targets(from)[to].attack ? 'attack' : 'move', one = chosen(from), able = book.targets(from)[to][kind].units; show({ type: 'order', order: { from, to, kind }, picked: new Set(one && able.includes(one[0]) ? one : book.crew(from, to, kind)), odds }); map.select(from, { [to]: 1 }); map.show([to], sheetH(), to, .82); setTimeout(() => { if (view && view.type === 'order') map.link(from, to); }, calm() ? 0 : 280); }
    function openBuy(at) { known.buy = 1; const pl = places(); const pref = at && pl.includes(at) ? at : pl.filter(p => book.free(p) > 0)[0] || pl[0] || null; const v = { type: 'buy', at: pref, basket: [], places, spent() { const s = {}; v.basket.forEach(b => { const c = book.price(b.unit); for (const r in c) s[r] = (s[r] || 0) + c[r]; }); return s; } }; map.select(null); show(v); }
    async function run(a) { if (book.locked) return; lead = null; close(); book.locked = true; try { await cb.act(a); } catch (e) { toast(e.message); } book.locked = false; }
    const strikeAll = (f, t) => run({ type: 'strike', from: f, to: t, units: book.crew(f, t, 'strike') });
    const moveAll = (f, t) => { const c = book.crew(f, t, 'move'); if (!c.length) return toast(book.lands[t].name + ' is full'); return run({ type: 'move', from: f, to: t, units: c }); };

    const DO = {
      close, notips: () => { o.tips.off(); map.clearArrow(); bars(); toast('Tips are off.'); }, guide: () => { known.guide = 1; map.select(null); show({ type: 'guide', unit: null, get extra() { return o.extra ? o.extra() : ''; } }); }, trade: () => { map.select(null); show({ type: 'trade', give: null, get: null }); }, buy: () => book.mine() && !book.buyClosed ? openBuy() : toast(closed('buy')), step: d => toast(stepText(+d.id)), buyat: d => openBuy(d.id),
      zoom: () => { map.zoomed() ? map.fitAll() : map.home(homes()); }, hurry: () => { if (cb.hurry) cb.hurry(); }, over: () => { if (cb.over) cb.over(); }, end: async () => { hush(); news = []; told = []; map.marks([]); close(); if (!book.locked) await cb.endTurn(); },
      troop: d => { view.troop = view.troop === d.id ? null : d.id; draw(true); if (view.troop) { const x = sheet.querySelector('.detail'); if (x) x.scrollIntoView({ block: 'nearest' }); } }, unit: d => { view.unit = d.id; draw(true); },
      tofortify: async () => { hush(); lead = null; close(); if (!book.locked) await cb.toFortify(); }, strike: d => strikeAll(d.from, d.to),
      order: d => openOrder(d.from, d.to), moveall: d => moveAll(d.from, d.to),
      at: d => { view.at = d.id; draw(true); }, more: d => { view.basket.push({ unit: d.id, at: view.at }); draw(true); }, less: d => { const i = view.basket.map(b => b.unit + b.at).lastIndexOf(d.id + view.at); if (i >= 0) view.basket.splice(i, 1); draw(true); },
      paybuy: () => run({ type: 'buyMany', items: view.basket.slice() }),
      pick: d => { const q = view.order, P = view.picked, id = book.targets(q.from)[q.to][q.kind].units.find(i => String(i) === d.id); if (P.has(id)) P.delete(id); else { if (P.size >= book.most(q.from, q.to, q.kind)) { const c = book.crew(q.from, q.to, q.kind).filter(i => P.has(i)); P.delete(c.length ? c[c.length - 1] : [...P][0]); } P.add(id); } draw(true); },
      pickall: () => { const q = view.order; view.picked = view.picked.size >= book.most(q.from, q.to, q.kind) ? new Set() : new Set(book.crew(q.from, q.to, q.kind)); draw(true); },
      send: () => run({ type: view.order.kind, from: view.order.from, to: view.order.to, units: [...view.picked] }),
      give: d => { view.give = d.id; if (view.get === d.id) view.get = null; draw(true); }, get: d => { view.get = d.id; draw(true); }, paytrade: () => { const a = { type: 'trade', give: view.give, get: view.get }; run(a); },
      power: () => { known.power = 1; map.select(null); map.settle(); toastEl.classList.remove('on'); show({ type: 'power' }); }, powerpick: d => powerAim(d.id), powergo: () => run(Object.assign({ type: 'power', id: view.power }, view.at ? { at: view.at } : {})),
      powersee: d => { const e = told[+d.id]; if (!e) return; told = told.filter(q => q !== e); notes(); if (e.hits) powerShow(e); },
      rival: d => { map.select(null); toastEl.classList.remove('on'); show({ type: 'rival', id: +d.id }); }, newsok: () => { news = []; notes(); }, recap: d => lookBack(+d.id), recapok: () => putAway(), recapwatch: () => { if (past && past.fight) { const f = past.fight; close(); battleScreen(rootEl, book, f); } }, trucesure: () => { view.sure = true; draw(true); }, trucekeep: () => close(),
      truceoffer: d => run({ type: 'truceOffer', who: +d.id }), truceyes: d => run({ type: 'truceAccept', who: +d.id }), truceno: d => run({ type: 'truceRefuse', who: +d.id }), trucebreak: d => run({ type: 'truceBreak', who: +d.id })
    };
    rootEl.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (b && !b.disabled && DO[b.dataset.do]) DO[b.dataset.do](b.dataset); });
    root.addEventListener('keydown', e => { if (e.key === 'Escape' && view) close(); });
    /* pull the tab down to put a sheet away */
    let drag = null; sheet.addEventListener('pointerdown', e => { if (e.target.closest('.tab') && !e.target.closest('button')) { drag = { y: e.clientY, d: 0 }; } });
    sheet.addEventListener('pointermove', e => { if (!drag) return; drag.d = Math.max(0, e.clientY - drag.y); sheet.style.transition = 'none'; sheet.style.transform = `translateY(${drag.d}px)`; });
    const drop = () => { if (!drag) return; const d = drag.d; drag = null; sheet.style.transition = ''; sheet.style.transform = ''; if (d > 70) close(); }; sheet.addEventListener('pointerup', drop); sheet.addEventListener('pointercancel', drop);

    toastEl.addEventListener('click', e => { if (!e.target.closest('button')) toastEl.classList.remove('on'); });      // it lies over the lowest lands: a tap puts it away
    let tt = 0; function toast(text, act) { clearTimeout(tt); toastEl.innerHTML = `<span>${esc(text)}</span>${act ? `<button>${esc(act.label)}</button>` : ''}`; toastEl.classList.add('on'); if (act) toastEl.querySelector('button').onclick = () => { toastEl.classList.remove('on'); act.run(); }; tt = setTimeout(() => toastEl.classList.remove('on'), act ? 6000 : 3200); }
    const hush = () => toastEl.classList.remove('on');      // what was said in one step is wrong in the next
    let topH = 0; const inset = () => { topH = top.offsetHeight; newsEl.style.top = topH + 'px'; map.setInset({ top: topH, bottom: bot.offsetHeight }); sheet.style.setProperty('--bot', bot.offsetHeight + 'px'); toastEl.style.bottom = bot.offsetHeight + 10 + 'px'; };
    root.addEventListener('resize', () => { const whole = !map.zoomed() && !view; inset(); if (whole) map.fitAll(); });      // a map shown whole stays whole when the phone is turned

    return {
      book, map, toast, tell, recap, recapped: () => !!past && past.touched, close, open: openLand, openBuy, openOrder, openGuide: DO.guide, openTrade: DO.trade,
      update(state, legal, extra) { Object.assign(book, { state, legal }, extra || {}); memo = {}; bars(); paint(); if (view && (view.type === 'trade' || view.type === 'rival' || view.type === 'power')) draw(true); newsEl.style.top = top.offsetHeight + 'px'; if (!fresh && top.offsetHeight !== topH && book.mine()) { const whole = !map.zoomed() && !view; inset(); if (whole) map.fitAll(); } if (fresh) { fresh = false; inset(); map.open(homes()); } },
      battle: info => { close(); return battleScreen(rootEl, book, info); },
      /* a land changes hands: the new colour sweeps over it. A capital that this player wins or loses first fills the screen (s = the state after it) */
      sweep: e => { const q = map.els(e.at); if (q.land) root.Feel.play(e, q.land, { silent: true, keep: q.badge, old: book.color(e.enemy), color: book.color(e.player) }); },
      moment(e, s) {
        const won = e.player === book.me; if (!e.capital || (!won && e.enemy !== book.me)) return null; const t = book.lands[e.at], home = t.founder === book.me, caps = book.map.territories.filter(q => q.capital), have = caps.filter(q => READ.land(s, q.id).owner === book.me).length, out = READ.players(s)[book.me].alive === false, name = esc(t.name), whose2 = t.founder == null ? 'a capital' : `the capital of ${esc(book.name(t.founder))}`;
        return root.Feel.moment(rootEl, { won, from: book.color(e.enemy), fromInk: inkOn(book.color(e.enemy)), to: book.color(e.player), ink: inkOn(book.color(e.player)), have, all: caps.length, title: won ? (home ? 'Your capital is yours again!' : 'Capital taken!') : home ? 'You lost your capital!' : 'You lost a capital!',
          text: won ? `${home ? name : `${name}, ${whose2}, is yours`}${home ? ' pays you again' : ''}. ${have < caps.length ? 'Now guard it.' : 'That was the last one.'}` : `${esc(book.name(e.player))} took ${name}. ${out ? 'It was your last land: you are out.' : home ? 'You are still in the match. Raise an army and take it back.' : ''}` });
      },
      again, focusOn: (a, b) => { if (map.zoomed() && !view) map.show([b, a], 0, b); }, showOrder: (f, t, p, ms) => map.showOrder(f, t, book.color(p), ms), focus: id => map.focus(id)
    };
  }

  /* ================================================================== CONNECT: plug an engine in
     Engine needs legal, apply, odds; forecast, view and income are used when they exist (they do in engine/engine.js).
     opts = {map, troops, rules, me, bot(state) -> action, onState(state) for saving, onOver(state) for the end screen} */
  function connect(rootEl, Engine, state, opts) {
    const past = waited(Engine, opts.me || 0, opts.putAway); let S = state, W = state, before = null, ui, fast = false; const me = opts.me || 0, cur = s => READ.current(s), over = s => s.phase === 'over' || s.winner != null, land = id => opts.map.territories.find(t => t.id === id), names = id => land(id).name;
    const fate = f => f.winner === 'def' ? 'You held it.' : !Object.values(S.territories).some(t => t.owner === me) ? 'It was your last land: you are out.' : land(f.to).founder === me ? 'You lost your capital!' + (over(S) ? '' : ' You are still in: take it back.') : 'You lost it.';
    /* While you may still buy, the map already shows where troops could go: that is read from a peek at the war phase. */
    /* In step 1 everything is open at once: buying and moving (the engine's own step) and attacks (read from a peek at step 2). The first attack closes buying. */
    const legalNow = s => { const l = Engine.legal(s); W = s; if (l.phase !== 'buy') return l; const n = Engine.apply(s, { type: 'next' }).state; W = n; return Object.assign({}, l, { movesEndBuying: true, moves: l.moves.concat(Engine.legal(n).moves) }); };
    const seen = s => Engine.view ? Engine.view(s, me) : s;
    const refresh = busy => { const mine = cur(S) === me && !over(S), l = mine ? legalNow(S) : { buy: [], moves: [], phase: S.phase }; ui.update(seen(S), l, { over: over(S), busy: !!busy || !mine, buyClosed: l.phase !== 'buy' }); if (opts.onState) opts.onState(S); past.turn(ui, S, mine && !busy); if (over(S) && opts.onOver) opts.onOver(S); };
    /* the engine reports a battle as one "battle" event, then its rounds and what happened to the troops */
    const fights = ev => { const out = []; let b = null; (ev || []).forEach(e => { if (e.type === 'battle') out.push(b = { from: e.from, to: e.to, terrain: e.terrain, atkOwner: e.player, defOwner: e.enemy, attackers: e.attackers, defenders: e.defenders, kind: e.kind, winner: e.winner, outcome: e.outcome, rounds: [], promoted: [], fled: [] });
      else if (b && e.type === 'round') b.rounds.push(e); else if (b && e.type === 'promotion') b.promoted.push(e); else if (b && e.type === 'retreat' && !/break through/.test(e.reason || '')) b.fled.push(...e.troops); }); return out; };
    const step = a => { const r = Engine.apply(S, a); S = r.state; if (opts.onEvents) opts.onEvents(r.events || []); if (ui) ui.tell(r.events); return r.events || []; };
    const undo = () => { if (before) { S = before; before = null; refresh(); ui.toast('Taken back'); } };
    const cb = {
      odds: (from, to, ids, kind) => { if (Engine.forecast) try { return Engine.forecast(W, { type: kind || 'attack', from, to, units: ids }, opts.samples || 400); } catch (e) { return 0; }
        const A = READ.land(S, from).troops.filter(t => ids.includes(t.id)), D = READ.land(S, to).troops; return D.length ? Engine.odds(A, D, land(to).terrain, opts.troops, opts.samples || 400) : 1; },
      undo, hurry: () => { fast = true; }, over: () => { if (opts.onOver) opts.onOver(S); }, why: a => { try { Engine.apply(S, a); return ''; } catch (e) { return e.message; } },
      async act(a) {
        const p = S; try {
          if (a.type === 'buyMany') { a.items.forEach(i => step({ type: 'buy', unit: i.unit, at: i.at })); before = p; refresh(); return ui.toast(`Bought ${count(a.items.length, 'troop')}`, { label: 'Undo', run: undo }); }
          if (a.type === 'trade') { step(a); before = p; refresh(); return ui.toast(`Traded ${a.give} for ${a.get}`, { label: 'Undo', run: undo }); }
          if (/^truce/.test(a.type)) { step(a); before = null; return refresh(); }      // the other player counts on it: never taken back
          if (a.type === 'power') { step(a); before = null; return refresh(); }          // everyone has seen it: never taken back
          if (S.phase === 'buy' && a.type !== 'move') { step({ type: 'next' }); }
          const ev = step(a), b = fights(ev);
          const c = ev.find(e => e.type === 'capture'); if (!b.length) { before = p; if (c) await ui.moment(c, S); refresh(); if (c) ui.sweep(c); return ui.toast(`${count(a.units.length, 'troop')} moved to ${names(a.to)}`, { label: 'Undo', run: undo }); }
          before = null; for (const f of b) { await ui.battle(f); if (opts.onBattle) opts.onBattle(f); } if (c) await ui.moment(c, S); refresh(); if (c) ui.sweep(c); if (over(S)) { if (opts.onOver) opts.onOver(S); return; }
          if (a.type === 'attack' && READ.land(S, a.to).owner === me && ui.again(a.to)) ui.toast('This army can attack again');
        } catch (e) { S = p; refresh(); ui.toast(e.message); }
      },
      /* step 2 to step 3 */
      async toFortify() { before = null; if (S.phase === 'buy') step({ type: 'next' }); if (S.phase === 'war') step({ type: 'next' }); refresh(); },
      /* Rivals play: one arrow at a time, about five seconds in all, and one tap skips the rest. */
      async endTurn() {
        before = null; fast = false; let g = 0, t0 = Date.now(); const news = []; while (cur(S) === me && !over(S) && g++ < 6) step({ type: 'next' }); refresh(true);
        const seat = cur(S); if (seat === me && !over(S)) return refresh();
        /* without land there is no next turn of yours: the rivals then play the match to its end, shown in quick steps */
        const out = () => READ.players(S)[me].alive === false; let said = false, n = 0;
        while (cur(S) !== me && !over(S) && g++ < 30000) { const who = cur(S); let a = ++n > 250 ? { type: 'next' } : opts.bot(S), ev; try { ev = step(a); } catch (e) { ev = step({ type: 'next' }); a = {}; }
          if (cur(S) !== who) n = 0; const quick = fast || out() || Date.now() - t0 > 4500, b = fights(ev), took = ev.find(e => e.type === 'capture');
          if (a.type === 'power' && !out()) { refresh(true); await wait(quick ? 500 : 1500); }
          if (!quick && (a.type === 'attack' || a.type === 'strike')) { await ui.showOrder(a.from, a.to, who); }
          if (took && took.capital && took.enemy === me) { const t = Date.now(); await ui.moment(took, S); refresh(true); t0 += Date.now() - t; }
          if (out() ? !said || cur(S) !== who : !quick && (cur(S) !== who || took)) refresh(true); if (took && !quick) ui.sweep(took);
          if (out()) { if (!said) { said = true; const f = b[b.length - 1]; ui.toast(f ? `${ui.book.name(who)} took ${names(f.to)}. ${fate(f)}` : 'You have no land left: you are out.'); await wait(2200); } else if (cur(S) !== who) await wait(fast ? 0 : 60); }
          for (const f of b) if (f.defOwner === me) { news.push(f); if (!quick && !(took && took.capital)) { ui.toast(`${ui.book.name(who)} attacks ${names(f.to)}. ${fate(f)}`); await wait(700); } }
          if (g % 12 === 0) await wait(0); }
        past.add(news); refresh(); if (over(S) && opts.onOver) opts.onOver(S); if (over(S)) return ui.toast(S.winner === me ? 'You win the match' : `${ui.book.name(S.winner)} wins the match`);
        if (ui.recapped()) return ui.toast('Your turn');       // the recap on the map says the rest, and the last thing said about one attack may be out of date
        if (news.length) { const gone = news.find(q => q.winner === 'atk' && land(q.to).founder === me && READ.land(S, q.to).owner !== me), f = gone || news.find(q => q.winner === 'atk') || news[0], lost = news.filter(q => q.winner === 'atk').length; ui.toast(gone || news.length === 1 ? `${ui.book.name(f.atkOwner)} attacked ${names(f.to)}. ${fate(f)}` : `Attacked ${news.length} times. You lost ${lost ? count(lost, 'territory', 'territories') : 'nothing'}.`, { label: 'Watch', run: () => ui.battle(f) }); }
        else ui.toast('Your turn. Nobody attacked you.');
      }
    };
    const income = opts.income || (Engine.income ? p => { const i = Engine.income(S, p); return i.gain || i; } : null);
    ui = mount(rootEl, Object.assign({}, opts, { me, cb, income })); refresh(); ui.state = () => S; ui.cb = cb; return ui;
  }

  /* ================================================================== ONLINE: the server owns the match
     opts as for connect, and send(action) -> {v}. Give every message of the server to push(message). The page shows them one after another. */
  function follow(rootEl, Engine, first, opts) {
    const me = opts.me, queue = [], past = waited(Engine, me, opts.putAway); let S = first.game.state, msg = first, W = S, shown = first.v, busy = false, waiting = [], ui, sending = false;
    const cur = s => READ.current(s), over = s => s.phase === 'over', land = id => opts.map.territories.find(t => t.id === id), names = id => land(id).name;
    const fate = f => f.winner === 'def' ? 'You held it.' : !Object.values(S.territories).some(t => t.owner === me) ? 'It was your last land: you are out.' : land(f.to).founder === me ? 'You lost your capital!' + (over(S) ? '' : ' You are still in: take it back.') : 'You lost it.';
    const myTurn = () => !over(S) && msg.game && msg.game.waiting.includes(me) && !msg.game.botFinishing && msg.room.status === 'playing';
    const legalNow = s => { const l = Engine.legal(s); W = s; if (l.phase !== 'buy') return l; const n = Engine.apply(s, { type: 'next' }).state; W = n; return Object.assign({}, l, { movesEndBuying: true, moves: l.moves.concat(Engine.legal(n).moves) }); };
    const refresh = () => { const mine = myTurn(), l = mine ? legalNow(S) : { buy: [], moves: [], phase: S.phase }; ui.update(S, l, { over: over(S), online: true, busy: !mine, buyClosed: l.phase !== 'buy' }); tick(); past.turn(ui, S, mine); };
    const fights = ev => { const out = []; let b = null; ev.forEach(e => { if (e.type === 'battle') out.push(b = { from: e.from, to: e.to, terrain: e.terrain, atkOwner: e.player, defOwner: e.enemy, attackers: e.attackers, defenders: e.defenders, kind: e.kind, winner: e.winner, outcome: e.outcome, rounds: [], promoted: [], fled: [] });
      else if (b && e.type === 'round') b.rounds.push(e); else if (b && e.type === 'promotion') b.promoted.push(e); else if (b && e.type === 'retreat') b.fled.push(...e.troops); }); return out; };
    /* what is left of the turn, by this phone's own clock */
    const tick = () => { const c = rootEl.querySelector('.clk'); if (!c) return; const g = msg.game; if (!g || over(S)) { c.textContent = ''; return; } const human = !READ.players(S)[cur(S)].bot; const s = Math.max(0, Math.ceil((g.endsAt - Date.now()) / 1000)); c.textContent = g.paused || !human ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; c.classList.toggle('low', s <= 20 && myTurn()); };
    const timer = setInterval(tick, 500);
    async function play(m) {
      const before = S, hurry = queue.length > 4 || document.hidden, b = fights(m.events || []); msg = m; S = m.game.state; if (opts.onEvents) opts.onEvents(m.events || []);
      past.add(b);
      for (const f of b) {
        if (f.atkOwner === me && !m.game.botFinishing) { await ui.battle(f); if (opts.onBattle) opts.onBattle(f); }
        else if (!hurry) { ui.focusOn(f.from, f.to); await ui.showOrder(f.from, f.to, f.atkOwner, 420); }
      }
      const took = (m.events || []).filter(e => e.type === 'capture'); for (const c of took) { const w = ui.moment(c, S); if (!document.hidden) await w; }
      refresh(); ui.tell(m.events); if (!hurry) took.forEach(ui.sweep); if ((m.events || []).some(e => e.type === 'power' && e.player !== me) && !hurry) await wait(1200);
      for (const f of b) if (f.defOwner === me) { ui.toast(`${ui.book.name(f.atkOwner)} ${f.kind === 'strike' ? 'bombarded' : 'attacked'} ${names(f.to)}. ${f.kind === 'strike' ? '' : fate(f)}`, { label: 'Watch', run: () => ui.battle(f) }); if (!hurry) await wait(900); }
      if (over(S)) { if (!over(before) && opts.onOver) opts.onOver(S); return; }
      if (cur(S) === me && cur(before) !== me && !b.some(f => f.defOwner === me)) ui.toast('Your turn');
      timeUp(m, msgBefore);
    }
    let msgBefore = first;
    /* the message that says so carries no events, and an open sheet would hide the words */
    const timeUp = (m, was) => { if (m.game.botFinishing && !(was && was.game && was.game.botFinishing)) { ui.close(); ui.toast('Time ran out. A bot finishes your turn.'); } };
    async function drain() { if (busy) return; busy = true; while (queue.length) { const m = queue.shift(); try { await play(m); } catch (e) { S = m.game.state; refresh(); } msgBefore = m; shown = m.v; } busy = false; const w = waiting; waiting = []; w.forEach(f => f()); }
    const settled = v => new Promise(ok => { const look = () => { if (shown >= v && !busy) ok(); else waiting.push(look); }; look(); setTimeout(ok, 12000); });
    /* a dead line must not look like a dead button */
    const send = async a => { if (sending) { if (sending === 'slow') ui.toast('Still waiting for the connection…'); return false; } sending = true; const slow = setTimeout(() => { sending = 'slow'; ui.toast('Waiting for the connection…'); }, 1500);
      try { const r = await opts.send(a); clearTimeout(slow); await settled(r.v || 0); return true; } catch (e) { ui.toast(e.message); refresh(); return false; } finally { clearTimeout(slow); sending = false; } };
    const undo = () => send({ type: 'undo' }).then(ok => { if (ok) ui.toast('Taken back'); });
    const cb = {
      odds: (from, to, ids, kind) => { try { return Engine.forecast(W, { type: kind || 'attack', from, to, units: ids }, opts.samples || 400); } catch (e) { return 0; } },
      undo, hurry() {}, why: a => { try { Engine.apply(S, a); return ''; } catch (e) { return e.message; } }, over: () => { if (opts.onOver) opts.onOver(S); },
      async act(a) {
        const fight = a.type === 'attack' || a.type === 'strike', empty = a.type === 'attack' && !READ.land(S, a.to).troops.length; if (!await send(a) || /^truce|^power$/.test(a.type)) return;
        const back = { label: 'Undo', run: undo };
        if (a.type === 'buyMany') ui.toast(`Bought ${count(a.items.length, 'troop')}`, back); else if (a.type === 'trade') ui.toast(`Traded ${a.give} for ${a.get}`, back);
        else if (!fight) ui.toast(`${count(a.units.length, 'troop')} moved to ${names(a.to)}`, back); else if (empty) ui.toast(`${names(a.to)} is yours`);
        if (a.type === 'attack' && myTurn() && READ.land(S, a.to).owner === me && ui.again(a.to) && !empty) ui.toast('This army can attack again');
      },
      async toFortify() { await send({ type: 'fortify' }); }, async endTurn() { await send({ type: 'end' }); }
    };
    ui = mount(rootEl, Object.assign({}, opts, { me, cb, income: p => { const i = Engine.income(S, p); return i.gain || i; } })); refresh(); ui.state = () => S; ui.cb = cb;
    ui.push = m => { if (!m.game) return; if (m.v <= shown) return; if (!(m.events || []).length && queue.length === 0 && !busy) { msgBefore = msg; msg = m; S = m.game.state; shown = m.v; refresh(); timeUp(m, msgBefore); const w = waiting; waiting = []; w.forEach(f => f()); return; } queue.push(m); drain(); };
    ui.end = () => clearInterval(timer);
    ui.reset = () => { shown = -1; };     // after a lost line the next message counts, whatever its number
    return ui;
  }

  root.WarUI = { mount, connect, follow, ending, armyCard, READ, PALETTE, parts: { makeBook, matchups, createMap, topBar, bottomBar, territorySheet, buySheet, orderSheet, tradeSheet, guideScreen, battleScreen } };
})(window);

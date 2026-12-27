/* The screen for the version where everyone plays at the same time: start page, room, planning with arrows, and the reveal. */
(function () {
  'use strict';
  const MAP = DATA.realm, U = Rush.UNITS, B = Rush.board(MAP), app = document.getElementById('app'), NS = 'http://www.w3.org/2000/svg';
  Icons.add('crown', '<path fill="currentColor" d="M2 19 1 6l6 5 5-8 5 8 6-5-1 13z"/>');
  const COLORS = ['#1F55A5', '#C2402A', '#E3AE2B', '#B77BB0', '#2F7D5B'], light = (c) => c === '#E3AE2B' || c === '#B77BB0';
  const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), $ = (q, el = app) => el.querySelector(q), ic = (id, size) => Icons.svg(id, { size }), uic = (k, size) => ic(U[k].icon, size);
  const store = { get(k) { try { return JSON.parse(localStorage.getItem('bo.new.' + k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem('bo.new.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const snd = (n, o) => { try { Sound.play(n, o); } catch (e) { /* no sound */ } }, calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  let G = null, page = '', err = '';

  /* ================= pages ================= */
  const pref = Object.assign({ name: '', level: 'easy', seats: 4 }, store.get('pref'));
  const code0 = (new URLSearchParams(location.search).get('r') || '').toUpperCase().slice(0, 4);
  function home() {
    G = null; page = 'home';
    app.innerHTML = `<div class="page"><div><h1>Break Open</h1><p class="lead">Everyone plans in secret. Then every army moves at once.</p>
      ${code0 ? '' : `<button class="btn" data-a="solo">Play against bots</button><div class="seg" style="margin-top:10px">${[['easy', 'Easy bots'], ['normal', 'Normal bots']].map(([k, t]) => `<button data-a="lvl" data-v="${k}" class="${pref.level === k ? 'on' : ''}">${t}</button>`).join('')}</div>`}
      <h2>With friends</h2><input id="nm" maxlength="14" placeholder="Your name" aria-label="Your name" value="${esc(pref.name)}" autocomplete="nickname">
      ${code0 ? '' : '<button class="btn two" data-a="create">Create a room</button>'}<div class="join"><input id="cd" maxlength="4" placeholder="Code" aria-label="Room code" autocapitalize="characters" autocomplete="off" value="${esc(code0)}"><button class="btn two" data-a="join">Join</button></div><p class="err" role="alert">${esc(err)}</p>
      <h2>How to play</h2><ul class="how"><li><span class="n">1</span><span><b>Plan, 45 seconds.</b> Put new troops on any land of yours, then drag from your troops to a land. Nobody sees your arrows.</span></li><li><span class="n">2</span><span><b>Reveal.</b> All armies move together. If two want the same land, they fight.</span></li><li><span class="n">3</span><span><b>Win</b> by holding every capital, or the most after round ${Rush.RULES.rounds}.</span></li></ul>
      <div class="tri"><span>${uic('T', 26)}beats${uic('I', 26)}</span><span>${uic('I', 26)}beats${uic('R', 26)}</span><span>${uic('R', 26)}beats${uic('T', 26)}</span></div>
      <p style="margin-top:10px">No dice. The right troop is worth two of the wrong one. Take cities to unlock three more troops, and take oil land to build Tanks.</p>
      <button class="btn plain" data-a="old">The first version, with turns</button></div></div>`; err = '';
  }
  function lobby(m) {
    page = 'lobby'; const r = m.room, h = r.host, seg = (k, l) => `<div class="seg">${l.map(([v, t]) => `<button data-a="set" data-k="${k}" data-v="${v}" class="${String(r.set[k]) === String(v) ? 'on' : ''}" ${h ? '' : 'disabled'}>${t}</button>`).join('')}</div>`;
    app.innerHTML = `<div class="page"><div><div class="code"><span>Room code<br><b>${r.code}</b></span><button class="btn" data-a="invite">Invite</button></div>
      <h2>Players</h2>${r.seats.map((s) => `<div class="seat" style="--c:${s.color}"><i></i>${esc(s.name)}<small>${s.me ? 'You' : s.on ? '' : 'Connecting'}${s.host ? (s.me ? ', host' : 'Host') : ''}</small></div>`).join('')}${r.set.seats > r.seats.length ? `<p style="margin-top:8px">${r.set.seats - r.seats.length} more place${r.set.seats - r.seats.length > 1 ? 's' : ''}. Bots play there if nobody joins.</p>` : ''}
      <h2>Players in the match</h2>${seg('seats', [2, 3, 4, 5].map((n) => [n, n]))}<h2>Time to plan</h2>${seg('secs', [[30, '30 s'], [45, '45 s'], [60, '60 s']])}<h2>Bots</h2>${seg('level', [['easy', 'Easy'], ['normal', 'Normal']])}
      ${h ? '<button class="btn" data-a="start" style="margin-top:20px!important">Start the match</button>' : '<p class="lead" style="margin-top:20px!important">Waiting for the host to start.</p>'}<button class="btn plain" data-a="leave">Leave the room</button><p class="err" role="alert"></p></div></div>`;
  }
  function overPage() {
    const s = G.s, w = s.winner, me = G.me, why = { capitals: 'held every capital', last: 'was the last one standing', time: `had the most capitals and land after round ${Rush.RULES.rounds}` }[s.why];
    const rows = s.players.map((p, i) => ({ p, i, c: Rush.caps(s, i).length, l: Rush.own(s, i).length })).sort((a, b) => (b.i === w) - (a.i === w) || b.c - a.c || b.l - a.l);
    page = 'over'; snd(w === me ? 'win' : 'loss'); const net = G.net;
    app.innerHTML = `<div class="page"><div><h1>${w === me ? 'You win' : w == null ? 'Nobody wins' : esc(s.players[w].name) + ' wins'}</h1><p class="lead">${w == null ? '' : `${w === me ? 'You' : esc(s.players[w].name)} ${why}.`}</p>
      <table class="tab"><tr><th>Player</th><th>Capitals</th><th>Lands</th><th>Beaten</th><th>Lost</th></tr>${rows.map((r) => `<tr><td><span style="display:inline-block;width:14px;height:14px;border-radius:3px;background:${r.p.color};margin-right:7px"></span>${esc(r.p.name)}</td><td>${r.c}</td><td>${r.l}</td><td>${r.p.kills}</td><td>${r.p.lost}</td></tr>`).join('')}</table>
      <button class="btn" data-a="${net ? 'again' : 'solo'}" style="margin-top:20px!important">Play again</button><button class="btn plain" data-a="${net ? 'leave' : 'home'}">${net ? 'Leave the room' : 'Back'}</button></div></div>`;
  }

  /* ================= the match screen ================= */
  function table() {
    page = 'table';
    app.innerHTML = `<div class="top"><div><span class="clock" aria-live="off"></span></div><div class="rd"></div><div class="who"></div></div><div class="bar"><i></i></div>
      <div class="field"><svg class="board" role="application" aria-label="Map"><g class="world"><path class="coast" d="${MAP.territories.map((t) => t.path).join('')}"/>${MAP.scenery ? `<path class="rock" d="${MAP.scenery}"/>` : ''}<path class="lane" d="${(MAP.links || []).map((l) => `M${l.from}L${l.to}`).join('')}"/>
      <g class="lands">${MAP.territories.map((t) => `<path class="land" data-id="${t.id}" d="${t.path}"/>`).join('')}</g><g class="marks"></g><g class="chips"></g><g class="arrows"></g><g class="fx"></g></g></svg><div class="strip"></div></div>
      <div class="low"><div class="cash"></div><div class="shop"></div></div>`;
    const svg = $('svg.board'); svg.addEventListener('pointerdown', down); svg.addEventListener('pointermove', moved); svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up); svg.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : .87, e.clientX, e.clientY); }, { passive: false }); G.first = true;
  }
  // where the map sits: scale and shift
  const cam = { k: 1, x: 0, y: 0, min: .2 };
  const STRIP = 92;     // room at the bottom for the hint box, so that it never hides a land for good
  function fit(first) { const f = $('.field'); if (!f) return; const w = f.clientWidth, h = f.clientHeight, all = Math.min(w / 900, h / 1500); cam.min = all; if (first) { cam.k = Math.max(all, Math.min(w / 900, .37)); const t = B.by[G.s.players[G.me].home]; cam.x = w / 2 - t.cx * cam.k; cam.y = (h - STRIP) / 2 - t.cy * cam.k; } place(); }
  function place() { const f = $('.field'); if (!f) return; const w = f.clientWidth, h = f.clientHeight, W = 900 * cam.k, H = 1500 * cam.k; cam.x = W <= w ? (w - W) / 2 : Math.min(0, Math.max(w - W, cam.x)); cam.y = H <= h - STRIP ? (h - STRIP - H) / 2 : Math.min(0, Math.max(h - STRIP - H, cam.y)); $('.world').setAttribute('transform', `translate(${cam.x} ${cam.y}) scale(${cam.k})`); }
  function zoom(q, cx, cy) { const r = $('.field').getBoundingClientRect(), k = Math.max(cam.min, Math.min(1.4, cam.k * q)), px = cx - r.left, py = cy - r.top; cam.x = px - (px - cam.x) * k / cam.k; cam.y = py - (py - cam.y) * k / cam.k; cam.k = k; place(); }
  const toMap = (e) => { const r = $('.field').getBoundingClientRect(); return [(e.clientX - r.left - cam.x) / cam.k, (e.clientY - r.top - cam.y) / cam.k]; };
  addEventListener('resize', () => { if (page === 'table') fit(); });

  /* ---- what I have planned so far ---- */
  const blank = () => ({ pick: null, buys: [], orders: [] }), planning = () => G && G.stage === 'plan' && G.s.players[G.me].alive;
  function cost() { let m = 0, o = 0; for (const b of G.plan.buys) { m += U[b.unit].money; o += U[b.unit].oil; } const p = G.s.players[G.me]; return { money: p.money - m, oil: p.oil - o }; }
  function here(id, all) { const t = { ...(G.s.lands[id].owner === G.me ? G.s.lands[id].troops : {}) }; for (const b of G.plan.buys) if (b.at === id) t[b.unit] = (t[b.unit] || 0) + 1; if (!all) for (const o of G.plan.orders) if (o.from === id) for (const k in o.units) t[k] -= o.units[k]; for (const k in t) if (t[k] <= 0) delete t[k]; return t; }
  const have = () => G.s.players[G.me].have.concat(G.plan.pick || []);
  function save() { G.hist.push(JSON.stringify(G.plan)); if (G.hist.length > 60) G.hist.shift(); }
  function changed() { if (G.ready) { G.ready = false; } sendPlan(); draw(); }
  function select(id) { const t = here(id); G.sel = id; G.roll = null; G.go = {}; for (const k of Rush.FIGHT) if (t[k]) G.go[k] = t[k]; if (!Rush.size(G.go)) { const k = ['A', 'F'].find((x) => t[x]); if (k) G.go[k] = t[k]; } }
  const gun = () => ['A', 'F'].find((k) => G.go[k]);
  function options(from, units) { const g = ['A', 'F'].find((k) => units[k]), out = {}; if (g && Object.keys(units).length === 1) for (const id of Rush.targets(G.s, G.me, from, g, MAP)) out[id] = 'bomb'; const r = Rush.reach(G.s, G.me, from, units, MAP); for (const id in r) if (!out[id]) out[id] = r[id]; return out; }
  function send(from, to) {
    const units = { ...G.go }, kind = options(from, units)[to]; if (!kind) return false; save();
    if (kind === 'bomb') { const o = G.plan.orders.find((x) => x.bomb && x.from === from && x.to === to && x.units[gun()]); if (o) o.units[gun()] += units[gun()]; else G.plan.orders.push({ from, to, bomb: true, units }); }
    else { const o = G.plan.orders.find((x) => !x.bomb && x.from === from && x.to === to); if (o) for (const k in units) o.units[k] = (o.units[k] || 0) + units[k]; else G.plan.orders.push({ from, to, units }); }
    snd(kind === 'bomb' ? 'warning' : units.T ? 'drive' : 'march'); if (navigator.vibrate) navigator.vibrate(12);
    const o = G.plan.orders.find((x) => x.from === from && x.to === to); G.sel = null; G.go = {}; G.roll = null; G.last = o;
    if (kind === 'attack' && o.units.T && B.near[to].some((x) => x !== from && G.s.lands[x].owner !== G.me)) G.roll = o; changed(); return true;
  }
  // a bought troop goes to any land of mine: tap the troop, then the land (again and again), or drag it there
  const canBuy = (k) => { const c = cost(); return have().includes(k) && U[k].money <= c.money && U[k].oil <= c.oil; };
  function place1(k, at) { if (!planning() || !at || G.s.lands[at].owner !== G.me || !canBuy(k)) return false; save(); G.plan.buys.push({ at, unit: k }); if (G.sel === at && Rush.FIGHT.includes(k) && !gun()) G.go[k] = (G.go[k] || 0) + 1; snd('buy'); if (navigator.vibrate) navigator.vibrate(12); if (G.put && !canBuy(G.put)) G.put = null; changed(); return true; }
  function tap(id) {
    if (!planning()) return;
    if (G.put) { if (id && G.s.lands[id].owner === G.me) { place1(G.put, id); return; } G.put = null; if (!id) return draw(); }
    snd('tap');
    if (G.roll && id && id !== G.roll.from && B.near[G.roll.to].includes(id) && G.s.lands[id].owner !== G.me) { save(); G.roll.then = id; G.last = G.roll; G.roll = null; return changed(); }
    if (!id) { G.sel = G.roll = G.last = null; return draw(); }
    if (G.sel && G.sel !== id && send(G.sel, id)) return;
    G.last = null; G.roll = null;
    if (id === G.sel) { G.sel = null; return draw(); }
    if (G.s.lands[id].owner === G.me) { select(id); } else { G.sel = null; G.look = id; } draw(); G.look = null;
  }
  /* ---- fingers: drag from my troops = arrow, elsewhere = move the map, two fingers = zoom ---- */
  const pts = new Map(); let drag = null;
  const landAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.dataset ? el.dataset.id || null : null; };
  function down(e) { e.target.closest('svg').setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { drag = { pinch: 1 }; line(); return; } const id = landAt(e.clientX, e.clientY); drag = { id, x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, on: false, arrow: planning() && id && G.s.lands[id].owner === G.me && Rush.size(here(id)) > 0 }; }
  function moved(e) {
    if (!pts.has(e.pointerId) || !drag) return; const was = [...pts.values()].map((p) => p.slice()); pts.set(e.pointerId, [e.clientX, e.clientY]); const now = [...pts.values()];
    if (drag.pinch && now.length === 2) { const d = (p) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]); cam.x += ((now[0][0] + now[1][0]) - (was[0][0] + was[1][0])) / 2; cam.y += ((now[0][1] + now[1][1]) - (was[0][1] + was[1][1])) / 2; return zoom(d(now) / Math.max(1, d(was)), (now[0][0] + now[1][0]) / 2, (now[0][1] + now[1][1]) / 2); }
    if (drag.pinch) return; if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 11) { drag.on = true; if (drag.arrow) { G.put = null; if (G.sel !== drag.id) select(drag.id); draw(); } }
    if (!drag.on) return; if (drag.arrow) line(drag.id, toMap(e), landAt(e.clientX, e.clientY)); else { cam.x = drag.cx + e.clientX - drag.x; cam.y = drag.cy + e.clientY - drag.y; place(); }
  }
  function up(e) { pts.delete(e.pointerId); const d = drag; if (!d) return; if (d.pinch) { if (!pts.size) drag = null; return; } drag = null; line(); if (e.type === 'pointercancel') return; if (!d.on) return tap(d.id); if (d.arrow) { const to = landAt(e.clientX, e.clientY); if (!to || to === d.id) return draw(); if (!send(d.id, to)) { toast(gun() ? 'Out of range' : G.s.lands[to].owner === G.me ? 'Too far. Troops move up to 2 of your lands.' : 'Too far. Attack a land next to yours.'); draw(); } } }

  /* ---- drawing ---- */
  const el = (h) => { const g = document.createElementNS(NS, 'g'); g.innerHTML = h; return g.firstElementChild; };
  const spot = (id) => [B.by[id].cx, B.by[id].cy], col = (p) => (p == null ? '#6E7A78' : G.s.players[p].color), txt = (p) => (p != null && light(col(p)) ? '#16242B' : '#fff');
  function chip(id, owner, troops, fresh) {
    const ks = Rush.ORDER.filter((k) => troops[k] > 0); if (!ks.length) return ''; const [x, y] = spot(id), n = ks.length, per = n > 4 ? 3 : n, rows = Math.ceil(n / per), w = per * 47 + 10, h = rows * 74 + 6;
    return `<g class="chip${fresh ? ' fresh' : ''}" pointer-events="none" transform="translate(${x - w / 2} ${y - h / 2 + 6})" color="${txt(owner)}"><rect width="${w}" height="${h}" rx="8" fill="${col(owner)}"/>${ks.map((k, i) => { const X = 5 + (i % per) * 47, Y = 4 + Math.floor(i / per) * 74; return `<svg x="${X + 3}" y="${Y}" width="41" height="41" viewBox="0 0 24 24">${Icons.paths(U[k].icon)}</svg><text x="${X + 23.5}" y="${Y + 67}">${troops[k]}</text>`; }).join('')}</g>`;
  }
  function curve(a, b, cut = 46) { const [x1, y1] = a, [x2, y2] = b, d = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / d, uy = (y2 - y1) / d, bend = Math.min(40, d * .14), mx = (x1 + x2) / 2 - uy * bend, my = (y1 + y2) / 2 + ux * bend, ex = x2 - ux * cut * .45, ey = y2 - uy * cut * .45, ax = ex - mx, ay = ey - my, al = Math.hypot(ax, ay) || 1; return { d: `M${x1} ${y1}Q${mx} ${my} ${ex - ax / al * 22} ${ey - ay / al * 22}`, tip: [ex, ey], ang: Math.atan2(ay, ax) * 180 / Math.PI, mid: [(x1 + 2 * mx + ex) / 4, (y1 + 2 * my + ey) / 4] }; }
  function arrow(a, b, color, cls, units) { const c = curve(a, b), n = units ? Rush.size(units) : 0; return `<g class="arrow ${cls || ''}" style="--c:${color}" pointer-events="none"><path class="out" d="${c.d}"/><path class="in" d="${c.d}"/><path class="hd" d="M8 0L-30 -24L-20 0L-30 24Z" transform="translate(${c.tip}) rotate(${c.ang})"/>${n ? `<g class="badge" transform="translate(${c.mid})"><circle r="24" fill="${color}"/><text y="12" style="fill:${light(color) ? '#16242B' : '#fff'}">${n}</text></g>` : ''}</g>`; }
  function line(from, p, over) { const g = $('.fx'); if (!g) return; const o = g.querySelector('.live'); if (o) o.remove(); if (!from) return; const ok = over && options(from, G.go)[over], a = el(arrow(spot(from), ok ? spot(over) : p, ok ? col(G.me) : '#5B6B70', gun() ? 'bomb' : '', G.go)); a.classList.add('live'); g.append(a); }
  // the lands as they are now, or as a step of the reveal shows them
  function paint(lands, extra) {
    for (const p of app.querySelectorAll('.land')) { const o = lands[p.dataset.id].owner; p.style.fill = o == null ? '' : col(o); p.classList.toggle('mine', o === G.me); }
    $('.chips').innerHTML = B.ids.map((id) => { const l = lands[id], t = extra ? extra(id) : l.troops; return chip(id, l.owner, t, extra && l.owner === G.me && G.plan.buys.some((b) => b.at === id)); }).join('');
    $('.marks').innerHTML = B.ids.map((id) => { const t = B.by[id], home = G.s.homes.indexOf(id), at = [t.cx, t.cy - (Rush.size(lands[id].troops) || home >= 0 ? 62 : 0)], m = home >= 0 ? 'capital' : B.city(id) ? 'city' : B.oil(id) ? 'oil' : null; if (!m) return ''; const mk = (kind, x, y, r) => `<g class="mark" pointer-events="none" transform="translate(${x} ${y})"><circle r="${r}" fill="${kind === 'capital' ? '#F0B93A' : kind === 'oil' ? '#16242B' : '#fff'}"/><svg x="${-r * .7}" y="${-r * .7}" width="${r * 1.4}" height="${r * 1.4}" viewBox="0 0 24 24" color="${kind === 'oil' ? '#fff' : '#16242B'}">${Icons.paths(kind)}</svg></g>`; return mk(m, at[0], at[1], m === 'capital' ? 32 : 23) + (m !== 'oil' && B.oil(id) ? mk('oil', at[0] + 52, at[1], 20) : ''); }).join('');
  }
  function draw() {
    if (page !== 'table') return; const s = G.s, me = s.players[G.me], plan = planning(); top();
    if (G.stage !== 'plan') { low(); $('.strip').className = 'strip'; return; }
    paint(s.lands, (id) => (s.lands[id].owner === G.me ? here(id) : s.lands[id].troops));
    const can = G.put ? Object.fromEntries(Rush.own(s, G.me).map((x) => [x, 'put'])) : G.sel ? options(G.sel, G.go) : G.roll ? Object.fromEntries(B.near[G.roll.to].filter((x) => x !== G.roll.from && s.lands[x].owner !== G.me).map((x) => [x, 'roll'])) : {};
    $('.world').classList.toggle('dim', !!(G.put || G.sel || G.roll)); for (const p of app.querySelectorAll('.land')) { p.classList.toggle('can', !!can[p.dataset.id]); p.classList.toggle('sel', p.dataset.id === G.sel || (G.roll && p.dataset.id === G.roll.to)); }
    const c = col(G.me), all = {}; let h = ''; for (const o of G.plan.orders) { h += arrow(spot(o.from), spot(o.to), c, o.bomb ? 'bomb' : '', o.units); if (o.then) h += arrow(spot(o.to), spot(o.then), c, 'roll', { T: o.units.T }); if (!o.bomb && s.lands[o.to].owner !== G.me) { const a = all[o.to] = all[o.to] || {}; for (const k in o.units) a[k] = (a[k] || 0) + o.units[k]; } }
    for (const id in all) { const f = Rush.forecast(all[id], s.lands[id].troops), [x, y] = spot(id); h += `<g class="badge" pointer-events="none" transform="translate(${x + 44} ${y + 48})"><circle r="25" fill="${f.win ? '#1C5E46' : '#A8321C'}"/>${f.win ? `<text y="12">${Rush.size(f.left)}</text>` : '<path d="M-10-10 10 10M10-10-10 10" stroke="#fff" stroke-width="7" stroke-linecap="round"/>'}</g>`; }
    G.bare = plan ? Rush.caps(s, G.me).filter((id) => !Rush.size(here(id)) && !G.plan.orders.some((o) => o.to === id)) : [];     // a capital that nobody guards
    for (const id of G.bare) { const [x, y] = spot(id); h += `<g transform="translate(${x} ${y + 10})" pointer-events="none"><g class="warn"><circle r="30"/><text y="15">!</text></g></g>`; }
    $('.arrows').innerHTML = h; low(); strip(plan);
  }
  function top() {
    const s = G.s, k = Rush.crown(s); $('.rd').innerHTML = `<b>${G.stage === 'plan' ? 'Plan' : 'Reveal'}</b><small>Round ${G.shownRound || s.round} of ${Rush.RULES.rounds}</small>`;
    $('.who').innerHTML = s.players.map((p, i) => `<span class="pl${i === G.me ? ' me' : ''}${light(p.color) ? ' dark' : ''}${G.ticks && G.ticks[i] && G.stage === 'plan' ? ' ready' : ''}${p.alive ? '' : ' out'}" style="--c:${p.color}" title="${esc(p.name)}: ${Rush.caps(s, i).length} capitals, ${Rush.own(s, i).length} lands">${k === i ? `<span class="cr">${ic('crown', 18)}</span>` : ''}${ic('capital', 15)}${Rush.caps(s, i).length}</span>`).join('');
  }
  function low() {
    const s = G.s, me = s.players[G.me], c = G.stage === 'plan' ? cost() : me, inc = Rush.income(s, G.me, MAP), on = planning(), can = on ? have() : me.have, yard = on && Rush.own(s, G.me).length;
    $('.cash').innerHTML = `<span>${ic('money', 22)}${c.money}<em>+${inc.money}</em></span><span>${ic('oil', 20)}${c.oil}<em>+${inc.oil}</em></span><button class="undo" data-a="undo" ${on && G.hist.length ? '' : 'disabled'}>Undo</button><button class="go${G.ready ? ' on' : ''}" data-a="ready" ${on ? '' : 'disabled style="opacity:.4"'}>${G.ready ? 'Waiting' : G.net ? 'Ready' : 'Go'}</button>`;
    $('.shop').innerHTML = Rush.ORDER.filter((k) => can.includes(k) || k !== 'P' || !can.includes('A')).map((k) => { const u = U[k], ok = can.includes(k); return ok ? `<button class="buy${on && G.put === k ? ' held' : ''}" data-a="buy" data-u="${k}" aria-label="Buy ${u.name}" ${on && yard && u.money <= c.money && u.oil <= c.oil ? '' : 'disabled'} style="background:${col(G.me)}!important;color:${txt(G.me)}!important">${uic(k, 28)}<span>${ic('money', 12)}${u.money}${u.oil ? ic('oil', 11) + u.oil : ''}</span></button>` : `<button class="buy lock" data-a="locked" aria-label="${u.name}, locked">${uic(k, 24)}<span>City</span></button>`; }).join('');
  }
  // drag a troop from the shop onto a land
  let carry = null; const ghost = (e) => { if (!carry.el) { carry.el = document.createElement('div'); carry.el.className = 'ghost'; carry.el.style.cssText = `background:${col(G.me)};color:${txt(G.me)}`; carry.el.innerHTML = uic(carry.k, 34); app.append(carry.el); } carry.el.style.transform = `translate(${e.clientX - 28}px,${e.clientY - 74}px)`; const id = landAt(e.clientX, e.clientY - 46) || landAt(e.clientX, e.clientY); carry.at = id && G.s.lands[id].owner === G.me ? id : null; for (const p of app.querySelectorAll('.land')) p.classList.toggle('sel', p.dataset.id === carry.at); };
  app.addEventListener('pointerdown', (e) => { const b = e.target.closest('.buy[data-a=buy]'); if (b && !b.disabled && planning()) carry = { k: b.dataset.u, x: e.clientX, y: e.clientY, id: e.pointerId }; });
  addEventListener('pointermove', (e) => { if (!carry || e.pointerId !== carry.id) return; if (!planning()) return drop(); if (!carry.on && Math.hypot(e.clientX - carry.x, e.clientY - carry.y) > 12) { carry.on = true; G.sel = G.roll = G.last = null; G.put = carry.k; draw(); } if (carry.on) ghost(e); });
  function drop() { if (carry && carry.el) carry.el.remove(); const c = carry; carry = null; return c; }
  addEventListener('pointerup', (e) => { if (!carry || e.pointerId !== carry.id) return; const c = drop(); if (!c.on) return; dragged = Date.now(); if (!G) return; G.put = null; if (!place1(c.k, c.at)) draw(); }); addEventListener('pointercancel', () => { if (drop() && G && planning()) { G.put = null; draw(); } }); let dragged = 0;
  const words = (u) => Rush.ORDER.filter((k) => u[k]).map((k) => `${u[k]} ${U[k].name}`).join(', ');
  function strip(on) {
    const x = $('.strip'), s = G.s; let h = ''; const nm = (id) => B.by[id].name;
    if (!on) h = G.s.players[G.me].alive ? '' : '<p><b>You are out.</b> Watch the others, or leave.</p><button class="btn plain" data-a="quit">Leave</button>';
    else if (G.put) h = `<button class="x" data-a="close" aria-label="Close">×</button><p><b>${U[G.put].name}.</b> Tap any land of yours to place it. Tap again for more.</p>`;
    else if (G.sel) { const t = here(G.sel), ks = Rush.ORDER.filter((k) => t[k]), g = gun(); h = `<button class="x" data-a="close" aria-label="Close">×</button><p><b>${nm(G.sel)}.</b> ${!ks.length ? 'No troops left here.' : g ? `Tap a white land to bomb it. ${U[g].line}` : 'Tap a white land, or drag to it.'}</p>${ks.length ? `<div class="row">${ks.map((k) => `<button class="send${G.go[k] ? ' on' : ''}" data-a="fewer" data-u="${k}" aria-label="${U[k].name}: send ${G.go[k] || 0} of ${t[k]}">${uic(k, 24)}${G.go[k] || 0}/${t[k]}</button>`).join('')}<small style="flex:1;min-width:90px;align-self:center">Tap a troop to send fewer.</small></div>` : ''}`; }
    else if (G.roll) h = `<button class="x" data-a="close" aria-label="Close">×</button><p><b>Tanks can roll on.</b> Tap a second land next to ${nm(G.roll.to)}, or carry on planning.</p>`;
    else if (G.last) { const o = G.last, l = s.lands[o.to], all = {}; for (const q of G.plan.orders) if (q.to === o.to && !q.bomb) for (const k in q.units) all[k] = (all[k] || 0) + q.units[k]; const f = Rush.forecast(all, l.troops); h = `<button class="x" data-a="close" aria-label="Close">×</button><p>${o.bomb ? `<b>${nm(o.to)}</b> will be bombed.` : l.owner === G.me ? `${words(o.units)} will move to <b>${nm(o.to)}</b>.` : !Rush.size(l.troops) ? `<b>${nm(o.to)}</b> is empty. It is yours if nobody else comes.` : f.win ? `<b>You win at ${nm(o.to)}</b> with ${Rush.size(f.left)} left, if nobody else comes.${G.bare.length ? ` But ${nm(G.bare[0])} has no guards.` : ''}` : `<b>You lose at ${nm(o.to)}.</b> Send more, or a troop that beats ${U[Rush.ORDER.filter((k) => l.troops[k]).sort((a, b) => l.troops[b] - l.troops[a])[0]].name}.`}</p>`; }
    else if (G.look) { const l = s.lands[G.look], w = l.owner == null ? 'Nobody’s' : esc(s.players[l.owner].name) + '’s', pays = s.homes.includes(G.look) ? `a capital: pays ${Rush.RULES.capital}` : B.city(G.look) ? `a city: pays ${Rush.RULES.city} and unlocks a troop` : `pays ${Rush.RULES.land}`; h = `<p><b>${nm(G.look)}.</b> ${w}, ${pays}${B.oil(G.look) ? ' and 1 oil' : ''}. ${words(l.troops) || 'No troops'}.</p>`; }
    else if (s.round <= 2 && !G.plan.orders.length) h = `<p><b>${s.round === 1 ? 'Grab land first.' : 'Now look at your neighbours.'}</b> ${s.round === 1 ? 'Drag from your troops to a grey land. New troops go on any land of yours.' : 'What will they attack? Guard it, or hit them where they left.'}</p>`;
    x.innerHTML = h; x.className = 'strip' + (h ? ' on' : '');
  }
  let tt; function toast(t) { const f = $('.field') || app; let x = $('.toast'); if (!x) { x = document.createElement('div'); x.className = 'toast'; x.setAttribute('role', 'status'); f.append(x); } x.textContent = t; clearTimeout(tt); tt = setTimeout(() => x.remove(), 2600); }
  function pickSheet() { const old = $('.pick'); if (old) old.remove(); if (!planning() || G.plan.pick || !G.s.players[G.me].picks) return; const l = Rush.LATER.filter((k) => !G.s.players[G.me].have.includes(k)); if (!l.length) return; const d = document.createElement('div'); d.className = 'pick'; d.style.setProperty('--me', col(G.me)); d.innerHTML = `<div><h2>You took a city. Choose a new troop.</h2>${l.map((k) => `<button class="opt" data-a="pick" data-u="${k}"><span class="sq">${uic(k, 32)}</span><span><b>${U[k].name}</b>${U[k].line}</span></button>`).join('')}</div>`; app.append(d); snd('promotion'); }

  /* ================= the clock ================= */
  let beat = 0; function loop() { requestAnimationFrame(loop); if (page !== 'table' || !G) return; const c = $('.clock'), i = $('.bar i'); if (G.stage !== 'plan' || !G.ends) { if (c.textContent) { c.textContent = ''; c.className = 'clock'; } i.style.transform = `scaleX(${G.stage === 'plan' ? 1 : 0})`; return; }
    const left = Math.max(0, G.ends - Date.now()), n = Math.ceil(left / 1000); i.style.transform = `scaleX(${Math.min(1, left / G.planMs)})`; if (c.textContent !== String(n)) { c.textContent = n; c.className = 'clock' + (n <= 10 ? ' hot' : ''); if (n <= 10 && n > 0 && beat !== n && !G.ready) { beat = n; snd('tap'); } } }
  requestAnimationFrame(loop);

  /* ================= the reveal ================= */
  async function reveal(before, stages, after) {
    const run = G.run = {}, my = G.me, wait = (ms) => new Promise((ok) => { if (run.skip) return ok(); const t = setTimeout(ok, ms); (run.w = run.w || []).push(() => { clearTimeout(t); ok(); }); }), gone = () => G === null || G.run !== run, T = Rush.TIME;
    G.stage = 'show'; G.put = G.sel = G.roll = G.last = null; const ps = $('.pick'); if (ps) ps.remove(); $('.world').classList.remove('dim'); app.querySelectorAll('.can,.sel').forEach((x) => x.classList.remove('can', 'sel')); draw();
    const f = $('.field'), fx = $('.fx'), ar = $('.arrows'), sk = document.createElement('button'); sk.className = 'skip'; sk.dataset.a = 'skip'; sk.textContent = 'Skip'; f.append(sk);
    const anim = (x, k, o) => { if (run.skip || !x) return; x.animate(k, Object.assign({ duration: 400, easing: 'ease-out', fill: 'both' }, o)); }, word = (t) => { const w = document.createElement('div'); w.className = 'word'; w.textContent = t; f.append(w); anim(w, [{ opacity: 0, transform: 'scale(1.6)' }, { opacity: 1, transform: 'scale(1)', offset: .25 }, { opacity: 1, offset: .75 }, { opacity: 0 }], { duration: 1000 }); setTimeout(() => w.remove(), 1050); };
    const big = async (color, t, p) => { if (run.skip) return; const w = document.createElement('div'); w.className = 'big'; w.style.setProperty('--c', color); if (light(color)) w.style.color = '#16242B'; w.innerHTML = `${ic('capital', 76)}<h2>${t}</h2><p>${p || ''}</p>`; f.append(w); anim(w, [{ opacity: 0 }, { opacity: .96, offset: .15 }, { opacity: .96, offset: .8 }, { opacity: 0 }], { duration: T.capital - 100 }); await wait(T.capital); w.remove(); };
    const boom = (x, y, r = 1) => { const b = el(`<g transform="translate(${x} ${y})"><g><circle r="${46 * r}" fill="#F0B93A"/><svg x="${-34 * r}" y="${-34 * r}" width="${68 * r}" height="${68 * r}" viewBox="0 0 24 24" color="#A8321C">${Icons.paths('strike')}</svg></g></g>`); fx.append(b); anim(b.firstElementChild, [{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1.25)', opacity: 1, offset: .4 }, { transform: 'scale(1)', opacity: 0 }], { duration: 750 }); setTimeout(() => b.remove(), 780); };
    const float = (x, y, t, ms = 900) => { const b = el(`<g class="float" transform="translate(${x} ${y})"><text>${esc(t)}</text></g>`); fx.append(b); anim(b.firstElementChild, [{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'translateY(-20px)', opacity: 1, offset: .25 }, { transform: 'translateY(-50px)', opacity: 0 }], { duration: ms }); setTimeout(() => b.remove(), ms); };
    const NM = (p) => (p === my ? 'You' : p == null ? 'Nobody' : after.players[p].name);
    let cur = stages[0].lands; paint(cur);
    for (const g of stages) {
      if (gone()) return;
      if (g.kind === 'orders') {
        ar.innerHTML = g.orders.map((o) => arrow(spot(o.from), spot(o.to), col(o.p), o.bomb ? 'bomb' : '', o.units) + (o.then ? arrow(spot(o.to), spot(o.then), col(o.p), 'roll') : '')).join(''); if (g.orders.length) { word('Reveal'); snd('turn'); [...ar.children].forEach((x, i) => anim(x, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: Math.min(500, i * 25) })); await wait(T.orders); } else await wait(250);
      } else if (g.kind === 'bombs') {
        g.events.forEach((e, i) => setTimeout(() => { if (gone() || run.skip) return; const [x1, y1] = spot(e.from), [x2, y2] = spot(e.to), b = el(`<circle r="13" fill="#16242B" stroke="#fff" stroke-width="4"/>`); fx.append(b); snd(e.unit === 'F' ? 'aircraft' : 'artillery'); anim(b, [{ transform: `translate(${x1}px,${y1}px)` }, { transform: `translate(${(x1 + x2) / 2}px,${(y1 + y2) / 2 - 90}px)`, offset: .5 }, { transform: `translate(${x2}px,${y2}px)` }], { duration: 450, easing: 'linear' }); setTimeout(() => { b.remove(); boom(x2, y2, .8); float(x2, y2 - 40, e.shot ? 'Shot down' : e.kill ? `−1 ${U[e.kill].name}` : 'Miss'); snd(e.shot ? 'flak' : 'hit'); }, 460); }, Math.min(300, i * 80)));
        await wait(T.bomb + 250); cur = g.lands; paint(cur);
      } else if (g.kind === 'march' || g.kind === 'roll') {
        const go = g.events.filter((e) => e.t === 'go'), fights = g.events.filter((e) => e.t === 'fight'), takes = g.events.filter((e) => e.t === 'take'), meets = fights.filter((e) => e.meet);
        const left = {}; for (const id of B.ids) left[id] = { owner: cur[id].owner, troops: { ...cur[id].troops } }; for (const e of go) for (const k in e.units) if (left[e.from].owner === e.p) left[e.from].troops[k] = Math.max(0, (left[e.from].troops[k] || 0) - e.units[k]); paint(left); ar.innerHTML = ''; if (g.kind === 'roll') word('Tanks roll on');
        snd(go.some((e) => e.units.T) ? 'drive' : 'march'); const at = new Map(), meet = (e) => meets.find((m) => (m.from === e.from && m.at === e.to) || (m.at === e.from && m.from === e.to)), into = {}; for (const e of go) (into[e.to] = into[e.to] || []).push(e);
        const tok = go.map((e) => { const [x1, y1] = spot(e.from), m = meet(e); let [x2, y2] = spot(e.to); if (m) { x2 = (x1 + x2) / 2 + (x1 - x2) * .06; y2 = (y1 + y2) / 2 + (y1 - y2) * .06; } else if (into[e.to].length > 1 || cur[e.to].owner !== e.p) { const d = Math.hypot(x2 - x1, y2 - y1) || 1; x2 -= (x2 - x1) / d * 52; y2 -= (y2 - y1) / d * 52; } const n = Rush.size(e.units), k = ['T', 'P', 'R', 'I', 'F', 'A'].find((q) => e.units[q]), t = el(`<g><circle r="37" fill="${col(e.p)}" stroke="#fff" stroke-width="5"/><svg x="-31" y="-25" width="38" height="38" viewBox="0 0 24 24" color="${txt(e.p)}">${Icons.paths(U[k].icon)}</svg><text x="17" y="13" font-family="Fira Table" font-weight="800" font-size="35" text-anchor="middle" fill="${txt(e.p)}">${n}</text></g>`); fx.append(t); t.setAttribute('transform', `translate(${x2} ${y2})`); if (!run.skip && !calm) t.animate([{ transform: `translate(${x1}px,${y1}px)` }, { transform: `translate(${x2}px,${y2}px)` }], { duration: T.go - 60, easing: 'ease-in-out' }); at.set(e, [x2, y2]); return t; });
        await wait(T.go); if (gone()) return;
        const where = (e) => { const [x, y] = spot(e.at); if (!e.meet) return [x, y]; const [a, b] = spot(e.from); return [(x + a) / 2, (y + b) / 2]; }, others = fights.filter((e) => !Rush.mine(e, my));
        if (others.length) { others.forEach((e, i) => setTimeout(() => { if (gone() || run.skip) return; const [x, y] = where(e); boom(x, y); float(x, y - 50, e.win ? `${NM(e.win === 'a' ? e.a : e.b)} ${e.rivals || e.meet ? 'wins' : e.win === 'a' ? 'takes it' : 'holds'}` : 'All gone', 1000); }, i * 40)); snd('rifles'); await wait(T.others); }
        for (const e of fights.filter((x) => Rush.mine(x, my))) { if (gone()) return; await duel(e, where(e)); }
        tok.forEach((t) => t.remove()); const was = cur; cur = g.lands; paint(cur); for (const e of takes) { const p = app.querySelector(`.land[data-id="${e.at}"]`); anim(p, [{ opacity: .2 }, { opacity: 1 }], { duration: 420 }); if (e.p === my && e.pay) float(...spot(e.at), `+${e.pay} from the crown`, 1200); } if (takes.some((e) => e.p === my)) snd('capture'); await wait(T.take);
        for (const e of takes.filter((x) => x.capital)) { if (gone()) return; const w = after.players[e.p], h = B.by[e.at].name; snd(e.was === my ? 'lost' : 'capital'); if (navigator.vibrate && (e.was === my || e.p === my)) navigator.vibrate([60, 40, 120]); await big(w.color, e.p === my ? `You took ${h}` : e.was === my ? `${esc(w.name)} took your capital` : `${esc(w.name)} took ${h}`, e.was === my ? 'Keep fighting. Take it back.' : 'A capital has fallen'); }
      } else if (g.kind === 'after') { cur = g.lands; paint(cur); for (const e of g.events) if (e.t === 'revenge') { boom(...spot(e.at), 1.1); float(...spot(e.at), e.p === my ? 'Your revenge army' : `${NM(e.p)}’s revenge army`, 1600); } const mine = g.events.find((e) => e.t === 'revenge' && e.p === my), out = g.events.find((e) => e.t === 'out'); if (mine) toast(`A revenge army of 6 joined you in ${B.by[mine.at].name}.`); else if (out) toast(out.p === my ? 'You are out of the match.' : `${NM(out.p)} is out of the match.`); snd('buy'); await wait(T.after); }
    }
    if (gone()) return; sk.remove(); fx.innerHTML = ''; ar.innerHTML = '';
    // one of my own fights, troop against troop
    async function duel(e, [x, y]) {
      if (run.skip) return; const mineA = e.a === my, I = mineA ? 'a' : 'b', H = mineA ? 'b' : 'a', d = document.createElement('div'), men = (u) => Rush.ORDER.flatMap((k) => Array.from({ length: u[k] || 0 }, () => k)), units = { a: men(e.au), b: men(e.bu) }, who = { a: e.a, b: e.b }, row = (q) => `<div class="side${light(col(who[q])) ? ' dark' : ''}" style="--c:${col(who[q])}"><b>${who[q] === my ? 'You' : who[q] == null ? 'Guards' : esc(after.players[who[q]].name)}</b><span class="men" data-s="${q}">${units[q].map((k) => `<i data-k="${k}">${uic(k, units[q].length > 14 ? 20 : 28)}</i>`).join('')}</span></div>`;
      d.className = 'duel'; if (y * cam.k + cam.y < $('.field').clientHeight * .42) { d.style.top = 'auto'; d.style.bottom = '12px'; } d.innerHTML = row(H) + row(I) + `<div class="res">${e.meet ? 'You met on the road' : e.rivals ? `You both want ${B.by[e.at].name}` : mineA ? `Attack on ${B.by[e.at].name}` : `${B.by[e.at].name} is under attack`}</div>`; f.append(d); anim(d, [{ transform: 'translateY(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 180 }); boom(x, y);
      await wait(450); const n = Math.min(8, e.duels.length), step = (T.duel * n) / e.duels.length; for (const q of e.duels) { if (gone() || run.skip) break; const A = d.querySelector(`[data-s=a] i[data-k="${q.a}"]:not(.dead)`), C = d.querySelector(`[data-s=b] i[data-k="${q.b}"]:not(.dead)`); [A, C].forEach((z) => z && z.classList.add('hit')); snd(Sound.fire({ kind: q.a === 'T' ? 'vehicle' : 'foot', sound: q.a === 'R' ? 'rocket' : q.a === 'T' ? 'tankgun' : '' })); await wait(step * .55); if (A) { A.classList.remove('hit'); if (q.aDead) A.classList.add('dead'); } if (C) { C.classList.remove('hit'); if (q.bDead) C.classList.add('dead'); } await wait(step * .45); }
      const win = e.win === I, r = d.querySelector('.res'); r.textContent = !e.win ? 'Nobody is left' : win ? (e.meet ? 'You broke through' : e.rivals ? 'You beat them to it' : mineA ? `You took ${B.by[e.at].name}` : `You held ${B.by[e.at].name}`) : e.meet || e.rivals ? 'Your army was beaten' : mineA ? 'Your attack failed' : `You lost ${B.by[e.at].name}`; r.style.cssText = `background:${win ? '#1C5E46' : '#A8321C'};color:#fff`; snd(win ? 'hit' : 'miss'); await wait(T.card - 450 - 60); d.remove();
    }
  }
  function begin(s, ms, plan) { G.s = s; G.stage = 'plan'; G.plan = plan ? { pick: plan.pick, buys: plan.buys.slice(), orders: plan.orders.map((o) => ({ ...o, units: { ...o.units } })) } : blank(); G.hist = []; G.ready = false; G.put = G.sel = G.roll = G.last = G.look = null; G.shownRound = 0; if (ms != null) G.ends = Date.now() + ms; beat = 0; draw(); if (G.first) { G.first = false; fit(true); } pickSheet(); const n = Rush.RULES.rounds - s.round; if (n === 2 || n === 0) toast(n ? '3 rounds left. Most capitals wins.' : 'Last round. Everything counts.'); }

  /* ================= alone against bots ================= */
  function solo() {
    const seed = Math.random().toString(36).slice(2), names = ['You', 'Dunmore', 'Verra', 'Ilse'], s = Rush.newGame({ map: MAP, seed, players: names.map((name, i) => ({ name, color: COLORS[i], bot: i > 0 })) }); G = { me: 0, s, net: false, rng: Rush.rng(seed + 'b'), planMs: Rush.RULES.planMs }; table(); begin(s);
  }
  async function soloGo() {
    if (G.stage !== 'plan') return; const g = G, s = g.s, plans = s.players.map((p, i) => (i === g.me ? g.plan : Rush.bot(s, i, pref.level, g.rng, MAP))), o = Rush.resolve(s, plans, MAP); g.shownRound = s.round; await reveal(s, o.stages, o.state); if (G !== g) return; g.s = o.state; if (o.state.over) return overPage(); begin(o.state); if (!o.state.players[g.me].alive) setTimeout(() => G === g && g.stage === 'plan' && soloGo(), 900);
  }

  /* ================= with friends ================= */
  const net = { code: '', tok: '', run: 0, seq: 0, no: 0, last: 0 };
  const call = async (route, b) => { let r, j; try { r = await fetch('api/' + route, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + net.tok }, body: JSON.stringify({ code: net.code, ...b }) }); j = await r.json(); } catch (e) { throw new Error('No connection. Try again.'); } if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong.'), { status: r.status }); return j; };
  const token = () => { let t = store.get('token'); if (!t) { t = Array.from(crypto.getRandomValues(new Uint8Array(20)), (x) => x.toString(16).padStart(2, '0')).join(''); store.set('token', t); } return (net.tok = t); };
  async function enter(route, code) { token(); const n = ($('#nm') || {}).value; if (n != null) { pref.name = n.trim(); store.set('pref', pref); } net.code = code || ''; app.querySelectorAll('.btn').forEach((x) => { x.disabled = true; }); const e = $('.err'); if (e) { e.style.color = 'inherit'; e.textContent = 'Connecting. This can take a minute if the server was asleep.'; } try { const r = await call(route, { name: pref.name }); net.code = r.code; store.set('room', r.code); listen(); } catch (x) { err = x.message; home(); } }
  async function listen() {
    const run = ++net.run; let miss = 0; net.seq = net.no = 0;
    while (run === net.run) {
      try { const stop = new AbortController(); net.stop = stop; const r = await fetch('api/stream?code=' + net.code, { headers: { Authorization: 'Bearer ' + net.tok }, cache: 'no-store', signal: stop.signal });
        if (r.status === 404 || r.status === 403) { store.set('room', null); net.run++; err = 'That room is closed.'; return home(); } if (!r.ok) throw new Error('line'); miss = 0; net.last = Date.now(); const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
        for (;;) { const { value, done } = await rd.read(); if (done || run !== net.run) break; net.last = Date.now(); buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const l = buf.slice(0, i).split('\n').find((q) => q.startsWith('data: ')); buf = buf.slice(i + 2); if (l) got(JSON.parse(l.slice(6))); } if (buf.startsWith(': \n')) buf = buf.slice(3); }
      } catch (e) { /* try again below */ } if (run !== net.run) return; if (++miss > 1 && page === 'table') toast('Connection lost. Trying again.'); await new Promise((ok) => setTimeout(ok, Math.min(4000, 400 * miss)));
    }
  }
  setInterval(() => { if (net.stop && net.code && net.last && Date.now() - net.last > 40e3) { net.last = Date.now(); net.stop.abort(); } }, 5000); document.addEventListener('visibilitychange', () => { if (!document.hidden && net.stop && net.code && Date.now() - net.last > 16e3) net.stop.abort(); });
  async function got(m) {
    if (m.tick) { if (G && G.net && m.seq === net.seq) { G.ticks = m.tick; if (page === 'table') top(); } return; } const r = m.room, g = m.game;
    if (r.status === 'lobby' || !g) { G = null; net.seq = 0; return lobby(m); }
    const arrive = Date.now(), fresh = !G || !G.net || G.no !== g.no; if (!fresh && g.seq === net.seq) { G.ticks = g.ready; if (page === 'table') top(); return; }
    const step = !fresh && g.seq === net.seq + 1 && g.stages && !document.hidden; net.seq = g.seq; if (fresh) { G = { me: m.me, net: true, no: g.no, s: g.state, planMs: g.planMs }; table(); } const me = G, seq = g.seq; me.ends = 0; me.ticks = g.ready;
    if (step) { me.shownRound = me.s.round; await reveal(me.s, g.stages, g.state); if (G !== me || net.seq !== seq) return; }
    me.run = null; if (g.state.over) { me.s = g.state; return overPage(); } begin(g.state, g.msLeft - (Date.now() - arrive), step ? null : g.plan);
  }
  let st; function sendPlan(now) { if (!G || !G.net) return; clearTimeout(st); const g = G, seq = net.seq, f = () => { if (G === g && net.seq === seq && g.stage === 'plan') call('plan', { seq, plan: g.plan, ready: g.ready }).catch(() => { clearTimeout(st); st = setTimeout(f, 900); }); }; if (now) f(); else st = setTimeout(f, 180); }
  const quit = () => { net.run++; if (net.stop) net.stop.abort(); if (net.code) call('leave', {}).catch(() => {}); store.set('room', null); net.code = ''; if (location.search) history.replaceState(null, '', location.pathname); home(); };

  /* ================= buttons ================= */
  app.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-a]'); if (!b || b.disabled) return; const a = b.dataset.a, u = b.dataset.u; if (a !== 'buy') snd('tap');
    if (a === 'solo') solo(); else if (a === 'home') home(); else if (a === 'old') location.href = '../'; else if (a === 'lvl') { pref.level = b.dataset.v; const n = $('#nm'); if (n) pref.name = n.value.trim(); store.set('pref', pref); home(); }
    else if (a === 'create') enter('create'); else if (a === 'join') { const c = $('#cd').value.trim().toUpperCase(); if (c.length !== 4) { $('.err').textContent = 'The code has 4 letters.'; return; } enter('join', c); }
    else if (a === 'set') { const v = b.dataset.v; call('set', { [b.dataset.k]: b.dataset.k === 'level' ? v : +v }).catch((e) => toast(e.message)); } else if (a === 'start') { b.disabled = true; call('start', {}).catch((e) => { b.disabled = false; toast(e.message); }); } else if (a === 'again') call('again', {}).catch((e) => toast(e.message)); else if (a === 'leave' || (a === 'quit' && G && G.net)) quit(); else if (a === 'quit') home();
    else if (a === 'invite') { const link = `${location.origin}${location.pathname}?r=${net.code}`; try { if (navigator.share) await navigator.share({ title: 'Break Open', text: 'Play Break Open with me', url: link }); else { await navigator.clipboard.writeText(link); toast('Link copied'); } } catch (e) { if (e.name !== 'AbortError') toast(link); } }
    else if (a === 'skip') { if (G && G.run) { G.run.skip = true; (G.run.w || []).forEach((f) => f()); app.querySelectorAll('.duel,.big,.word').forEach((x) => x.remove()); } }
    else if (!planning()) return;
    else if (a === 'buy') { if (Date.now() - dragged < 350) return; if (G.sel) return place1(u, G.sel); snd('tap'); G.put = G.put === u ? null : u; G.roll = G.last = null; draw(); }
    else if (a === 'locked') toast('Take a city to unlock a new troop.'); else if (a === 'undo') { if (G.hist.length) { G.plan = JSON.parse(G.hist.pop()); G.put = G.sel = G.roll = G.last = null; changed(); pickSheet(); } }
    else if (a === 'fewer') { const t = here(G.sel); if ('AF'.includes(u)) G.go = G.go[u] ? (G.go[u] > 1 ? { [u]: G.go[u] - 1 } : {}) : { [u]: t[u] }; else { if (gun()) G.go = {}; G.go[u] = G.go[u] ? G.go[u] - 1 : t[u]; if (!G.go[u]) delete G.go[u]; } draw(); }
    else if (a === 'close') { G.put = G.sel = G.roll = G.last = null; draw(); } else if (a === 'pick') { save(); G.plan.pick = u; b.closest('.pick').remove(); toast(`${U[u].name} unlocked`); changed(); }
    else if (a === 'ready') { if (!G.net) return soloGo(); G.ready = !G.ready; if (G.ready) { G.put = G.sel = G.roll = G.last = null; } sendPlan(true); draw(); }
  });
  addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('.field')) e.preventDefault(); });
  window.game = { get G() { return G; }, net, tap, spot: (id) => { const r = $('.field').getBoundingClientRect(), [x, y] = spot(id); return [r.left + cam.x + x * cam.k, r.top + cam.y + y * cam.k]; } };
  const back = store.get('room'); if (back && (!code0 || code0 === back)) { token(); net.code = back; app.innerHTML = '<div class="page"><div><h1>Break Open</h1><p class="lead">Returning to your room.</p><button class="btn plain" data-a="leave">Cancel</button></div></div>'; listen(); } else home();
})();

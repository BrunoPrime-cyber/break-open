/* Break Open, the version where everyone plays at the same time. Pure rules, no screen, no network.
   Rush.newGame({map, players:[{name,color,bot}], seed}) -> state
   Rush.clean(state, p, plan) -> the part of a plan that is allowed. plan: { pick:'A', buys:[{at,unit}], orders:[{from,to,then,units:{T:2}} | {from,to,bomb:true,units:{F:1}}] }
   Rush.resolve(state, plans) -> { state, stages }   stages are what the phones show, in order
   Rush.bot(state, p, level, rng) -> plan */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.Rush = make(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const UNITS = {
    I: { id: 'I', icon: 'INF', name: 'Infantry', money: 2, oil: 0, beats: 'RPAF', line: 'Cheap. Beats Rockets.' },
    R: { id: 'R', icon: 'RKT', name: 'Rockets', money: 3, oil: 0, beats: 'TAF', line: 'Beats Tanks. Shoots down Aircraft.' },
    T: { id: 'T', icon: 'TNK', name: 'Tank', money: 3, oil: 1, beats: 'IPAF', line: 'Beats Infantry. Rolls on to a second land.' },
    A: { id: 'A', icon: 'ART', name: 'Artillery', money: 4, oil: 0, beats: '', gun: 1, line: 'Destroys 1 troop next door, from home.' },
    F: { id: 'F', icon: 'AIR', name: 'Aircraft', money: 4, oil: 1, beats: '', gun: 2, line: 'Destroys 1 troop up to 2 lands away.' },
    P: { id: 'P', icon: 'PAR', name: 'Paratroopers', money: 4, oil: 0, beats: 'RAF', jump: 3, line: 'Land up to 3 lands away. Fight like Infantry.' },
  };
  const ORDER = ['I', 'R', 'T', 'A', 'F', 'P'], FIGHT = ['I', 'R', 'T', 'P'], LATER = ['A', 'F', 'P'];
  const RULES = { rounds: 15, planMs: 45000, start: { money: 5, oil: 2 }, capital: 4, city: 2, land: 1, revenge: { I: 2, R: 2, T: 2 }, bounty: 3, crownFrom: 3, boost: { 3: { slate: 3, harbor: 1 }, 4: { market: 3 }, 5: { golden: 5, harbor: 3, frozen: 1 } } };
  const HOMES = { 2: ['harbor', 'golden'], 3: ['slate', 'harbor', 'honey'], 4: ['harbor', 'market', 'frozen', 'fog'], 5: ['wells', 'harbor', 'golden', 'frozen', 'fog'] };
  const OIL = ['orchard', 'lantern', 'market', 'banks', 'reeds', 'mills', 'gull'];
  const rng = (seed) => { let h = 2166136261; for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = (h + 0x6D2B79F5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const size = (u) => ORDER.reduce((n, k) => n + ((u && u[k]) || 0), 0), copy = (o) => JSON.parse(JSON.stringify(o));
  const beats = (a, b) => UNITS[a].beats.includes(b);

  /* ---- the board ---- */
  const boards = new Map();
  function board(map) {
    if (boards.has(map)) return boards.get(map);
    const near = {}, by = {}; for (const t of map.territories) { by[t.id] = t; near[t.id] = [...new Set((t.adj || []).concat(t.sea || []))]; }
    for (const a in near) for (const b of near[a]) if (!near[b].includes(a)) near[b].push(a);
    const far = {}; for (const a in near) { const d = { [a]: 0 }, q = [a]; for (let i = 0; i < q.length; i++) for (const n of near[q[i]]) if (d[n] == null) { d[n] = d[q[i]] + 1; q.push(n); } far[a] = d; }
    const b = { near, by, far, ids: Object.keys(by), oil: (id) => OIL.includes(id), city: (id) => by[id].terrain === 'city' }; boards.set(map, b); return b;
  }
  function newGame({ map, players, seed }) {
    const B = board(map), r = rng(seed), n = players.length, homes = HOMES[n].slice(); for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [homes[i], homes[j]] = [homes[j], homes[i]]; }
    const lands = {}; for (const id of B.ids) lands[id] = { owner: null, troops: B.city(id) ? { I: 1 } : B.oil(id) ? { I: 1 } : {} };
    const taken = new Set(homes);
    homes.forEach((h, p) => { lands[h] = { owner: p, troops: { I: 2, R: 1, T: 1 } }; });
    for (let k = 0; k < 2; k++) homes.forEach((h, p) => { const id = B.near[h].filter((x) => !taken.has(x) && !B.oil(x) && !B.city(x)).sort((x, y) => B.near[x].length - B.near[y].length)[0]; if (id) { taken.add(id); lands[id] = { owner: p, troops: { I: 1 } }; } });
    return { round: 1, over: false, winner: null, why: '', seed: String(seed), homes, lands, map: null,
      players: players.map((x, p) => ({ name: x.name, color: x.color, bot: !!x.bot, money: RULES.start.money + ((RULES.boost[n] || {})[homes[p]] || 0), oil: RULES.start.oil, have: ['I', 'R', 'T'], picks: 0, won: 0, revenge: false, alive: true, home: homes[p], kills: 0, lost: 0 })) };
  }
  const own = (s, p) => Object.keys(s.lands).filter((id) => s.lands[id].owner === p), caps = (s, p) => s.homes.filter((h) => s.lands[h].owner === p);
  // the crown: whoever holds the most land, from round 3. Taking land from the crown pays extra.
  function crown(s) { if (s.round < RULES.crownFrom) return null; const n = s.players.map((_, p) => own(s, p).length), top = Math.max(...n); return n.filter((x) => x === top).length === 1 && top > 0 ? n.indexOf(top) : null; }
  function income(s, p, map) { const B = board(map); let money = 0, oil = 0; for (const id of own(s, p)) { money += s.homes.includes(id) ? RULES.capital : B.city(id) ? RULES.city : RULES.land; if (B.oil(id)) oil++; } return { money, oil }; }
  // where bought troops may appear: capitals and cities; without any, everywhere
  function yards(s, p, map) { const B = board(map), all = own(s, p), l = all.filter((id) => s.homes.includes(id) || B.city(id)); return l.length ? l : all; }
  // where a group may go: { id: 'move' | 'attack' | 'jump' }
  function reach(s, p, from, units, map) {
    const B = board(map), out = {}, kinds = ORDER.filter((k) => units[k]);
    if (!kinds.length) return out;
    for (const a of B.near[from]) if (s.lands[a].owner === p) { out[a] = 'move'; for (const b of B.near[a]) if (b !== from && s.lands[b].owner === p) out[b] = 'move'; }
    if (kinds.every((k) => FIGHT.includes(k))) for (const a of B.near[from]) if (s.lands[a].owner !== p) out[a] = 'attack';
    if (kinds.length === 1 && kinds[0] === 'P') for (const b of B.ids) if (b !== from && !out[b] && B.far[from][b] <= UNITS.P.jump) out[b] = s.lands[b].owner === p ? 'move' : 'jump';
    return out;
  }
  function targets(s, p, from, unit, map) { const B = board(map), g = UNITS[unit].gun; return g ? B.ids.filter((b) => B.far[from][b] > 0 && B.far[from][b] <= g && s.lands[b].owner !== p && size(s.lands[b].troops)) : []; }

  function clean(s, p, plan, map) {
    const me = s.players[p], out = { pick: null, buys: [], orders: [] }; if (!me || !me.alive || s.over || !plan || typeof plan !== 'object') return out;
    const have = me.have.slice(); if (me.picks > 0 && LATER.includes(plan.pick) && !have.includes(plan.pick)) { out.pick = plan.pick; have.push(plan.pick); }
    let { money, oil } = me; const at = yards(s, p, map), troops = {}; for (const id of own(s, p)) troops[id] = { ...s.lands[id].troops };
    for (const b of (Array.isArray(plan.buys) ? plan.buys : []).slice(0, 60)) { const u = b && have.includes(b.unit) && UNITS[b.unit]; if (!u || !at.includes(b.at) || u.money > money || u.oil > oil) continue; money -= u.money; oil -= u.oil; troops[b.at][u.id] = (troops[b.at][u.id] || 0) + 1; out.buys.push({ at: b.at, unit: u.id }); }
    const B = board(map);
    for (const o of (Array.isArray(plan.orders) ? plan.orders : []).slice(0, 80)) {
      if (!o || !troops[o.from] || !B.by[o.to] || !o.units || typeof o.units !== 'object') continue;
      const units = {}; for (const k of ORDER) { const n = Math.min(troops[o.from][k] || 0, Math.max(0, Math.floor(+o.units[k] || 0))); if (n) units[k] = n; }
      if (!size(units)) continue;
      if (o.bomb) { for (const k of ['A', 'F']) if (units[k] && targets(s, p, o.from, k, map).includes(o.to)) { troops[o.from][k] -= units[k]; out.orders.push({ from: o.from, to: o.to, bomb: true, units: { [k]: units[k] } }); } continue; }
      const kind = reach(s, p, o.from, units, map)[o.to]; if (!kind) continue;
      for (const k in units) troops[o.from][k] -= units[k];
      const ord = { from: o.from, to: o.to, units }; if (kind === 'attack' && units.T && B.near[o.to].includes(o.then) && o.then !== o.from && s.lands[o.then].owner !== p) ord.then = o.then;
      out.orders.push(ord);
    }
    return out;
  }

  /* ---- a fight ----  Troops meet one against one until one side is gone. Each has 2 health; a hit takes 1, or 2 when it beats the other.
     So the right troop is worth two of the wrong one. The sides take turns to choose who meets whom, the defender first. */
  function fight(a, b) {
    a = a.map((x) => ({ ...x })); b = b.map((x) => ({ ...x })); const duels = []; let turn = 1;
    const worth = (x, y) => (beats(x.u, y.u) ? 2 : 0) - (beats(y.u, x.u) ? 2 : 0) + (y.hp <= 1 ? .5 : 0) - (x.hp <= 1 ? .3 : 0) - (FIGHT.includes(x.u) ? 0 : 1);
    while (a.length && b.length) {
      const [mine, his] = turn ? [b, a] : [a, b]; let best = null; for (const x of mine) for (const y of his) { const w = worth(x, y); if (!best || w > best.w) best = { w, x, y }; }
      const [x, y] = turn ? [best.y, best.x] : [best.x, best.y]; const d = { a: x.u, b: y.u };
      while (x.hp > 0 && y.hp > 0) { const hx = beats(y.u, x.u) ? 2 : 1, hy = beats(x.u, y.u) ? 2 : 1; x.hp -= hx; y.hp -= hy; }
      d.aDead = x.hp <= 0; d.bDead = y.hp <= 0; duels.push(d); if (d.aDead) a.splice(a.indexOf(x), 1); if (d.bDead) b.splice(b.indexOf(y), 1); turn ^= 1;
    }
    return { a, b, duels };
  }
  const list = (units) => ORDER.flatMap((k) => Array.from({ length: units[k] || 0 }, () => ({ u: k, hp: 2 }))), count = (l) => { const o = {}; for (const x of l) o[x.u] = (o[x.u] || 0) + 1; return o; };
  // what would happen if nobody else comes: used by the screen and the bots
  function forecast(att, def) { const f = fight(list(att), list(def)); return { win: f.a.length > 0, left: count(f.a), stay: count(f.b), tie: !f.a.length && !f.b.length }; }

  function resolve(s0, plans, map) {
    const s = copy(s0), B = board(map), stages = [], P = s.players, L = {}, king = crown(s0);
    plans = P.map((_, p) => clean(s0, p, plans[p], map));
    const snap = () => { const o = {}; for (const id of B.ids) o[id] = { owner: s.lands[id].owner, troops: count(L[id].filter((x) => x.p === s.lands[id].owner || s.lands[id].owner == null)) }; return o; };
    for (const id of B.ids) L[id] = list(s.lands[id].troops).map((x) => ({ ...x, p: s.lands[id].owner, o: null }));
    plans.forEach((pl, p) => { if (pl.pick) { P[p].have.push(pl.pick); P[p].picks--; } for (const b of pl.buys) { const u = UNITS[b.unit]; P[p].money -= u.money; P[p].oil -= u.oil; L[b.at].push({ u: u.id, hp: 2, p, o: null }); } });
    const orders = plans.flatMap((pl, p) => pl.orders.map((o) => ({ ...o, p })));
    orders.forEach((o, i) => { o.i = i; for (const k in o.units) { let n = o.units[k]; for (const x of L[o.from]) if (n && x.p === o.p && x.u === k && !x.o) { x.o = o; n--; } } });
    stages.push({ kind: 'orders', orders: orders.map((o) => ({ p: o.p, from: o.from, to: o.to, then: o.then || null, bomb: !!o.bomb, units: o.units })), lands: snap(), events: [] });
    const own0 = (id) => s.lands[id].owner, die = (p, q, n) => { if (p != null) P[p].lost += n; if (q != null) P[q].kills += n; };

    // 1. bombs, all together: Rockets on the ground take Aircraft down first
    const ev1 = [], aim = orders.filter((o) => o.bomb), dead = new Set(), shields = {};
    for (const o of aim) for (const x of L[o.from].filter((y) => y.o === o)) {
      const foe = own0(o.to), there = L[o.to].filter((y) => !dead.has(y)); shields[o.to] = shields[o.to] == null ? there.filter((y) => y.u === 'R').length : shields[o.to];
      if (x.u === 'F' && shields[o.to] > 0) { shields[o.to]--; dead.add(x); die(o.p, foe, 1); ev1.push({ t: 'bomb', p: o.p, foe, from: o.from, to: o.to, unit: x.u, shot: true }); continue; }
      const hit = there.sort((y, z) => (y.o ? 1 : 0) - (z.o ? 1 : 0) || 'TAFPRI'.indexOf(y.u) - 'TAFPRI'.indexOf(z.u))[0]; if (hit) { dead.add(hit); die(foe, o.p, 1); } ev1.push({ t: 'bomb', p: o.p, foe, from: o.from, to: o.to, unit: x.u, kill: hit ? hit.u : null });
    }
    if (ev1.length) { for (const id of B.ids) L[id] = L[id].filter((x) => !dead.has(x)); for (const o of aim) for (const x of L[o.from]) if (x.o === o) x.o = null; stages.push({ kind: 'bombs', events: ev1, lands: snap() }); }

    // 2 and 3. marches, then the Tanks that roll on
    function march(groups, kind) {
      const ev = []; groups = groups.filter((g) => g.men.length); if (!groups.length) return [];
      for (const g of groups) ev.push({ t: 'go', p: g.p, from: g.from, to: g.to, units: count(g.men) });
      // two armies that go at each other meet half way
      for (const g of groups) for (const h of groups) if (g !== h && g.p < h.p && g.from === h.to && g.to === h.from && g.men.length && h.men.length && !g.jump && !h.jump) {
        const f = fight(g.men, h.men), was = [count(g.men), count(h.men)]; die(g.p, h.p, g.men.length - f.a.length); die(h.p, g.p, h.men.length - f.b.length);
        ev.push({ t: 'fight', meet: true, at: g.to, from: g.from, a: g.p, b: h.p, au: was[0], bu: was[1], duels: f.duels, win: f.a.length ? 'a' : f.b.length ? 'b' : null, left: count(f.a.length ? f.a : f.b) }); g.men = f.a; h.men = f.b;
      }
      const to = {}; for (const g of groups) if (g.men.length) (to[g.to] = to[g.to] || []).push(g);
      for (const id in to) { // friends arrive first and help to defend
        const o = own0(id); for (const g of to[id]) if (g.p === o) L[id].push(...g.men.map((x) => ({ ...x, o: null })));
        const sides = {}; for (const g of to[id]) if (g.p !== o) (sides[g.p] = sides[g.p] || []).push(...g.men);
        const att = Object.keys(sides).map((p) => ({ p: +p, men: sides[p] })).sort((x, y) => x.men.length - y.men.length || x.p - y.p); if (!att.length) continue;
        let one = att.shift(); while (att.length) { // rivals who want the same land fight each other first
          const two = att.shift(); if (!one.men.length) { one = two; continue; } const f = fight(one.men, two.men); die(one.p, two.p, one.men.length - f.a.length); die(two.p, one.p, two.men.length - f.b.length);
          ev.push({ t: 'fight', rivals: true, at: id, a: one.p, b: two.p, au: count(one.men), bu: count(two.men), duels: f.duels, win: f.a.length ? 'a' : f.b.length ? 'b' : null, left: count(f.a.length ? f.a : f.b) }); one = f.a.length ? { p: one.p, men: f.a } : { p: two.p, men: f.b };
        }
        if (!one.men.length) continue; const def = L[id];
        if (def.length) { const f = fight(one.men, def), n = [count(one.men), count(def)]; die(one.p, o, one.men.length - f.a.length); die(o, one.p, def.length - f.b.length); L[id] = f.b; ev.push({ t: 'fight', at: id, a: one.p, b: o, au: n[0], bu: n[1], duels: f.duels, win: f.a.length ? 'a' : 'b', left: count(f.a.length ? f.a : f.b), held: !f.a.length }); one.men = f.a; }
        if (one.men.length) { L[id] = one.men.map((x) => ({ ...x, p: one.p })); s.lands[id].owner = one.p; const cap = s.homes.includes(id), first = B.city(id) && P[one.p].won < LATER.length && !(P[one.p].cities = P[one.p].cities || [P[one.p].home]).includes(id); if (first) { P[one.p].cities.push(id); P[one.p].won++; P[one.p].picks++; } const pay = o != null && o === king ? RULES.bounty : 0; P[one.p].money += pay; ev.push({ t: 'take', at: id, p: one.p, was: o, capital: cap, pick: first, pay }); }
      }
      stages.push({ kind, events: ev, lands: snap() }); return groups;
    }
    const first = orders.filter((o) => !o.bomb).map((o) => { const men = L[o.from].filter((x) => x.o === o); L[o.from] = L[o.from].filter((x) => x.o !== o); return { p: o.p, from: o.from, to: o.to, then: o.then, men, jump: !B.near[o.from].includes(o.to), o }; });
    march(first, 'march');
    const roll = first.filter((g) => g.then && s.lands[g.to].owner === g.p && s.lands[g.then].owner !== g.p).map((g) => { const men = L[g.to].filter((x) => x.o === g.o && x.u === 'T'); L[g.to] = L[g.to].filter((x) => !men.includes(x)); return { p: g.p, from: g.to, to: g.then, men }; });
    march(roll, 'roll');

    // 4. what it means
    const end = [], cut = () => { for (const id of B.ids) s.lands[id] = { owner: s.lands[id].owner, troops: count(L[id]) }; }; cut();
    P.forEach((me, p) => { if (!me.alive) return; const lands = own(s, p), lostHome = own0(me.home) !== p;
      if (lostHome && !me.revenge && lands.length) { me.revenge = true; const at = lands.slice().sort((x, y) => B.far[me.home][x] - B.far[me.home][y])[0]; for (const k in RULES.revenge) s.lands[at].troops[k] = (s.lands[at].troops[k] || 0) + RULES.revenge[k]; end.push({ t: 'revenge', p, at }); }
      if (!lands.length) { me.alive = false; end.push({ t: 'out', p }); } });
    P.forEach((me, p) => { if (!me.alive) return; const i = income(s, p, map); me.money += i.money; me.oil += i.oil; });
    const holder = s.homes.map((h) => s.lands[h].owner), left = P.map((x, p) => p).filter((p) => P[p].alive);
    const score = (p) => caps(s, p).length * 1e4 + own(s, p).length * 100 + own(s, p).reduce((n, id) => n + size(s.lands[id].troops), 0);
    if (holder.every((o) => o != null && o === holder[0])) Object.assign(s, { over: true, winner: holder[0], why: 'capitals' });
    else if (left.length <= 1) Object.assign(s, { over: true, winner: left.length ? left[0] : null, why: 'last' });
    else if (s.round >= RULES.rounds) Object.assign(s, { over: true, winner: left.slice().sort((x, y) => score(y) - score(x))[0], why: 'time' });
    else s.round++;
    if (end.length) { const lands = {}; for (const id of B.ids) lands[id] = copy(s.lands[id]); stages.push({ kind: 'after', events: end, lands }); }
    return { state: s, stages };
  }

  /* how long a phone needs to show it, in ms. p = the player who watches: own fights are shown one by one, the rest together */
  const TIME = { orders: 1700, bomb: 900, go: 800, others: 1000, duel: 330, card: 1300, take: 500, capital: 1700, after: 1700, end: 300 };
  const mine = (e, p) => e.t === 'fight' && (e.a === p || e.b === p);
  function time(stages, p) {
    let ms = TIME.end; for (const g of stages) { if (g.kind === 'orders') ms += g.orders.length ? TIME.orders : 300; else if (g.kind === 'bombs') ms += TIME.bomb + 250; else if (g.kind === 'after') ms += TIME.after;
      else { ms += TIME.go + TIME.take; if (g.events.some((e) => e.t === 'fight' && !mine(e, p))) ms += TIME.others; for (const e of g.events) { if (mine(e, p)) ms += TIME.card + Math.min(8, e.duels.length) * TIME.duel; if (e.t === 'take' && e.capital) ms += TIME.capital; } } }
    return ms;
  }

  /* ---- computer players ---- */
  function bot(s, p, level, r, map) {
    const B = board(map), me = s.players[p], easy = level === 'easy', plan = { pick: null, buys: [], orders: [] }; if (!me.alive || s.over) return plan;
    const have = me.have.slice(); if (me.picks) { const l = LATER.filter((k) => !have.includes(k)); if (l.length) { plan.pick = l[Math.floor(r() * l.length)]; have.push(plan.pick); } }
    const king = crown(s), at = {}; for (const id of B.ids) at[id] = { ...s.lands[id].troops }; const mineIs = (id) => s.lands[id].owner === p, foe = (id) => s.lands[id].owner != null && !mineIs(id);
    const threat = (id) => { const o = {}; for (const n of B.near[id]) if (foe(n)) for (const k of FIGHT) o[k] = Math.max(o[k] || 0, at[n][k] || 0); return o; };
    const value = (id) => (s.homes.includes(id) ? 11 + (id === me.home ? 4 : 0) : B.city(id) ? 4 : B.oil(id) ? 3.2 : 1.2) + (foe(id) ? .8 : 0) + (s.lands[id].owner != null && s.lands[id].owner === king ? 1.6 : 0) - Math.min(...s.homes.filter((h) => !mineIs(h)).concat(me.home).map((h) => B.far[h][id])) * .18;
    // buy: against what stands next door, at the yard closest to the trouble
    const spots = yards(s, p, map); let { money, oil } = me; const near2 = {}; for (const id of B.ids) if (foe(id) && own(s, p).some((m) => B.far[m][id] <= 2)) for (const k of ORDER) near2[k] = (near2[k] || 0) + (at[id][k] || 0);
    if (spots.length) for (let i = 0; i < 40; i++) {
      const can = have.filter((k) => UNITS[k].money <= money && UNITS[k].oil <= oil); if (!can.length) break;
      const w = can.map((k) => { const u = UNITS[k]; let x = 1 + [...u.beats].reduce((n, b) => n + (near2[b] || 0), 0) * .35 - ORDER.reduce((n, b) => n + (beats(b, k) ? near2[b] || 0 : 0), 0) * .15; if (k === 'I') x += .5; if (k === 'T') x += .9; if (u.gun) x = own(s, p).reduce((n, id) => n + (at[id][k] || 0), 0) < 3 ? 2 : .15; if (k === 'P') x += 1; return { k, x: Math.max(.05, x) * (.4 + r() * (easy ? 2.4 : 1.2)) }; }).sort((x, y) => y.x - x.x)[0].k;
      const to = spots.map((id) => { const need = size(threat(id)) - size(at[id]) * .8; return { id, x: (id === me.home ? 1.5 : 0) + (need > 0 ? need * (s.homes.includes(id) ? 2 : 1) : 0) + (B.near[id].some((n) => !mineIs(n)) ? 2 : 0) + r() * 1.5 }; }).sort((x, y) => y.x - x.x)[0].id;
      money -= UNITS[w].money; oil -= UNITS[w].oil; at[to][w] = (at[to][w] || 0) + 1; plan.buys.push({ at: to, unit: w });
    }
    const free = {}; for (const id of own(s, p)) { free[id] = { ...at[id] }; if (s.homes.includes(id) || B.city(id)) { let keep = Math.ceil(size(threat(id)) * (s.homes.includes(id) ? .75 : .3) * (easy ? .5 + r() * .7 : .7 + r() * .5)); for (const k of ['I', 'R', 'P', 'T']) { const n = Math.min(keep, free[id][k] || 0); free[id][k] -= n; keep -= n; } } }
    // guns first
    for (const id of own(s, p)) for (const k of ['A', 'F']) for (let n = free[id][k] || 0; n > 0; n--) { const t = targets(s, p, id, k, map).filter((x) => foe(x) && !(k === 'F' && at[x].R)).map((x) => ({ x, w: value(x) + size(at[x]) * .6 + r() * 2 })).sort((x, y) => y.w - x.w)[0]; if (t) plan.orders.push({ from: id, to: t.x, bomb: true, units: { [k]: 1 } }); }
    // attacks, best target first: the smallest group that wins with some spare
    const goals = B.ids.filter((id) => !mineIs(id)).map((id) => ({ id, w: value(id) + r() * (easy ? 4 : 1.6) - size(at[id]) * .25 })).sort((x, y) => y.w - x.w), hitBy = {};
    for (const g of goals) {
      const from = B.near[g.id].filter((n) => mineIs(n) && FIGHT.some((k) => free[n][k])); if (!from.length) continue; const def = { ...at[g.id] };
      if (foe(g.id)) { const extra = Math.round((s.homes.includes(g.id) ? 1.6 : .8) * r() * (easy ? 1 : 1.3) + (B.near[g.id].some((n) => foe(n) && size(at[n]) > 2) ? .5 : 0)); if (extra) def.I = (def.I || 0) + extra; }
      const send = {}, total = {}; let ok = size(def) === 0 ? false : null;
      const pool = from.flatMap((n) => FIGHT.flatMap((k) => Array.from({ length: free[n][k] || 0 }, () => ({ n, k })))).sort((x, y) => { const q = (z) => ORDER.reduce((v, d) => v + (beats(z.k, d) ? def[d] || 0 : 0) - (beats(d, z.k) ? def[d] || 0 : 0), 0) + (z.k === 'I' && !size(def) ? 2 : 0); return q(y) - q(x) || r() - .5; });
      for (const x of pool) { (send[x.n] = send[x.n] || {})[x.k] = (send[x.n][x.k] || 0) + 1; total[x.k] = (total[x.k] || 0) + 1; const f = forecast(total, def); if (size(def) === 0 || (f.win && (size(f.left) >= (foe(g.id) ? 2 : 1)))) { ok = true; break; } }
      if (ok !== true) continue;
      for (const n in send) { for (const k in send[n]) free[n][k] -= send[n][k]; const o = { from: n, to: g.id, units: send[n] }; if (send[n].T) { const next = B.near[g.id].filter((x) => x !== n && !mineIs(x) && !hitBy[x] && (size(at[x]) === 0 || (send[n].T > 1 && forecast({ T: send[n].T - 1 }, at[x]).win))).sort((x, y) => value(y) - value(x))[0]; if (next) { o.then = next; hitBy[next] = 1; } } plan.orders.push(o); }
      hitBy[g.id] = 1;
    }
    // everyone else walks towards the next goal, or home when it is in danger
    for (const id of own(s, p)) { const u = {}; for (const k of FIGHT) if (free[id][k]) u[k] = free[id][k]; if (!size(u)) continue; const edge = B.near[id].some((n) => foe(n)); if (edge && r() < .75) continue;
      const to = Object.entries(reach(s, p, id, u, map)).filter(([, k]) => k === 'move').map(([x]) => ({ x, w: Math.max(...B.ids.filter((g) => !mineIs(g)).map((g) => value(g) * (foe(g) ? 1.5 : 1) / (1 + B.far[x][g]))) + (x === me.home && size(threat(x)) > size(at[x]) ? 6 : 0) })).sort((x, y) => y.w - x.w)[0];
      const here = Math.max(...B.ids.filter((g) => !mineIs(g)).map((g) => value(g) * (foe(g) ? 1.5 : 1) / (1 + B.far[id][g]))); if (to && to.w > here + .2) plan.orders.push({ from: id, to: to.x, units: u }); }
    return plan;
  }
  return { UNITS, ORDER, FIGHT, LATER, RULES, HOMES, OIL, TIME, rng, size, board, newGame, own, caps, crown, income, yards, reach, targets, clean, fight, forecast, resolve, time, mine, bot, count, list };
});

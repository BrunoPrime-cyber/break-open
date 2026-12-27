// Computer players for the three-step turn: build and move, attack, fortify.
// Bots.next(state, {level, style, seed}) -> one legal action. Reads everything from the data; no troop ids in here.
// Fair play: it only looks at Engine.view(state), where the coming dice are different from the real ones.
(function (root, factory) {
  const get = () => (root && root.Engine) || require('./engine.js');
  const api = factory(get);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Bots = api;
})(typeof window !== 'undefined' ? window : null, function (getEngine) {
  'use strict';
  const LEVELS = {
    easy:   { thr: .74, noise: .16, wild: .45, stop: .3, guard: 0, keep: .5, n: 24 },     // misjudges fights, buys on a whim, stops early, forgets its capital
    normal: { thr: .6, noise: 0, wild: 0, stop: 0, guard: 1, keep: 1, n: 40 },
  };
  const STYLES = {
    raider: { foe: 1.35, free: .9, cap: 1, cont: .7, thr: -.05 }, builder: { foe: .8, free: 1.25, cap: .95, cont: 1.7, thr: .04 },
    capital: { foe: 1, free: .95, cap: 1.7, cont: .7, thr: -.02 }, opportunist: { foe: 1.15, free: 1.05, cap: 1.1, cont: 1, thr: .06 },
  };
  const total = (o) => { let n = 0; for (const k in o) n += o[k]; return n; };
  function hash(...a) { let h = 2166136261; const s = a.join('/'); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); h = Math.imul(h ^ (h >>> 16), 2246822507); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; }

  function next(real, o) {
    const E = getEngine(), me = real.player, S = E.view(real, me), L = LEVELS[(o || {}).level] || LEVELS.normal, Y = STYLES[(o || {}).style] || STYLES.raider, seed = (o || {}).seed || 0;
    const legal = E.legal(S), { map, troops, rules } = S.data, unit = Object.fromEntries(troops.units.map((u) => [u.id, u]));
    const side = E.side(S, me), leaves = (p) => E.side(S, p).rules.mustLeave;     // each army has its own numbers
    const T = map.territories, by = Object.fromEntries(T.map((t) => [t.id, t])), near = (id) => by[id].adj.concat(by[id].sea || []), at = (id) => S.territories[id];
    const mine = (id) => at(id).owner === me, cost = (t) => total(unit[t.unit || t].cost), worth = (t) => cost(t) * (.4 + .6 * t.hp / unit[t.unit].hp), army = (l) => l.reduce((n, t) => n + worth(t), 0);
    const fights = (t) => !unit[t.unit].range && unit[t.unit].capture !== false, own = T.filter((t) => mine(t.id)).map((t) => t.id), rnd = (...a) => hash(seed, S.turn, me, ...a);
    const memo = new Map(), key = (l) => l.map((t) => t.unit + t.hp + (t.xp > 2 ? '*' : '')).sort().join();
    const odds = (a, d, ter) => { if (!a.length) return 0; if (!d.length) return 1; const k = ter + key(a) + '|' + key(d); if (!memo.has(k)) memo.set(k, E.odds(a, d, ter, troops, L.n)); return memo.get(k); };
    // several armies, one after another, against the same defenders: damage stays between the attacks
    const wave = (crews, d, ter, tag) => { const roll = E.rng('wave' + tag), N = 14; let wins = 0, lost = 0; for (let i = 0; i < N; i++) { let left = d; for (const c of crews) { const f = E.fight(c, left, ter, troops, roll); lost += c.reduce((x, t, k) => x + (f.attackers[k].hp > 0 ? 0 : cost(t)), 0); if (f.winner === 'atk') { wins++; break; } left = f.defenders.filter((t) => t.hp > 0); if (!left.length) break; } } return { p: wins / N, lost: lost / N }; };
    const bars = (ter) => (troops.terrain[ter] || {}).bars || [];
    const crewOf = (list, ter, leave) => list.filter((t) => fights(t) && !bars(ter).includes(t.unit)).sort((a, b) => worth(b) - worth(a)).slice(0, Math.max(0, list.length - (leave == null ? side.rules.mustLeave : leave)));

    // Truces. still: no attack on this player is possible this turn or next, so his land is not worth preparing for.
    // safe: he cannot attack me before my next turn. In the last round of a truce that is so only for the one who accepted it.
    const bound = (p, q) => (S.truces && S.truces.pacts.find((x) => (x.a === p && x.b === q) || (x.b === p && x.a === q))) || null, pact = (q) => (q == null ? null : bound(me, q));
    const asked = (q) => !!S.truces && S.truces.offers.some((x) => x.from === me && x.to === q);      // offered this turn: then he is not attacked this turn either
    if (S.truces) legal.moves = legal.moves.filter((m) => m.kind === 'move' || !asked(at(m.to).owner));
    const still = (q) => { const x = pact(q); return x ? x.left > 1 : asked(q); }, safe = (q) => { const x = pact(q); return !!x && (x.left > 1 || x.b === me); };

    // the stronger I am than an opponent, the more losses I accept to finish him
    const force = S.players.map((_, p) => T.filter((t) => at(t.id).owner === p).reduce((n, t) => n + army(at(t.id).troops), 0));
    const push = (foe) => (foe == null || !L.guard ? 0 : Math.max(0, Math.min(1, (force[me] / Math.max(4, force[foe]) - 1.2) / 1.6)));
    // what a land is worth to me
    const caps = T.filter((t) => t.capital), myCaps = caps.filter((t) => mine(t.id)).length, goal = rules.capitalsToWin || caps.length, lands = S.players.map((_, p) => T.filter((t) => at(t.id).owner === p).length);
    const value = (id) => {
      const t = by[id], c = map.continents.find((q) => q.id === t.continent), group = T.filter((q) => q.continent === t.continent), got = group.filter((q) => mine(q.id) && q.id !== id).length, foe = at(id).owner;
      let v = 2 + total(t.income);
      if (t.capital) v += 16 * Y.cap + (!mine(id) && myCaps >= goal - 1 ? 200 : 0);
      v += got === group.length - 1 ? total(c.bonus) * 2.2 * Y.cont : 1.6 * Y.cont * got / group.length;
      if (foe != null && foe !== me) { if (group.every((q) => at(q.id).owner === foe)) v += total(c.bonus); if (lands[foe] === 1) v += 5; if (caps.filter((q) => at(q.id).owner === foe).length >= goal - 1) v += 6; }
      return still(foe) ? .1 : v * (foe == null ? Y.free : foe === me ? 1 : Y.foe);
    };
    // the best attack a neighbour could make on this land next turn, given who stands there
    const threat = (id, guard) => { let w = 0; for (const n of near(id)) { const q = at(n); if (q.owner == null || q.owner === me || safe(q.owner)) continue; w = Math.max(w, odds(crewOf(q.troops, by[id].terrain, leaves(q.owner)), guard, by[id].terrain)); } return w; };
    const front = (id) => near(id).some((n) => !mine(n) && !still(at(n).owner)), hot = (id) => near(id).some((n) => !mine(n) && at(n).owner != null && !safe(at(n).owner));
    const dist = {}; { const q = own.filter(front); q.forEach((i) => { dist[i] = 0; }); for (let k = 0; k < q.length; k++) for (const n of near(q[k])) if (mine(n) && dist[n] == null) { dist[n] = dist[q[k]] + 1; q.push(n); } }

    const big = () => (legal.powers && legal.powers.length && (o || {}).powers !== false ? power() : null);
    // send troops that are not needed where they stand towards the places that need them
    function march() {
      let best = null;
      for (const m of legal.moves) {
        if (m.kind !== 'move' || !m.units.length || m.max < 1) continue;
        const A = at(m.from).troops, B = at(m.to).troops, idle = !front(m.from);
        let go = A.filter((t) => m.units.includes(t.id)).sort((a, b) => worth(b) - worth(a)).slice(0, m.max);
        if (by[m.from].capital && L.guard) { const keepers = A.filter(fights).sort((a, b) => cost(a) - cost(b)).slice(0, 2); go = go.filter((t) => !keepers.includes(t)); }
        if (hot(m.to)) { const guns = B.filter((t) => unit[t.unit].range).length; let k = 0; go = go.filter((t) => !unit[t.unit].range || guns + ++k <= 2); }
        if (!go.length) continue;
        const stay = A.filter((t) => !go.includes(t)), risk = hot(m.from) ? threat(m.from, stay) - threat(m.from, A) : 0;
        if (!idle && risk > .12) continue;
        let gain = idle ? ((dist[m.from] || 0) - (dist[m.to] || 0)) * 1.5 : 0;
        if (hot(m.to)) gain += (threat(m.to, B) - threat(m.to, B.concat(go))) * value(m.to);
        if (S.phase === 'buy' && front(m.to)) for (const n of near(m.to)) if (!mine(n)) { const d = at(n).troops, ter = by[n].terrain; gain = Math.max(gain, (odds(crewOf(B.concat(go), ter), d, ter) - Math.max(odds(crewOf(B, ter), d, ter), near(m.from).includes(n) ? odds(crewOf(A, ter), d, ter) : 0)) * value(n) * .8); }
        gain -= risk * value(m.from);
        if (gain > .7 && (!best || gain > best.gain)) best = { gain, a: { type: 'move', from: m.from, to: m.to, units: go.map((t) => t.id) } };
      }
      return best && best.a;
    }

    /* Truces, in this order: answer an offer, break one for a great prize, now and then offer one. truces: false = leave them all alone.
       An offer is taken from someone stronger, or when somebody else is at the door; never close to the end, nor when either of the two would have nobody left to fight. */
    function diplomacy() {
      const legalT = legal.truces, alive = (q) => S.players[q].alive, others = S.players.map((_, q) => q).filter((q) => q !== me && alive(q)), meets = (q) => own.some((id) => near(id).some((n) => at(n).owner === q));
      const capsOf = (q) => caps.filter((t) => at(t.id).owner === q).length, close = (q) => capsOf(q) >= goal - 1;
      const pts = rules.turnLimit > 0 && rules.turnLimit - S.turn < 4 ? E.points(S) : null, ahead = (q) => !!pts && pts[q] === Math.max(...pts), liar = (q) => S.truces && S.truces.broke[q] != null && S.turn - S.truces.broke[q] < 8;
      const want = (q) => {
        const rest = others.filter((r) => r !== q && !pact(r)); if (close(me) || close(q) || ahead(q) || liar(q) || !rest.length || !others.some((r) => r !== q && !bound(q, r))) return 0;
        return force[q] > force[me] * 1.1 ? .9 : rest.some(meets) ? (force[q] > force[me] * .7 ? .75 : .4) : .1;
      };
      for (const q of legalT.answer) return { type: rnd('answer', q) < want(q) ? 'truceAccept' : 'truceRefuse', who: q };
      if (L.guard) for (const q of legalT.end) {      // ask what the best attack would be without the truce, and break it only for a capital that is all but certain, or to stop a winner
        const doom = close(q); if (!doom && !caps.some((t) => at(t.id).owner === q && near(t.id).some(mine))) continue;
        let s = E.apply(E.apply(S, { type: 'truceBreak', who: q }).state, { type: 'next' }).state;
        for (let k = 0; k < 4; k++) { const a = next(s, Object.assign({}, o, { truces: false })); if (a.type === 'strike' && at(a.to).owner === q) { s = E.apply(s, a).state; continue; }
          if (a.type === 'attack' && at(a.to).owner === q && (doom || (by[a.to].capital && E.forecast(s, a, 200) >= .85))) return { type: 'truceBreak', who: q }; break; }
      }
      if (S.turn > 1 && S.turn % 4 === Math.floor(hash(seed, me, 'slot') * 4) && !(S.truces && S.truces.offers.some((x) => x.from === me)) && rnd('offer') < .6) {
        const q = legalT.offer.filter((r) => meets(r) && want(r) >= .75).sort((a, b) => force[b] - force[a])[0]; if (q != null) return { type: 'truceOffer', who: q };
      }
      return null;
    }

    /* The one power of the match, looked at whenever a step has nothing better left. It is tried out on a copy, with other dice than the real ones, and judged
       only by what changes there: whom it kills or hurts, whom it adds or heals, what it pays, which attacks it opens, and how much safer it makes my lands. So any power in the
       data works. What it has to bring falls from round to round, so nobody sits on it for ever. powers: false = leave it alone. */
    function power() {
      const war = S.phase === 'war', late = S.phase === 'fortify', go = (l) => (war ? l.filter((t) => !t.acted) : l), best4 = (l, f) => l.map((id) => ({ id, s: f(id) })).sort((a, b) => b.s - a.s).slice(0, 4).map((x) => x.id);
      const urge = (id) => { const l = at(id).troops; return mine(id) ? (hot(id) ? threat(id, l) * value(id) : 0) + (front(id) ? 1 : 0) + (by[id].capital ? 1 : 0) : army(l) * (near(id).some(mine) ? 1.5 : .6) + (near(id).some(mine) ? value(id) * .5 : 0); };
      const chance = (to, from, was, now) => { const ter = by[to].terrain; return odds(crewOf(go(now(from)), ter), now(to), ter) - odds(crewOf(go(was(from)), ter), was(to), ter); };
      let best = null;
      for (const w of legal.powers) for (const id of w.at ? best4(w.at, urge) : [null]) {
        const a = Object.assign({ type: 'power', id: w.id }, id ? { at: id } : {}); let gain = 0;
        for (let k = 0; k < 3; k++) {
          const s = E.apply(E.reseed(S, `power${k}/${seed}/${S.turn}`), a).state, was = (q) => at(q).troops, now = (q) => s.territories[q].troops, open = new Map(); gain += (S.phase === 'buy' ? 1.5 : 1) * (total(s.players[me].res) - total(S.players[me].res));  // while buying is open it becomes troops at once, where they are needed most
          for (const q of T.map((t) => t.id).filter((x) => s.territories[x] !== at(x))) {
            const diff = army(now(q)) - army(was(q));
            if (mine(q)) { gain += .8 * diff; if (hot(q)) gain += .5 * Math.max(0, threat(q, was(q)) - threat(q, now(q))) * value(q); }
            else { gain -= .9 * diff * Math.min(1.3, value(q) > .2 ? 1 : .2); for (const n of near(q)) if (mine(n)) gain += .5 * Math.max(0, odds(crewOf(was(q), by[n].terrain), at(n).troops, by[n].terrain) - odds(crewOf(now(q), by[n].terrain), at(n).troops, by[n].terrain)) * value(n); }
            for (const n of near(q)) if (mine(q) !== mine(n)) { const to = mine(q) ? n : q, from = mine(q) ? q : n; open.set(to, Math.max(open.get(to) || 0, chance(to, from, was, now))); }
          }
          gain += [...open].map(([to, p]) => p * value(to)).sort((x, y) => y - x).slice(0, 2).reduce((x, y) => x + y, 0) * (late ? .4 : 1);
        }
        gain = gain / 3 * (L.noise ? .6 + .8 * rnd('power', w.id, id) : 1);
        if (!best || gain > best.gain) best = { gain, a };
      }
      const left = rules.turnLimit > 0 ? rules.turnLimit - S.turn : 9, bar = left < 2 ? 1 : Math.max(9, 25 - 1.3 * (S.turn - rules.powerFrom));
      return best && best.gain > bar ? best.a : null;
    }

    if (S.phase === 'buy') {
      const word = legal.truces && (o || {}).truces !== false && diplomacy(); if (word) return word;
      const spots = own.filter((id) => at(id).troops.length < troops.stack).map((id) => ({ id, s: front(id) ? Math.max(...near(id).filter((n) => !mine(n)).map((n) => value(n) * (at(n).owner == null ? .7 : 1))) + (hot(id) ? 5 : 0) + (by[id].capital ? 6 : 0) : by[id].capital ? 1 : -1 })).sort((a, b) => b.s - a.s).slice(0, 5);
      const nowDry = S.players[me].res, all = own.flatMap((id) => at(id).troops), have = {}; all.forEach((t) => { have[t.unit] = (have[t.unit] || 0) + 1; });
      let best = null;
      for (const b of legal.buy) for (const { id } of spots) {
        if (!b.territories.includes(id)) continue;
        const u = unit[b.unit], A = at(id).troops, n = { id: -1, unit: u.id, hp: u.hp, xp: side.rules.startXp || 0 }, c = total(side.price[u.id] || u.cost); let gain = 0;
        if (u.range) { // guns behind the front: worth it while there is something big to soften, but only a few of them
          const guns = all.filter((t) => unit[t.unit].range).length, reach = new Set(near(id)); if (u.range > 1) [...reach].forEach((q) => near(q).forEach((r) => reach.add(r)));
          const big = Math.max(0, ...[...reach].filter((q) => !mine(q) && !still(at(q).owner)).map((q) => at(q).troops.reduce((s, t) => s + (u.hit[t.unit] <= 3 ? 1.3 : .75), 0))); gain = Math.min(5, big) * 1.7 * (u.strikeDice || 1) / 2 * (guns * 4.5 < all.length && A.filter((t) => unit[t.unit].range).length < 2 ? 1 : .08) + (A.some(fights) ? 0 : -3);
        } else {
          for (const q of near(id)) if (!mine(q)) { const d = at(q).troops, ter = by[q].terrain; gain = Math.max(gain, (odds(crewOf(A.concat(n), ter), d, ter) - odds(crewOf(A, ter), d, ter)) * value(q)); }
          if (hot(id) && (L.guard || !by[id].capital)) gain += (threat(id, A) - threat(id, A.concat(n))) * value(id);
          const foes = T.filter((t) => at(t.id).owner != null && !mine(t.id)).flatMap((t) => at(t.id).troops); gain += 1 + 1.6 * (foes.length ? foes.reduce((s, t) => s + (4 - (u.hit[t.unit] || 4)) + ((unit[t.unit].hit[u.id] || 4) - 4), 0) / foes.length : 0) - .8 * (have[u.id] || 0) / Math.max(4, all.length) * 4;
          if (!gain) gain = .1; if (u.special && u.special.key === 'airdrop') gain += .8;
        }
        gain = gain / Math.pow(c, .7) * (L.wild ? 1 - L.wild + 2 * L.wild * rnd('buy', u.id, all.length) : 1);
        if (!best || gain > best.gain) best = { gain, a: { type: 'buy', unit: u.id, at: id } };
      }
      if (best && best.gain > 0) return best.a;
      if (legal.trade && L.guard) { const r = nowDry, ks = Object.keys(r).sort((a, b) => r[b] - r[a]), rich = ks[0], poor = ks[ks.length - 1]; if (r[rich] >= rules.bank.give + 2 && r[poor] < 2 && spots.length) return { type: 'trade', give: rich, get: poor }; }
      return (legal.moves.length && rnd('march', all.length) < L.keep + .5 && march()) || big() || { type: 'next' };
    }

    if (S.phase === 'war') {
      if (L.stop && rnd('stop', own.length, own.reduce((n, id) => n + at(id).troops.length, 0)) < L.stop * .5) return { type: 'next' };
      let best = null;
      for (const m of legal.moves) if (m.kind === 'attack') {
        const A = at(m.from).troops, D = at(m.to).troops, ter = by[m.to].terrain, win = by[m.to].capital && myCaps >= goal - 1; let go = A.filter((t) => m.units.includes(t.id)).sort((a, b) => worth(b) - worth(a)).slice(0, m.max);
        const tries = [go]; if (D.length && go.length > 2) tries.push(go.slice(0, Math.ceil(go.length / 2) + 1));
        if (by[m.from].capital && L.guard && !win) { const keepers = A.filter(fights).sort((a, b) => cost(a) - cost(b)).slice(0, hot(m.from) ? 3 : 2); tries.length = 0; tries.push(go.filter((t) => !keepers.includes(t))); }
        for (const g of tries) {
          if (!g.length || !g.some(fights)) continue;
          let p = D.length ? E.forecast(S, { type: 'attack', from: m.from, to: m.to, units: g.map((t) => t.id) }, L.n) : 1; if (L.noise) p += (rnd('see', m.from, m.to, D.length) - .5) * 2 * L.noise;
          const pu = push(at(m.to).owner); if (p < (win ? .25 : L.thr + Y.thr - .3 * pu)) continue;
          const stay = A.filter((t) => !g.includes(t)), risk = hot(m.from) ? (threat(m.from, stay) - threat(m.from, A)) * value(m.from) * (L.guard ? .75 : .2) : 0;
          const s = p * (value(m.to) + (at(m.to).owner == null ? .3 : .7) * army(D)) - (1 - p) * army(g) * (1.1 - .7 * pu) - risk * (1 - .5 * pu) - (at(m.to).owner == null ? .5 : 0) - g.length * .05;
          if (s > .8 && (!best || s > best.s)) best = { s, p, to: m.to, a: { type: 'attack', from: m.from, to: m.to, units: g.map((t) => t.id) } };
        }
      }
      // no single army can do it: look for places that two to four armies can take together
      if (L.guard && (!best || best.s < 6)) {
        const byTo = {}; for (const m of legal.moves) if (m.kind === 'attack' && at(m.to).troops.length > 1) (byTo[m.to] = byTo[m.to] || []).push(m);
        for (const to in byTo) {
          const v = value(to), D = at(to).troops, ter = by[to].terrain, win = by[to].capital && myCaps >= goal - 1; if (byTo[to].length < 2) continue;
          const crews = byTo[to].map((m) => { const A = at(m.from).troops; let g = A.filter((t) => m.units.includes(t.id)).sort((a, b) => worth(b) - worth(a)).slice(0, m.max); if (by[m.from].capital && !win) { const k = A.filter(fights).sort((a, b) => cost(a) - cost(b)).slice(0, 2); g = g.filter((t) => !k.includes(t)); } return { m, g }; }).filter((c) => c.g.some(fights) && c.g.length > 1).sort((a, b) => army(b.g) - army(a.g)).slice(0, 4);
          if (crews.length < 2) continue;
          const w = wave(crews.map((c) => c.g), D, ter, to); const pu = push(at(to).owner); if (w.p < L.thr + Y.thr + .05 - .35 * pu) continue;
          const s = w.p * (v + .8 * army(D)) - w.lost * (.55 - .35 * pu) - 1; if (s > .8 && (!best || s > best.s)) best = { s, p: w.p, to, a: { type: 'attack', from: crews[0].m.from, to, units: crews[0].g.map((t) => t.id) } };
        }
      }
      // guns first: soften the place about to be attacked, or the strongest army near my land
      let shell = null;
      for (const m of legal.moves) if (m.kind === 'strike') {
        const D = at(m.to).troops, go = at(m.from).troops.filter((t) => m.units.includes(t.id)); if (at(m.to).owner == null && !(best && best.to === m.to && best.p < .95)) continue;
        const hurt = go.reduce((n, t) => n + (unit[t.unit].strikeDice || 1) * (7 - Math.min(...D.map((d) => unit[t.unit].hit[d.unit]))) / 6, 0), hp = D.reduce((n, t) => n + t.hp, 0);
        const s = Math.min(hurt, hp) * army(D) / hp * (best && best.to === m.to ? 1.6 : 1) * (by[m.to].capital ? 1.4 : 1) * (near(m.to).some(mine) ? 1.2 : .8);
        if (s > .6 && (!shell || s > shell.s)) shell = { s, a: { type: 'strike', from: m.from, to: m.to, units: go.map((t) => t.id) } };
      }
      return shell ? shell.a : best ? best.a : big() || { type: 'next' };
    }

    return (legal.moves.length && rnd('fortify', own.reduce((n, id) => n + at(id).troops.filter((t) => t.acted).length, 0)) < L.keep && march()) || big() || { type: 'next' };
  }
  return { next, levels: Object.keys(LEVELS), styles: Object.keys(STYLES) };
});

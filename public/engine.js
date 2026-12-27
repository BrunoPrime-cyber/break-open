/* Rules engine: pure functions over a plain JSON state. No DOM, no Date, no Math.random.
   Node: const Engine = require('./engine.js')      Browser: window.Engine
   Everything about units, terrain, map and numbers comes from the data files. See API.md.
   P1..P28 in comments are the numbered rules in SCHEMA.md. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CANNOT = 7;                       // "7 = cannot hit" in troops.json
  const RULES = {                         // the contract's working defaults, for fields rules.json leaves out
    capitalsToWin: 0, holdCapitals: true, turnLimit: 0, capitalNeeds: '', mustLeave: 1, seaRoll: 0,
    build: 'any', freshActs: true, foodFree: 8, heal: 1, fuelOnUse: false,
    truceRounds: 0, trucePrice: 2,        // truces: how long they last (0 = there are none) and how much of each resource breaking one costs
    powerFrom: 0, powers: [],             // commander powers: the first round they work in (0 = there are none), and the list to choose from
  };
  const KNOWN = {                         // every field of rules.json the engine reads; check() warns about any other
    rules: [...Object.keys(RULES), 'start', 'startTroops', 'baseIncome', 'capitalIncome', 'turnLimitByPlayers', 'startSets', 'bank', 'points', 'setup', 'notes', 'healIn', 'homeBoost', 'seatBoost'],
    setup: ['territoriesEach', 'landTroops', 'neutralTroops', 'neutralCapitalTroops'], bank: ['give', 'get'], points: ['territory', 'capital', 'continent'],
  };
  const fail = (msg) => { throw new Error(msg); };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // ───────────────────────── special rules (P3) ─────────────────────────
  // One entry per unit.special.key. To add a rule, add an entry. Every hook is optional; v is special.value.
  // On the map:
  //   setup(u, v)              once per unit: change its fixed abilities (u.first, range, drop, capture, hidden)
  //   flags                    extra fields a new troop of this unit starts with
  //   moved(troop)             the troop moved, attacked, struck or was pushed back; may change this (already copied) troop
  //   startTurn(g, at, i, v)   its owner's turn starts;   endTurn(g, at, i, v)  its owner's turn ends
  // In battle, S = its own side, i = its place there, F = the other side, j = a place there:
  //   roll(troop, side, v)     added to the roll it needs (minus is better);  cover(troop, side, v)  added to rolls against it
  //   before(b, S, i, F, v)    before the first shot; may change S.first[i], F.first[j], S.note[i]
  //   target(b, S, i, v)       return false if it cannot be shot at right now (b.round counts from 1)
  //   hit(b, S, i, v)          it is being hit; return false to lose no health
  //   kill(b, S, i, F, j, v)   it just destroyed troop j; return true to shoot again at once
  //   round(b, S, i, F, v)     a round has ended; b.heal(S, k, n) restores health
  //   after(b, S, i, F, outcome, v)   the battle has ended; b.shot(S, i, F) gives a free shot
  // S.note[i] is a counter that starts at 0 in every battle, free for the rule to use.
  const SPECIALS = {
    firststrike: { setup(u) { u.first = 1; } },
    strike: { setup(u) { u.range = Math.max(1, u.range); } },
    airdrop: { setup(u, v) { u.drop = v || Math.max(2, u.move + 1); } },
    nocapture: { setup(u) { u.capture = false; } },
    hidden: { flags: { seen: false }, setup(u) { u.hidden = true; } },
    digin: {
      flags: { dug: false, fresh: true },
      roll: (t, side, v) => (side === 'def' && t.dug ? -(v || 1) : 0),
      moved(t) { t.dug = false; },
      endTurn(g, at, i) {
        const t = g.terr(at).troops[i], dug = t.dug || (!t.acted && !t.fresh);
        if (dug === t.dug && !t.fresh) return;
        g.edit(at, i, { dug, fresh: false });
        if (dug && !t.dug) g.events.push({ type: 'digin', player: g.s.player, at, troop: t.id });
      },
    },
    // Infantry: in a battle it must be hit before anyone beside it (strikes from a distance choose freely).  Tank: the first hit of every battle does nothing.
    shield: { setup(u) { u.shield = true; } },
    armour: { hit: (b, S, i, v) => b.strike || S.note[i]++ >= (v || 1) },
    medic: { startTurn: tend },
    repair: { startTurn: tend },
  };

  // special.value (default 1) health to the most damaged other friendly troop in the same territory.
  // special.heals, an optional list of unit ids, limits who can be helped.
  function tend(g, at, i, v, u) {
    const troops = g.terr(at).troops;
    let best = -1, most = 0;
    for (let j = 0; j < troops.length; j++) {
      const t = troops[j];
      if (j === i || (u.heals && !u.heals.includes(t.unit))) continue;
      const missing = maxHpOf(g.T, t) - t.hp;
      if (missing > most) { most = missing; best = j; }
    }
    if (best < 0) return;
    const hp = troops[best].hp + Math.min(most, v || 1);
    g.events.push({ type: 'heal', player: g.s.player, by: troops[i].id, healed: [{ at, troop: troops[best].id, hp }] });
    g.edit(at, best, { hp });
  }

  // ───────────────────────── random numbers ─────────────────────────
  function hash(x) {
    const str = String(x);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) | 0;
  }
  function stream(a) {                    // mulberry32: the whole generator is one 32-bit integer
    const next = () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.state = () => a;
    return next;
  }
  const rng = (seed) => stream(hash(seed));
  const below = (roll, n) => Math.floor(roll() * n);
  const shuffle = (roll, list) => {
    for (let i = list.length - 1; i > 0; i--) { const j = below(roll, i + 1); [list[i], list[j]] = [list[j], list[i]]; }
    return list;
  };

  // ───────────────────────── armies (factions) ─────────────────────────
  // An army is stored as what differs from the common data: "rules" = the numbers of the rules it plays with instead,
  // "cost" = numbers added to the price of a troop, "troop" = its signature troop: the base troop with other fields; "add" = numbers added to the base's.
  // arm() writes every signature troop out in full, next to the six. Everybody hits it, and fears it, exactly like its base troop.
  function arm(troops, factions) {
    const copy = (o) => JSON.parse(JSON.stringify(o)), out = copy(troops);
    for (const f of factions) {
      const { add: more = {}, ...own } = f.troop, base = troops.units.find((u) => u.id === own.base) || fail(`${f.name}: there is no troop "${own.base}".`);
      const u = Object.assign(copy(base), own, { faction: f.id });
      for (const k in more) { if (typeof more[k] === 'number') u[k] += more[k]; else for (const j in more[k]) u[k][j] = (u[k][j] || 0) + more[k][j]; }
      out.units.push(u);
    }
    for (const { id, base } of out.units) if (base) {
      const join = (list) => { if (list && list.includes(base)) list.push(id); };
      for (const u of out.units) { u.hit[id] = u.hit[base]; join(u.crush); }
      for (const t of Object.values(out.terrain)) { join(t.bars); for (const line of [t.atk, t.def]) if (line) line[id] = line[base]; }
    }
    return out;
  }
  // What one player plays with: rules, own = { base troop: signature troop }, price = { troop: cost } where it is not the usual one.
  const sideOf = (s, D, p) => (s.players[p] && D.sides[s.players[p].faction]) || D.plain;
  const canBuy = (side, u) => (u.base ? side.own[u.base] === u.id : !side.own[u.id]), priceOf = (side, u) => side.price[u.id] || u.cost;

  // ───────────────────────── prepared data (cached per data object) ─────────────────────────
  const troopCache = new WeakMap(), dataCache = new WeakMap();
  const sum = (o) => { let n = 0; for (const k in o) n += o[k]; return n; };
  const BATTLE_HOOKS = ['before', 'target', 'hit', 'kill', 'round', 'after'];

  function prepTroops(troops) {
    let T = troopCache.get(troops);
    if (T) return T;
    const n = troops.units.length, at = {}, hit = new Int8Array(n * n), terr = {};
    const units = troops.units.map((raw, i) => {
      at[raw.id] = i;
      const sp = raw.special || {}, rule = (has(SPECIALS, sp.key) && SPECIALS[sp.key]) || {}, { food = 0, ...fuel } = raw.upkeep || {};
      const u = {
        i, id: raw.id, base: raw.base, name: raw.name || raw.id, kind: raw.kind || 'foot', rule, v: sp.value, heals: sp.heals, cost: raw.cost || {},
        food, fuel: sum(fuel) > 0 ? fuel : null, value: sum(raw.cost), hp: raw.hp, move: raw.move == null ? 1 : raw.move,
        first: raw.first ? 1 : 0, dice: Math.max(1, raw.dice || 1), strikeDice: Math.max(1, raw.strikeDice || raw.dice || 1), crush: raw.crush || null, aa: !!raw.aa, range: raw.range || 0, drop: 0, capture: raw.capture !== false, hidden: false,
        hooked: BATTLE_HOOKS.some((h) => rule[h]),
      };
      if (rule.setup) rule.setup(u, sp.value);
      return u;
    });
    troops.units.forEach((raw, i) => troops.units.forEach((v, j) => {
      hit[i * n + j] = raw.hit && raw.hit[v.id] != null ? raw.hit[v.id] : CANNOT;
    }));
    for (const id in troops.terrain) {
      const line = (side) => units.map((u) => ((troops.terrain[id] || {})[side] || {})[u.id] || 0);
      terr[id] = { atk: line('atk'), def: line('def') };
    }
    const ranks = (troops.ranks && troops.ranks.length ? troops.ranks : [{ name: '', xp: 0, roll: 0, hp: 0 }])
      .slice().sort((a, b) => a.xp - b.xp);
    const xp = troops.xp || {};
    T = {
      n, at, hit, units, terr, ranks, bars: Object.fromEntries(Object.entries(troops.terrain || {}).map(([k, t]) => [k, t.bars || []])), stack: troops.stack || 6, rounds: troops.rounds || 8,
      terrName: Object.fromEntries(Object.entries(troops.terrain || {}).map(([k, t]) => [k, (t.name || k).toLowerCase()])),
      breaks: (troops.retreat && troops.retreat.break) || 0,
      xpWin: xp.win == null ? 1 : xp.win, xpKill: xp.kill || 0,         // P5
      hasUpkeep: units.some((u) => u.food > 0 || u.fuel),
      hasStart: units.some((u) => u.rule.startTurn), hasEnd: units.some((u) => u.rule.endTurn),
    };
    troopCache.set(troops, T);
    return T;
  }
  const unitOf = (T, t) => T.units[T.at[t.unit]];
  function rankOf(T, xp) { let r = 0; while (r + 1 < T.ranks.length && xp >= T.ranks[r + 1].xp) r++; return r; }
  const maxHpOf = (T, t) => unitOf(T, t).hp + (T.ranks[rankOf(T, t.xp || 0)].hp || 0);

  function prep(data) {
    let D = dataCache.get(data);
    if (D) return D;
    const { map, troops } = data, T = prepTroops(troops), rules = Object.assign({}, RULES, data.rules);
    const ts = map.territories, n = ts.length, at = {};
    ts.forEach((t, i) => { at[t.id] = i; });
    const land = ts.map((t) => (t.adj || []).map((id) => at[id]));
    const near = ts.map((t, i) => [...new Set([...land[i], ...(t.sea || []).map((id) => at[id])])]);   // P14
    const hops = new Uint8Array(n * n).fill(255);          // distance over anything, for strikes and airdrops
    for (let i = 0; i < n; i++) {
      hops[i * n + i] = 0;
      for (let q = [i], k = 0; k < q.length; k++) for (const j of near[q[k]]) if (hops[i * n + j] === 255) { hops[i * n + j] = hops[i * n + q[k]] + 1; q.push(j); }
    }
    const resources = [...new Set([rules.start, rules.baseIncome, rules.capitalIncome, ...ts.map((t) => t.income), ...troops.units.map((u) => u.cost), ...troops.units.map((u) => u.upkeep)]
      .flatMap((o) => Object.keys(o || {})))];
    D = {
      T, ts, n, at, land, near, hops, resources, rules,
      continents: (map.continents || []).map((c) => ({ id: c.id, bonus: c.bonus || {}, members: ts.filter((t) => t.continent === c.id).map((t) => t.id) })),
      points: Object.assign({ territory: 1, capital: 3, continent: 4 }, rules.points),
      bank: rules.bank && rules.bank.give > 0 && rules.bank.get > 0 ? rules.bank : null,
      plain: { rules, own: {}, price: {} }, sides: {},
    };
    for (const f of data.factions || []) {
      const price = {};
      for (const id in f.cost) price[id] = add(Object.assign({}, T.units[T.at[id]].cost), f.cost[id]);
      D.sides[f.id] = { rules: Object.assign({}, rules, f.rules), own: { [f.troop.base]: f.troop.id }, price };
    }
    dataCache.set(data, D);
    return D;
  }

  const unsupported = (troops) => [...new Set(troops.units.map((u) => u.special && u.special.key).filter((k) => k && !has(SPECIALS, k)))];

  // Reads the data files and lists mistakes. newGame refuses to start on an error.
  function check({ map, troops, rules }) {
    const errors = [], warnings = unsupported(troops).map((k) => `Special rule "${k}" has no handler, so it does nothing.`);
    const byId = Object.fromEntries(map.territories.map((t) => [t.id, t])), units = new Set(troops.units.map((u) => u.id));
    const lands = new Set((map.continents || []).map((c) => c.id)), set = rules.setup || {};
    if (Object.keys(byId).length !== map.territories.length) errors.push('Two territories share an id.');
    if (units.size !== troops.units.length) errors.push('Two units share an id.');
    for (const t of map.territories) {
      if (!troops.terrain || !troops.terrain[t.terrain]) errors.push(`${t.id}: terrain "${t.terrain}" is not in troops.json.`);
      if (!lands.has(t.continent)) errors.push(`${t.id}: continent "${t.continent}" does not exist.`);
      for (const kind of ['adj', 'sea']) for (const o of t[kind] || []) {
        if (!has(byId, o)) errors.push(`${t.id}: ${kind} neighbour "${o}" does not exist.`);
        else if (o === t.id) errors.push(`${t.id} is its own neighbour.`);
        else if (!(byId[o][kind] || []).includes(t.id)) errors.push(`${t.id} lists ${o} under ${kind}, but not the other way round.`);
      }
    }
    for (const u of troops.units) {
      if (!(u.hp > 0)) errors.push(`${u.id}: health must be above 0.`);
      for (const v of units) if (!u.hit || u.hit[v] == null) errors.push(`${u.id}: no hit number against ${v}.`);
    }
    for (const list of [rules.startTroops, set.landTroops, set.neutralTroops, set.neutralCapitalTroops]) if (list) {
      for (const id of list) if (!units.has(id)) errors.push(`Starting troop "${id}" does not exist.`);
      if (list.length > (troops.stack || 6)) errors.push('More starting troops than a territory can hold.');
    }
    if (rules.build && !['any', 'capitals', 'split'].includes(rules.build)) errors.push(`rules.build "${rules.build}" is not known (use any, capitals or split).`);
    if (rules.capitalNeeds && !units.has(rules.capitalNeeds)) errors.push(`rules.capitalNeeds "${rules.capitalNeeds}" does not exist.`);
    for (const [part, given] of [['rules', rules], ['setup', set], ['bank', rules.bank], ['points', rules.points]]) for (const k in given) {
      if (!KNOWN[part].includes(k)) warnings.push(`rules.json: "${part === 'rules' ? '' : part + '.'}${k}" is not known to the engine, so it does nothing.`);
    }
    for (const w of rules.powers || []) {
      if (!has(POWERS, w.does)) errors.push(`rules.powers "${w.id}": "${w.does}" is not known (use ${Object.keys(POWERS).join(', ')}).`);
      for (const id of w.troops || []) if (!units.has(id)) errors.push(`rules.powers "${w.id}": troop "${id}" does not exist.`);
    }
    for (const n in rules.startSets) for (const list of rules.startSets[n]) {
      if (list.length !== +n || new Set(list).size !== list.length) errors.push(`rules.startSets for ${n} players: every list needs ${n} different capitals.`);
      for (const id of list) if (!has(byId, id) || !byId[id].capital) errors.push(`rules.startSets for ${n} players: "${id}" is not a capital on the map.`);
    }
    for (const n in rules.turnLimitByPlayers) if (!(rules.turnLimitByPlayers[n] >= 0)) errors.push(`rules.turnLimitByPlayers for ${n} players must be a number.`);
    if (!errors.length && prep({ map, troops, rules }).hops.includes(255)) warnings.push('Some territories cannot be reached from others.');
    return { errors, warnings };
  }

  // ───────────────────────── battle (same rules as warsim/sim.c) ─────────────────────────
  // Every living troop picks the target it hits most easily (then least health left, then highest cost), and rolls
  // one d6; a hit takes 1 health. Both sides shoot at the same moment. In round 1 first-strikers shoot before the rest.
  // opts: atkRoll (number, or one per attacker) added to the attackers' needed rolls;  break (percent) replaces retreat.break;
  //       strike (distance) makes it a single volley from outside.
  function setBattle(attackers, defenders, terrainId, troops, opts) {
    const T = prepTroops(troops), ground = T.terr[terrainId] || fail(`Unknown terrain "${terrainId}".`);
    const full = (list, letter) => list.map((t, i) => {
      if (typeof t === 'string') t = { id: letter + (i + 1), unit: t };
      if (T.at[t.unit] == null) fail(`Unknown unit "${t.unit}".`);
      return t.hp == null ? Object.assign({ xp: 0, acted: false }, t, { hp: maxHpOf(T, t) }) : t;
    });
    const a = full(attackers, 'a'), d = full(defenders, 'd'), far = opts.strike || 0, extra = opts.atkRoll || 0;
    const side = (own, foe, name, foeName) => {
      const need = new Int8Array(own.length * foe.length), us = own.map((t) => unitOf(T, t)), them = foe.map((t) => unitOf(T, t));
      const cover = foe.map((f, j) => (them[j].rule.cover ? them[j].rule.cover(f, foeName, them[j].v) : 0));
      own.forEach((t, i) => {
        const u = us[i];
        const mod = ground[name][u.i] + (T.ranks[rankOf(T, t.xp || 0)].roll || 0) + (u.rule.roll ? u.rule.roll(t, name, u.v) : 0)
          + (name === 'atk' ? (typeof extra === 'number' ? extra : extra[i]) : 0);
        foe.forEach((f, j) => {
          const h = T.hit[u.i * T.n + them[j].i], silent = far && name === 'def' && !(u.aa && them[j].kind === 'air');   // only anti-aircraft troops answer, and only aircraft
          need[i * foe.length + j] = h >= CANNOT || silent ? CANNOT : Math.max(2, Math.min(6, h + mod + cover[j]));             // P4
        });
      });
      const hp0 = own.map((t) => t.hp);
      return { list: own, name, n: own.length, us, need, hp0, total: hp0.reduce((x, y) => x + y, 0), max: own.map((t) => maxHpOf(T, t)),
        value: us.map((u) => u.value), hold: us.map((u) => u.capture), hooked: us.some((u) => u.hooked), shields: us.some((u) => u.shield),
        hp: hp0.slice(), left: hp0.slice(), first: us.map((u) => u.first), kills: own.map(() => 0), note: own.map(() => 0) };
    };
    const b = { A: side(a, d, 'atk', 'def'), B: side(d, a, 'def', 'atk'), rounds: T.rounds, breaks: opts.break == null ? T.breaks : opts.break,
      strike: far > 0, round: 0, roll: null, log: null };
    b.heal = (S, i, n) => {
      const hp = Math.min(S.max[i], S.hp[i] + n);
      if (S.hp[i] <= 0 || hp <= S.hp[i]) return;
      S.hp[i] = hp;
      if (b.log) { const r = b.log[b.log.length - 1]; (r.heals = r.heals || []).push({ side: S.name, troop: S.list[i].id, hp }); }
    };
    b.shot = (S, i, F) => { aim(F); shoot(b, S, i, F, false); commit(F); };
    return b;
  }
  const aim = (F) => { for (let j = 0; j < F.n; j++) F.left[j] = F.hp[j]; };      // left = health after the shots so far
  const commit = (F) => { for (let j = 0; j < F.n; j++) F.hp[j] = F.left[j]; };

  function shoot(b, S, i, F, first) {
    const nF = F.n, left = F.left, need = S.need;
    let t = -1, bn = 99, bh = 99, bv = 0, front = false;
    if (F.shields && !b.strike) for (let j = 0; j < nF; j++) if (left[j] > 0 && F.us[j].shield && need[i * nF + j] < CANNOT) front = true;
    for (let j = 0; j < nF; j++) {
      const h = left[j], m = need[i * nF + j];
      if (h <= 0 || m >= CANNOT || (front && !F.us[j].shield)) continue;
      if (m < bn || (m === bn && (h < bh || (h === bh && F.value[j] > bv)))) {
        if (F.hooked && F.us[j].rule.target && F.us[j].rule.target(b, F, j, F.us[j].v) === false) continue;
        bn = m; bh = h; bv = F.value[j]; t = j;
      }
    }
    if (t < 0) return;
    const r = ((b.roll() * 6) | 0) + 1, hit = r >= bn;
    const soaked = hit && F.hooked && !!F.us[t].rule.hit && F.us[t].rule.hit(b, F, t, F.us[t].v) === false;
    const dmg = S.us[i].crush && S.us[i].crush.includes(F.us[t].id) ? 2 : 1;      // Rocket Team against tanks and aircraft
    if (hit && !soaked) left[t] = Math.max(0, left[t] - dmg);
    const dead = hit && !soaked && left[t] === 0;
    if (dead) S.kills[i]++;
    if (b.log) {
      const x = { side: S.name, by: S.list[i].id, target: F.list[t].id, roll: r, need: bn, hit, dead, hp: left[t], first };
      if (dmg > 1) x.dmg = dmg;
      if (soaked) x.soaked = true;
      b.log[b.log.length - 1].hits.push(x);
    }
    if (dead && S.hooked && S.us[i].rule.kill && S.us[i].rule.kill(b, S, i, F, t, S.us[i].v) === true) shoot(b, S, i, F, first);
  }
  function volley(b, S, F, phase) {
    for (let i = 0; i < S.n; i++) if (S.hp[i] > 0 && (phase < 0 || S.first[i] === phase)) for (let k = b.strike && S === b.A ? S.us[i].strikeDice : S.us[i].dice; k > 0; k--) shoot(b, S, i, F, phase === 1);
  }
  const standing = (S) => { for (let i = 0; i < S.n; i++) if (S.hp[i] > 0 && S.hold[i]) return true; return false; };   // P6
  const broken = (b, S) => {              // P7
    if (!(b.breaks > 0)) return false;
    let h = 0; for (let i = 0; i < S.n; i++) h += S.hp[i];
    return (S.total - h) * 100 >= b.breaks * S.total;
  };
  const eachHook = (b, name, extra) => {
    for (const [S, F] of [[b.A, b.B], [b.B, b.A]]) if (S.hooked) for (let i = 0; i < S.n; i++) {
      const u = S.us[i];
      if (S.hp[i] <= 0 || !u.rule[name]) continue;
      if (extra === undefined) u.rule[name](b, S, i, F, u.v); else u.rule[name](b, S, i, F, extra, u.v);
    }
  };

  // "defenderLost", "defenderBroke" = attacker wins. "attackerLost", "attackerBroke", "held" = defender wins. A strike ends "struck".
  function run(b, roll, log) {
    const { A, B } = b, hooked = A.hooked || B.hooked, rounds = b.strike ? 1 : b.rounds;
    b.roll = roll; b.log = log; b.round = 0;
    for (let k = 0; k < 2; k++) {
      const S = k ? B : A;
      for (let i = 0; i < S.n; i++) { S.hp[i] = S.hp0[i]; S.first[i] = S.us[i].first; S.kills[i] = 0; S.note[i] = 0; }
    }
    if (hooked) eachHook(b, 'before');
    let outcome = b.strike ? 'struck' : 'held';
    for (let r = 1; r <= rounds; r++) {
      b.round = r;
      if (log) log.push({ hits: [] });
      for (let phase = r === 1 && !b.strike ? 1 : -1; ; phase--) {     // round 1 has two phases (1, 0), later rounds one (-1)
        aim(A); aim(B);
        volley(b, A, B, phase); volley(b, B, A, phase);
        commit(A); commit(B);
        if (phase <= 0) break;
      }
      if (b.strike) break;
      if (!standing(A)) { outcome = 'attackerLost'; break; }
      if (!standing(B)) { outcome = 'defenderLost'; break; }
      if (broken(b, A)) { outcome = 'attackerBroke'; break; }
      if (broken(b, B)) { outcome = 'defenderBroke'; break; }
      if (hooked && r < rounds) eachHook(b, 'round');
    }
    if (hooked) eachHook(b, 'after', outcome);
    return outcome;
  }
  const attackerWon = (b, outcome) => outcome === 'defenderLost' || outcome === 'defenderBroke' || (outcome === 'struck' && !b.B.hp.some((h) => h > 0));

  function fight(attackers, defenders, terrainId, troops, roll, opts) {
    const b = setBattle(attackers, defenders, terrainId, troops, opts || {}), rounds = [];
    const outcome = run(b, typeof roll === 'function' ? roll : rng(roll == null ? 0 : roll), rounds);
    const after = (S) => S.list.map((t, i) => (S.hp[i] === t.hp ? t : Object.assign({}, t, { hp: S.hp[i] })));
    const kills = {};
    for (const S of [b.A, b.B]) S.list.forEach((t, i) => { if (S.kills[i]) kills[t.id] = S.kills[i]; });
    return { winner: attackerWon(b, outcome) ? 'atk' : 'def', outcome, rounds, attackers: after(b.A), defenders: after(b.B), kills };
  }

  // P15: its own generator, always the same answer for the same question (unless opts.seed differs). No hit log (P21).
  function odds(attackers, defenders, terrainId, troops, n, opts) {
    n = n || 1000; opts = opts || {};
    if (!defenders.length) return 1;
    const b = setBattle(attackers, defenders, terrainId, troops, opts), roll = stream(opts.seed == null ? 1 : hash(opts.seed));
    let wins = 0;
    for (let k = 0; k < n; k++) if (attackerWon(b, run(b, roll, null))) wins++;
    return wins / n;
  }

  // ───────────────────────── a working copy: only what is touched gets copied ─────────────────────────
  class Game {
    constructor(state) {
      this.D = prep(state.data); this.T = this.D.T;
      this.s = Object.assign({}, state, { territories: Object.assign({}, state.territories), players: state.players.slice(), opening: null });
      this.events = []; this.was = state; this.own = new Set(); this.roll = stream(state.rng);
    }
    done() { record(this); this.s.rng = this.roll.state(); return { state: this.s, events: this.events }; }
    terr(at) { return this.s.territories[at]; }
    touch(at) {
      if (!this.own.has(at)) { const t = this.s.territories[at]; this.s.territories[at] = { owner: t.owner, troops: t.troops.slice() }; this.own.add(at); }
      return this.s.territories[at];
    }
    edit(at, i, change) { const t = this.touch(at); t.troops[i] = Object.assign({}, t.troops[i], change); }
    pay(p, cost, sign) {
      const res = Object.assign({}, this.s.players[p].res);
      for (const k in cost) if (cost[k]) res[k] = (res[k] || 0) + sign * cost[k];
      this.s.players[p] = Object.assign({}, this.s.players[p], { res });
    }
    name(at) { return this.D.ts[this.D.at[at]].name || at; }
    // P25: refuse an action. code + "err." is a key of strings.json; e.params fills its {braces} with names, e.ids has the same as ids.
    no(code, ids, msg) {
      const e = new Error(msg), names = { territory: 1, to: 1, from: 1 };
      e.code = 'err.' + code; e.ids = ids; e.params = {};
      for (const k in ids) e.params[k] = names[k] ? this.name(ids[k]) : k === 'unit' ? this.T.units[this.T.at[ids[k]]].name : ids[k];
      throw e;
    }
    newTroop(id, p) {                     // startXp: some armies' troops arrive with experience
      const u = this.T.units[this.T.at[id]], t = { id: this.s.nextId++, unit: id, hp: u.hp, xp: sideOf(this.s, this.D, p).rules.startXp || 0, acted: false };
      t.hp = maxHpOf(this.T, t);
      return u.rule.flags ? Object.assign(t, u.rule.flags) : t;
    }
    moved(t, acted) {                     // copy of a troop that has just acted or been pushed back
      t = Object.assign({}, t);
      if (acted) t.acted = true;
      const rule = unitOf(this.T, t).rule;
      if (rule.moved) rule.moved(t);
      return t;
    }
  }
  const visible = (T, t) => !(unitOf(T, t).hidden && !t.seen);
  const afford = (res, cost) => { for (const k in cost) if ((res[k] || 0) < cost[k]) return false; return true; };
  const add = (into, more) => { for (const k in more) if (more[k]) into[k] = (into[k] || 0) + more[k]; return into; };
  // Who comes first when oil or shelter is short: the most experienced, then the most expensive, then the oldest.
  const byWorth = (T) => (a, b) => b.xp - a.xp || unitOf(T, b).value - unitOf(T, a).value || a.id - b.id;
  const holds = (D, u, land) => u.capture && (!land.capital || !D.rules.capitalNeeds || (u.base || u.id) === D.rules.capitalNeeds);   // P9
  const needName = (D) => D.T.units[D.T.at[D.rules.capitalNeeds]].name;

  function holdings(s, D, p) {
    const lands = D.ts.filter((t) => s.territories[t.id].owner === p), capitals = lands.filter((t) => t.capital);
    const continents = D.continents.filter((c) => c.members.length && c.members.every((id) => s.territories[id].owner === p));
    return { lands, capitals, continents };
  }
  function incomeOf(s, D, p) {
    const { lands, capitals, continents } = holdings(s, D, p), from = { base: {}, territories: {}, capitals: {}, continents: {} };
    if (s.players[p].alive) add(from.base, D.rules.baseIncome);      // P26
    const own = sideOf(s, D, p).rules, most = own.landPays || 99;     // landPays: some armies get no more than this from one land
    for (const t of lands) for (const k in t.income) add(from.territories, { [k]: Math.min(most, t.income[k]) });
    for (let i = 0; i < capitals.length; i++) add(from.capitals, own.capitalIncome);
    for (const c of continents) add(from.continents, c.bonus);
    return { gain: Object.values(from).reduce(add, {}), from, continents: continents.map((c) => c.id) };
  }
  function pointsOf(s, D) {
    return s.players.map((_, p) => {
      const h = holdings(s, D, p);
      return h.lands.length * D.points.territory + h.capitals.length * D.points.capital + h.continents.length * D.points.continent;
    });
  }

  // ───────────────────────── turn start, turn end, winning ─────────────────────────
  function win(g, player, reason) {
    const points = pointsOf(g.s, g.D);
    Object.assign(g.s, { phase: 'over', winner: player, reason, points });
    g.events.push({ type: 'win', player, reason, points });
  }
  const enoughCapitals = (g, p) => g.D.rules.capitalsToWin > 0 && holdings(g.s, g.D, p).capitals.length >= g.D.rules.capitalsToWin;
  // P23: most points, then capitals, territories, total cost of living troops, and last the later seat.
  function winOnPoints(g) {
    const pts = pointsOf(g.s, g.D);
    const key = g.s.players.map((_, p) => {
      const h = holdings(g.s, g.D, p);
      let army = 0;
      for (const t of h.lands) for (const x of g.terr(t.id).troops) army += unitOf(g.T, x).value;
      return [pts[p], h.capitals.length, h.lands.length, army, p];
    });
    let best = -1;
    key.forEach((k, p) => {
      if (!g.s.players[p].alive) return;
      if (best < 0) { best = p; return; }
      const i = k.findIndex((v, n) => v !== key[best][n]);
      if (k[i] > key[best][i]) best = p;
    });
    win(g, best, 'points');
  }

  // Win check (P18), income, healing (P17), upkeep (P12): the same order as economy/war.c.
  function startTurn(g) {
    const { s, D, T } = g, p = s.player, mine = D.ts.filter((t) => s.territories[t.id].owner === p).map((t) => t.id), own = sideOf(s, D, p).rules;
    s.buildAt = null;
    g.events.push({ type: 'turn', turn: s.turn, player: p });
    if (D.rules.holdCapitals && enoughCapitals(g, p)) { win(g, p, 'capitals'); return; }
    if (s.truces) truceRound(g, p);
    const healed = [];
    for (const at of mine) g.terr(at).troops.forEach((t, i) => {
      const rest = !own.healIn || D.ts[D.at[at]].terrain === own.healIn, hp = Math.max(t.hp, Math.min(maxHpOf(T, t), t.hp + (rest ? own.heal : 0)));
      if (hp !== t.hp) healed.push({ at, troop: t.id, hp });
      if (hp !== t.hp || t.acted || t.dry) g.edit(at, i, t.dry ? { hp, acted: false, dry: false } : { hp, acted: false });
    });
    const inc = incomeOf(s, D, p);
    g.pay(p, inc.gain, 1);
    g.events.push({ type: 'income', player: p, gain: inc.gain, from: inc.from, continents: inc.continents, total: s.players[p].res });
    if (healed.length) g.events.push({ type: 'heal', player: p, by: null, healed });
    if (T.hasStart) for (const at of mine) for (let i = 0; i < g.terr(at).troops.length; i++) {
      const u = unitOf(T, g.terr(at).troops[i]);
      if (u.rule.startTurn) u.rule.startTurn(g, at, i, u.v, u);
    }
    if (T.hasUpkeep) payUpkeep(g, p, mine);
  }

  // P12. Food: the first foodFree eaters are free, and each food missing costs a random troop 1 health.
  // Oil (and any other upkeep): paid troop by troop; a troop that gets none cannot act this turn, but still defends.
  // With fuelOnUse the oil is not paid here but by burn(), each time a troop acts.
  function payUpkeep(g, p, mine) {
    const T = g.T, res = Object.assign({}, g.s.players[p].res), paid = {}, dry = [], hungry = [], deaths = [];
    const all = () => mine.flatMap((at) => g.terr(at).troops.map((t, i) => ({ t, at, i, u: unitOf(T, t) })));
    const sort = byWorth(T), army = all().sort((a, b) => sort(a.t, b.t));
    const need = army.filter((x) => x.u.food > 0).slice(g.D.rules.foodFree).reduce((n, x) => n + x.u.food, 0);
    const eaten = Math.min(need, res.food || 0);
    if (eaten) { res.food -= eaten; paid.food = eaten; }
    for (let miss = need - eaten; miss > 0; miss--) {
      const list = all();
      if (!list.length) break;
      const { t, at, i } = list[below(g.roll, list.length)], hp = t.hp - 1;
      hungry.push({ troop: t.id, unit: t.unit, at, hp });
      if (hp > 0) g.edit(at, i, { hp });
      else { g.touch(at).troops.splice(i, 1); deaths.push({ type: 'death', player: p, at, troop: t.id, unit: t.unit, reason: 'hunger' }); }
    }
    if (!g.D.rules.fuelOnUse) for (const { t, at, i, u } of all().sort((a, b) => sort(a.t, b.t))) {
      if (!u.fuel) continue;
      if (afford(res, u.fuel)) { for (const k in u.fuel) if (u.fuel[k]) res[k] -= u.fuel[k]; add(paid, u.fuel); continue; }
      g.edit(at, i, { dry: true });
      dry.push({ troop: t.id, unit: t.unit, at });
    }
    if (!need && !sum(paid) && !dry.length) return;
    g.pay(p, paid, -1);
    g.events.push({ type: 'upkeep', player: p, paid, missingFood: need - eaten, hungry, dry, total: g.s.players[p].res }, ...deaths);
  }

  function endTurn(g) {
    const { s, T, D } = g, p = s.player;
    if (s.truces) dropOffers(g, p, (o) => o.to === p);
    if (T.hasEnd) for (const t of D.ts) if (s.territories[t.id].owner === p) for (let i = 0; i < g.terr(t.id).troops.length; i++) {
      const u = unitOf(T, g.terr(t.id).troops[i]);
      if (u.rule.endTurn) u.rule.endTurn(g, t.id, i, u.v, u);
    }
    let q = p, turn = s.turn;
    do { q++; if (q === s.players.length) { q = 0; turn++; } } while (!s.players[q].alive);
    if (D.rules.turnLimit > 0 && turn > D.rules.turnLimit) { winOnPoints(g); return; }          // P11
    s.turn = turn; s.player = q; s.phase = 'buy';
    startTurn(g);
  }

  // ───────────────────────── truces ─────────────────────────
  // state.truces exists only once somebody has used one: { offers: [{ from, to }], pacts: [{ a, b, left }], broke: { player: round } }.
  // a offered and b accepted. One round is over when b's turn starts again, so each side is bound for the same number of its own turns.
  // Never changed in place. Every change is told by an event { type: 'truce', kind: offer | accept | refuse | lapse | broken | over, player, enemy }.
  const NO_TRUCES = { offers: [], pacts: [], broke: {} };
  const pactOf = (s, p, q) => (s.truces && s.truces.pacts.find((x) => (x.a === p && x.b === q) || (x.a === q && x.b === p))) || null;
  const offerOf = (s, from, to) => (s.truces && s.truces.offers.find((o) => o.from === from && o.to === to)) || null;
  const setTruces = (g, change) => { g.s.truces = Object.assign({}, NO_TRUCES, g.s.truces, change); };
  const tellTruce = (g, kind, player, enemy, more) => g.events.push(Object.assign({ type: 'truce', kind, player, enemy }, more));
  // Why these two can have no truce, as [code, text], or null. A truce must never stand in the way of a win.
  function truceBar(s, D, p, q) {
    if (!(D.rules.truceRounds > 0)) return ['off', 'There are no truces in this match.'];
    for (const x of [q, p]) if (!s.players[x].alive) return ['out', `${s.players[x].name} is out of the match.`];
    if (s.players.filter((x) => x.alive).length < 3) return ['two', 'Only two players are left, so there can be no truce.'];
    const caps = D.ts.filter((t) => t.capital).map((t) => s.territories[t.id].owner);
    if (caps.length && caps.every((o) => o === p || o === q)) return ['capitals', 'The two of you hold every capital, so there can be no truce.'];
    return null;
  }
  // After land has changed hands: ends every truce and offer that may no longer be.
  function checkTruces(g) {
    const { s, D } = g, bar = (p, q) => truceBar(s, D, p, q), pacts = s.truces.pacts.filter((x) => {
      const why = bar(x.a, x.b);
      if (why) tellTruce(g, 'over', x.a, x.b, { reason: why[0] });
      return !why;
    });
    setTruces(g, { pacts, offers: s.truces.offers.filter((o) => !bar(o.from, o.to)) });
  }
  function truceRound(g, p) {
    const pacts = g.s.truces.pacts.map((x) => (x.b === p ? Object.assign({}, x, { left: x.left - 1 }) : x));
    for (const x of pacts) if (x.left <= 0) tellTruce(g, 'over', x.a, x.b, { reason: 'time' });
    setTruces(g, { pacts: pacts.filter((x) => x.left > 0) });
  }
  // Offers that player p leaves unanswered at the end of the turn, or makes void by an attack.
  function dropOffers(g, p, which) {
    const gone = g.s.truces.offers.filter(which);
    if (!gone.length) return;
    setTruces(g, { offers: g.s.truces.offers.filter((o) => !gone.includes(o)) });
    for (const o of gone) tellTruce(g, 'lapse', p, o.from === p ? o.to : o.from, o.from === p ? { reason: 'attack' } : {});
  }
  const noOffersAfter = (g, p, foe) => { if (g.s.truces && foe != null) dropOffers(g, p, (o) => (o.from === p && o.to === foe) || (o.from === foe && o.to === p)); };
  // Checks the other player named in a truce action.
  function rival(g, a) {
    const { s } = g, q = a.who;
    if (!Number.isInteger(q) || q < 0 || q >= s.players.length || q === s.player) g.no('unknown', {}, 'Choose another player.');
    return { p: s.player, q, no: (code, msg, n) => g.no('truce.' + code, n == null ? { player: s.players[q].name } : { player: s.players[q].name, n }, msg) };
  }
  // What breaking a truce costs, and what of that this player does not have. The whole price must be in hand, or spending first would make it free.
  const breakPrice = (D) => Object.fromEntries(D.resources.map((k) => [k, D.rules.trucePrice]));
  const breakLack = (s, D, p) => { const o = {}; for (const k of D.resources) { const n = D.rules.trucePrice - (s.players[p].res[k] || 0); if (n > 0) o[k] = n; } return o; };
  function answered(g, a) {
    const { p, q, no } = rival(g, a);
    if (!offerOf(g.s, q, p)) no('noOffer', `${g.s.players[q].name} has no open offer for you.`);
    setTruces(g, { offers: g.s.truces.offers.filter((o) => o.from !== q || o.to !== p) });
    return { p, q };
  }

  // ───────────────────────── commander powers ─────────────────────────
  // rules.powers lists them, rules.powerFrom is the first round they work in. Every player may use ONE of them, once per match, for nothing.
  // state.powers exists only once somebody has used one: { player: { id, turn, at } }. Never changed in place.
  // One entry per power.does; w is the power as rules.json has it:
  //   attack             it counts as an attack: not after step 2, and in step 1 it closes buying like any first attack
  //   land(g, w, id)     refuses a land it cannot be used on;  without it the power needs no land
  //   use(g, w, id, e)   does it and writes into the event e = { type: 'power', power, player, at } what happened; may return more events
  const POWERS = {
    // Rolls w.dice dice for every troop there that can be seen; w.need or more takes 1 health. Never takes the land, and never the last troop.
    bomb: {
      attack: true,
      land(g, w, id) {
        const { owner, troops } = g.terr(id), p = g.s.player, pact = pactOf(g.s, p, owner), foes = troops.filter((t) => visible(g.T, t));
        if (owner == null || owner === p) g.no('power.rival', {}, 'Choose a land of a rival.');
        if (pact) g.no('truce.holds', { player: g.s.players[owner].name, n: pact.left }, `You have a truce with ${g.s.players[owner].name}. Rounds left: ${pact.left}. Break it first to attack.`);
        if (foes.reduce((n, t) => n + t.hp, 0) < 2) g.no('power.last', { territory: id }, `Only one hurt troop is left in ${g.name(id)}, and the last one always survives.`);
      },
      use(g, w, id, e) {
        const t = g.touch(id), foe = t.owner, best = t.troops.filter((x) => visible(g.T, x)).sort(byWorth(g.T))[0];
        const hits = t.troops.filter((x) => visible(g.T, x)).map((x) => {
          const rolls = Array.from({ length: w.dice || 1 }, () => below(g.roll, 6) + 1);
          return { troop: x.id, unit: x.unit, rolls, was: x.hp, hp: Math.max(0, x.hp - rolls.filter((r) => r >= w.need).length) };
        });
        if (hits.every((h) => !h.hp)) hits.find((h) => h.troop === best.id).hp = 1;      // the last one always survives
        const now = new Map(hits.map((h) => [h.troop, h.hp]));
        t.troops = t.troops.map((x) => (now.has(x.id) && now.get(x.id) !== x.hp ? Object.assign({}, x, { hp: now.get(x.id) }) : x)).filter((x) => x.hp > 0);
        Object.assign(e, { enemy: foe, need: w.need, hits });
        noOffersAfter(g, g.s.player, foe);
        return hits.filter((h) => !h.hp).map((h) => ({ type: 'death', player: foe, at: id, troop: h.troop, unit: h.unit, reason: 'power' }));
      },
    },
    // New troops on a land of the player with room for all of them. Before the attacks they act like bought ones, later they only guard.
    troops: {
      land(g, w, id) {
        const t = g.terr(id);
        if (t.owner !== g.s.player) g.no('power.yours', {}, 'Choose a land of yours.');
        if (t.troops.length + w.troops.length > g.T.stack) g.no('power.room', { territory: id, n: w.troops.length }, `${g.name(id)} has no room for ${w.troops.length} more troops.`);
      },
      use(g, w, id, e) {
        const p = g.s.player, { own } = sideOf(g.s, g.D, p);      // each army sends its own version of a troop
        const made = w.troops.map((u) => Object.assign(g.newTroop(own[u] || u, p), g.s.phase === 'buy' && g.D.rules.freshActs ? {} : { acted: true }));
        g.touch(id).troops.push(...made);
        e.troops = made;
      },
    },
    // Everyone back to full health, everywhere, and w.gives of each resource. It opens no buying: after the attacks the resources are for the next turn.
    supply: {
      use(g, w, id, e) {
        e.healed = hurt(g);
        for (const h of e.healed) g.edit(h.at, g.terr(h.at).troops.findIndex((t) => t.id === h.troop), { hp: h.hp });
        g.pay(g.s.player, w.gives || {}, 1);
      },
    },
  };
  // Every damaged troop of the player whose turn it is, with the health it has when whole.
  const hurt = (g) => g.D.ts.flatMap(({ id }) => (g.terr(id).owner !== g.s.player ? [] : g.terr(id).troops.filter((t) => t.hp < maxHpOf(g.T, t)).map((t) => ({ at: id, troop: t.id, hp: maxHpOf(g.T, t) }))));
  // Refuses the power as a whole: none in this match, too early, already used, or an attack after the attacks.
  function powerOpen(g, id) {
    const { s, D } = g, w = D.rules.powers.find((x) => x.id === id);
    if (!(D.rules.powerFrom > 0) || !D.rules.powers.length) g.no('power.off', {}, 'There are no powers in this match.');
    if (!w) g.no('unknown', {}, `There is no power called "${id}".`);
    if (s.powers && s.powers[s.player]) g.no('power.used', {}, 'You have used your power. It works once per match.');
    if (s.turn < D.rules.powerFrom) g.no('power.early', { n: D.rules.powerFrom }, `You can use a power from round ${D.rules.powerFrom}.`);
    if (POWERS[w.does].attack && s.phase === 'fortify') g.no('power.late', {}, 'Your attacks are over this turn. You can use this on your next turn.');
    return w;
  }
  // For legal(): the powers this player can use right now, each with its lands ("at" is missing when it needs none).
  function powersNow(state) {
    const g = new Game(state), can = (f) => { try { f(); return true; } catch (e) { if (!e.code) throw e; return false; } }, out = [];
    for (const { id } of g.D.rules.powers) if (can(() => powerOpen(g, id))) {
      const w = g.D.rules.powers.find((x) => x.id === id), kind = POWERS[w.does];
      if (!kind.land) { out.push({ id }); continue; }
      const at = g.D.ts.map((t) => t.id).filter((t) => can(() => kind.land(g, w, t)));
      if (at.length) out.push({ id, at });
    }
    return out;
  }

  // ───────────────────────── the story of a match ─────────────────────────
  // state.story: small totals for the end of the match, and the news of the last round for "while you waited". It is written only here,
  // once for each action, from its events. No rule and no bot reads it, so it cannot change play. Never changed in place.
  //   since: the round the counting began, late: true if that was in the middle (a match saved by an older version)
  //   of: one entry per player { caps, won, lost, top }   capitals taken, battles won (attacking or defending; bombing is not a battle),
  //       troops lost, and the troop that destroyed the most: { id, unit, kills, fell: the round it was lost }
  //   kills: { troop: how many it destroyed }, for troops that still stand
  //   lands: lands of each player when the counting began, then after every round, and at the end
  //   caps: [[round, who took it, from whom, where]]
  //   log: [{ t: round, p: who, by: whose turn it was, if not theirs, k: take | hold | shell | power | out | truce, ... }], no older than anybody's last turn; only what every player may know
  const newStory = (n, since, late) => Object.assign({ since, of: Array.from({ length: n }, () => ({ caps: 0, won: 0, lost: 0, top: null })), kills: {}, lands: [], caps: [], log: [] }, late ? { late: true } : {});
  const when = (x, n) => x.t * n + (x.by == null ? x.p : x.by);      // turns in order
  const TOLD = new Set(['battle', 'round', 'death', 'capture', 'elimination', 'truce', 'turn', 'win', 'power']);
  function record(g) {
    const { s, D } = g;
    if (!g.events.some((e) => TOLD.has(e.type))) return;
    const n = s.players.length, old = s.story || newStory(n, s.turn, true), kills = Object.assign({}, old.kills), of = old.of.map((x) => Object.assign({}, x));
    const st = s.story = Object.assign({}, old, { of, kills, lands: old.lands.slice(), caps: old.caps.slice(), log: old.log.slice() });
    const count = () => { const c = new Array(n).fill(0); for (const t of D.ts) { const o = g.terr(t.id).owner; if (o != null) c[o]++; } st.lands.push(c); };
    let now = { t: g.was.turn, p: g.was.player };
    const log = (p, k, more) => { const x = Object.assign({ t: now.t, p, k }, p === now.p ? {} : { by: now.p }, more); st.log.push(x); return x; };
    if (!old.lands.length && old.late) count();
    let who = {}, line = null, taken = null;            // the battle that is being told: who its troops belong to, and its line in the log
    for (const e of g.events) switch (e.type) {
      case 'battle': {
        who = {}; line = null;
        for (const [list, p] of [[e.attackers, e.player], [e.defenders, e.enemy]]) for (const t of list) who[t.id] = { p, unit: t.unit };
        const shell = e.kind === 'strike', best = e.winner === 'atk' ? e.player : e.enemy;
        if (!shell && best != null) of[best].won++;
        if (e.enemy != null && (shell || e.winner === 'def')) line = log(e.player, shell ? 'shell' : 'hold', { at: e.to, e: e.enemy, n: 0 });
        break;
      }
      case 'round': for (const h of e.hits || []) if (h.dead && who[h.by] && who[h.by].p != null) {
        const { p, unit } = who[h.by], k = kills[h.by] = (kills[h.by] || 0) + 1;
        if (!of[p].top || k > of[p].top.kills) of[p].top = { id: h.by, unit, kills: k };
      } break;
      case 'power': who = {}; line = log(e.player, 'power', Object.assign({ w: e.power, n: 0 }, e.at ? { at: e.at } : {}, e.enemy == null ? {} : { e: e.enemy })); break;      // w: which commander power, n: whom it destroyed
      case 'death':
        delete kills[e.troop];
        if (e.player == null) break;
        of[e.player].lost++;
        if (line && line.e === e.player && line.at === e.at) line.n++;
        if (of[e.player].top && of[e.player].top.id === e.troop) of[e.player].top = Object.assign({}, of[e.player].top, { fell: s.turn });
        break;
      case 'capture':
        taken = e.at; log(e.player, 'take', Object.assign({ at: e.at, e: e.enemy }, e.capital ? { cap: 1 } : {}));
        if (e.capital) { of[e.player].caps++; st.caps.push([s.turn, e.player, e.enemy, e.at]); }
        break;
      case 'elimination': log(e.by, 'out', { e: e.player, at: taken }); break;
      case 'truce': if (e.kind === 'accept' || e.kind === 'broken' || e.kind === 'over') log(e.player, 'truce', Object.assign({ w: e.kind, e: e.enemy }, e.left ? { left: e.left } : {}, e.reason ? { r: e.reason } : {})); break;
      case 'turn': {                      // a new turn: forget what everybody has had the chance to hear
        now = { t: e.turn, p: e.player };
        st.log = st.log.filter((x) => when(x, n) > (e.turn - 1) * n + e.player);
        if (st.lands.length < e.turn - st.since + 1) count();
        break;
      }
      case 'win': count(); break;
    }
  }

  // For the player whose turn it is: what happened since their last one, most important first. [{ k, p: who did it, at: [lands], me: true if it touches this player, ... }]
  //   lost (home: true if it is a capital, now: who holds it)   broken (a truce with this player)   held, shell (by: [players], n times, dead: own troops lost)
  //   power (w: which one, e: whom it hit, if anybody, dead: how many of them)   capital (e: from whom)   out (e: who)   grew (n more lands, has)   truce (e, w: accept | broken | over, left, r)
  function recap(state, me) {
    const st = state.story, n = state.players.length, out = [];
    if (!st || state.phase === 'over' || state.player !== me) return out;
    const D = prep(state.data), last = (state.turn - 1) * n + me, news = st.log.filter((x) => { const at = when(x, n); return at > last && (at < last + n || x.r === 'time'); });      // a truce runs out as the turn starts
    const owner = (id) => state.territories[id].owner, uniq = (list) => [...new Set(list)], cap = (id) => D.ts[D.at[id]].capital;
    const gone = news.filter((x) => x.k === 'take' && x.e === me && owner(x.at) !== me);
    for (const p of uniq(gone.map((x) => x.p))) {
      const all = gone.filter((x) => x.p === p).map((x) => x.at), home = all.filter(cap), rest = all.filter((id) => !cap(id));
      for (const id of home) out.push({ k: 'lost', rank: 0, me: true, home: true, p, at: [id], now: owner(id) });
      if (rest.length) out.push({ k: 'lost', rank: 1 - rest.length / 100, me: true, p, at: rest, now: owner(rest[0]) });
    }
    const mine = (x) => x.p === me || x.e === me;
    for (const x of news) if (x.k === 'truce' && mine(x) && x.w === 'broken') out.push({ k: 'broken', rank: 2, me: true, p: x.p, at: [] });
    const holds = news.filter((x) => x.k === 'hold' && x.e === me && owner(x.at) === me), shells = news.filter((x) => x.k === 'shell' && x.e === me && owner(x.at) === me), dead = (list) => list.reduce((a, x) => a + x.n, 0);
    if (holds.length) out.push({ k: 'held', rank: 3, me: true, by: uniq(holds.map((x) => x.p)), at: uniq(holds.map((x) => x.at)), n: holds.length, dead: dead(holds) });
    if (shells.length) out.push({ k: 'shell', rank: 4, me: true, by: uniq(shells.map((x) => x.p)), at: uniq(shells.map((x) => x.at)), n: shells.length, dead: dead(shells) });
    for (const x of news) if (x.k === 'power' && x.p !== me) out.push(Object.assign({ k: 'power', rank: x.e === me ? 2.5 : 4.5, p: x.p, w: x.w, at: x.at ? [x.at] : [] }, x.e == null ? {} : { e: x.e, dead: x.n }, x.e === me ? { me: true } : {}));
    const caps = {};
    for (const x of news) if (x.k === 'take' && x.cap && !gone.some((y) => y.at === x.at)) caps[x.at] = caps[x.at] ? { p: x.p, e: caps[x.at].e } : { p: x.p, e: x.e };      // only from whom to whom in the end
    for (const id in caps) if (caps[id].e != null && caps[id].p !== caps[id].e) out.push({ k: 'capital', rank: 5, p: caps[id].p, e: caps[id].e, at: [id] });
    for (const x of news) if (x.k === 'out') out.push({ k: 'out', rank: 6, p: x.p, e: x.e, at: x.at ? [x.at] : [] });
    const grew = state.players.map((_, p) => ({ p, n: news.reduce((a, x) => a + (x.k !== 'take' ? 0 : (x.p === p) - (x.e === p)), 0) })).filter((x) => x.p !== me && x.n > 1).sort((a, b) => b.n - a.n)[0];
    if (grew) out.push({ k: 'grew', rank: 8, p: grew.p, n: grew.n, has: D.ts.filter((t) => owner(t.id) === grew.p).length, at: uniq(news.filter((x) => x.k === 'take' && x.p === grew.p && owner(x.at) === grew.p).map((x) => x.at)) });
    for (const x of news) if (x.k === 'truce' && x.r !== 'out' && !(x.w === 'broken' && mine(x)) && (mine(x) || x.w !== 'over')) out.push(Object.assign({ k: 'truce', rank: mine(x) ? 7 : 9, p: x.p, e: x.e, w: x.w, at: [] }, mine(x) ? { me: true } : {}, x.left ? { left: x.left } : {}, x.r ? { r: x.r } : {}));
    return out.sort((a, b) => a.rank - b.rank);
  }

  // The end of the match: { winner, how: capitals | last | points, round, points, second: the best of the others, tie: what decided between equal points, story,
  //   lead: the round after which nobody ever had as much land as the winner, or null,
  //   turning: the capital that decided it { round, at, from: who lost it }: the first one the winner took and kept while in that lead, or else the last one. Null without one }
  function ending(state) {
    if (state.phase !== 'over') return null;
    const D = prep(state.data), w = state.winner, st = state.story || null, points = state.points || pointsOf(state, D), out = { winner: w, how: state.reason, round: state.turn, points, story: st, turning: null, lead: null, tie: '' };
    const next = points.map((v, p) => [v, p]).filter((x) => x[1] !== w).sort((a, b) => b[0] - a[0])[0];
    out.second = next[1];
    if (points[w] === next[0]) {          // the same order as winOnPoints
      const a = holdings(state, D, w), b = holdings(state, D, out.second), army = (h) => h.lands.reduce((n, t) => n + state.territories[t.id].troops.reduce((m, x) => m + unitOf(D.T, x).value, 0), 0);
      out.tie = a.capitals.length !== b.capitals.length ? 'capitals' : a.lands.length !== b.lands.length ? 'land' : army(a) !== army(b) ? 'army' : 'seat';
    }
    if (!st || !st.lands.length) return out;
    let first = st.lands.length;          // from this count on, to the end, nobody had as much land as the winner
    while (first > 0 && st.lands[first - 1].every((v, p) => p === w || v < st.lands[first - 1][w])) first--;
    if (first < st.lands.length) out.lead = st.since + first - 1;      // the count at place i is taken after round since + i - 1
    const kept = st.caps.filter(([, p, , at], i) => p === w && state.territories[at].owner === w && !st.caps.slice(i + 1).some((x) => x[3] === at));
    const pick = kept.find(([t]) => out.lead != null && t >= out.lead) || kept[kept.length - 1];
    if (pick) out.turning = { round: pick[0], from: pick[2], at: pick[3] };
    return out;
  }

  // ───────────────────────── starting a game ─────────────────────────
  // board (optional) sets every territory by hand instead of dealing: { id: { owner, troops: ["INF" or {unit, hp, xp}] } }
  // The events of the first turn start are in state.opening until the first action.
  function newGame({ map, troops, rules, players, seed, board, factions }) {
    const armies = !!players && players.some((p) => p.faction);      // nobody chose an army: exactly the plain game
    if (armies) {
      for (const p of players) if (p.faction && !(factions || []).some((f) => f.id === p.faction)) fail(`There is no army "${p.faction}".`);
      troops = arm(troops, factions);
    }
    const { errors } = check({ map, troops, rules });
    if (errors.length) fail('The game data has mistakes: ' + errors.slice(0, 5).join(' '));
    if (!players || players.length < 2) fail('A game needs at least 2 players.');
    const slim = Object.assign({}, map, { territories: map.territories.map((t) => { const c = Object.assign({}, t); delete c.path; return c; }) });
    const data = JSON.parse(JSON.stringify(armies ? { map: slim, troops, rules, factions } : { map: slim, troops, rules })), set = rules.setup || {}, byPlayers = rules.turnLimitByPlayers || {};
    if (byPlayers[players.length] != null) data.rules.turnLimit = byPlayers[players.length];      // P28: before prep() reads the rules
    const D = prep(data);
    const res = Object.fromEntries(D.resources.map((k) => [k, (rules.start || {})[k] || 0]));
    seed = seed == null ? 1 : seed;
    const g = new Game({
      v: 1, data, seed, rng: hash(seed), nextId: 1, turn: 1, player: 0, phase: 'buy', buildAt: null,
      players: players.map((p) => Object.assign({ name: p.name, color: p.color, bot: p.bot, res: Object.assign({}, res), alive: true }, p.faction ? { faction: p.faction } : {})),
      territories: Object.fromEntries(D.ts.map((t) => [t.id, { owner: null, troops: [] }])), winner: null, reason: null, points: null, opening: null,
      story: newStory(players.length, 1),
    });
    const landTroops = set.landTroops || rules.startTroops || [], neutral = set.neutralTroops || landTroops;
    const deal = board || dealLand(g, players.length, set.territoriesEach == null ? 3 : set.territoriesEach,
      { home: rules.startTroops || [], land: landTroops, neutral, neutralCapital: set.neutralCapitalTroops || neutral });
    for (const { id } of D.ts) {
      const given = deal[id] || {}, t = g.touch(id);
      t.owner = given.owner == null ? null : given.owner;
      const { own } = sideOf(g.s, D, t.owner);
      t.troops = (given.troops || []).map((x) => {
        const unit = typeof x === 'string' ? own[x] || x : x.unit;
        if (D.T.at[unit] == null) fail(`Unknown unit "${unit}".`);
        const made = Object.assign(g.newTroop(unit, t.owner), typeof x === 'string' ? {} : x);
        if ('fresh' in made) made.fresh = false;   // already in place before turn 1
        return made;
      });
      if (t.troops.length > D.T.stack) fail(`${g.name(id)} has more than ${D.T.stack} troops.`);
    }
    g.s.players.forEach((pl, p) => {
      if (!holdings(g.s, D, p).lands.length) g.s.players[p] = Object.assign({}, pl, { alive: false });
      if (enoughCapitals(g, p)) fail(`${pl.name} would start with enough capitals to win.`);
    });
    const gift = (x) => (typeof x === 'number' ? Object.fromEntries(D.resources.map((k) => [k, x])) : x);   // a plain number: that much of every resource
    for (const id in D.rules.homeBoost || {}) if (has(D.at, id) && D.ts[D.at[id]].capital && g.terr(id).owner != null) g.pay(g.terr(id).owner, gift(D.rules.homeBoost[id]), 1);   // harder homes start richer
    ((D.rules.seatBoost || {})[players.length] || []).forEach((x, p) => g.pay(p, gift(x), 1));      // and so do players who start later
    while (!g.s.players[g.s.player].alive) g.s.player++;
    startTurn(g);
    g.s.opening = g.events;
    return g.done().state;
  }

  // P13. Homes are capitals as far apart as 60 random draws can find (as in economy/war.c); then players take turns
  // claiming the nearest free land. rules.startSets (P27) replaces the random draws by one of its lists. With 0 the whole map is dealt out in equal shares, and what does not divide stays neutral.
  function dealLand(g, n, each, troops) {
    const { D, roll } = g, deal = {}, all = D.ts.map((_, i) => i), capitals = all.filter((i) => D.ts[i].capital), rest = all.filter((i) => !D.ts[i].capital);
    if (capitals.length < n) fail(`The map has ${capitals.length} capitals, too few for ${n} players.`);
    if (each && (each - 1) * n > rest.length) fail(`The map is too small for ${each} territories per player.`);
    for (const i of all) deal[D.ts[i].id] = { owner: null, troops: D.ts[i].capital ? troops.neutralCapital : troops.neutral };
    const give = (i, p, list) => { deal[D.ts[i].id] = { owner: p, troops: list }; };
    const sets = (D.rules.startSets || {})[n] || [];
    let homes = null, best = -1;
    if (sets.length) homes = shuffle(roll, sets[below(roll, sets.length)].map((id) => D.at[id]));
    else for (let k = 0; k < 60; k++) {
      const draw = shuffle(roll, capitals.slice()).slice(0, n);
      let apart = 255;
      for (const a of draw) for (const b of draw) if (a !== b) apart = Math.min(apart, D.hops[a * D.n + b]);
      if (apart > best) { best = apart; homes = draw; }
    }
    if (each) {
      const free = new Set(shuffle(roll, rest));
      for (let k = 1; k < each; k++) homes.forEach((h, p) => {
        let pick = -1;
        for (const i of free) if (pick < 0 || D.hops[h * D.n + i] < D.hops[h * D.n + pick]) pick = i;
        free.delete(pick); give(pick, p, troops.land);
      });
    } else {
      for (const pile of [shuffle(roll, capitals.filter((i) => !homes.includes(i))), shuffle(roll, rest)]) {
        for (let k = 0; k < pile.length - (pile.length % n); k++) give(pile[k], k % n, troops.land);
      }
    }
    homes.forEach((h, p) => give(h, p, troops.home));
    return deal;
  }

  // ───────────────────────── what is allowed ─────────────────────────
  // P13: where this unit can be bought. A player without a capital gets one own territory: the first purchase fixes which.
  function buildSpots(s, D, p, u) {
    const own = D.ts.filter((t) => s.territories[t.id].owner === p);
    if (D.rules.build === 'any' || (D.rules.build === 'split' && u.kind === 'foot')) return own.map((t) => t.id);
    const capitals = own.filter((t) => t.capital);
    return capitals.length ? capitals.map((t) => t.id) : s.buildAt ? [s.buildAt] : own.map((t) => t.id);
  }
  const limited = (s, D, p, u) => D.rules.build !== 'any' && !(D.rules.build === 'split' && u.kind === 'foot') && !holdings(s, D, p).capitals.length;

  // Steps from one territory through the player's own land; other land can be entered but not crossed.
  function walk(s, D, from, steps, p) {
    const dist = new Map([[from, 0]]), q = [from];
    for (let k = 0; k < q.length; k++) {
      const i = q[k], d = dist.get(i);
      if (d >= steps || (k && s.territories[D.ts[i].id].owner !== p)) continue;
      for (const j of D.near[i]) if (!dist.has(j)) { dist.set(j, d + 1); q.push(j); }
    }
    return dist;
  }
  const byAir = (D, u, i, j) => u.drop > 0 && D.hops[i * D.n + j] <= u.drop;
  // Artillery and aircraft only strike from a distance; some troops cannot attack some ground (troops.terrain[x].bars).
  const barred = (T, u, land) => (T.bars[land.terrain] || []).includes(u.id);
  const canAssault = (T, u, land) => !u.range && !barred(T, u, land);
  const canHitAny = (T, u, foes) => foes.some((f) => T.hit[u.i * T.n + T.at[f.unit]] < CANNOT);

  // P12, fuelOnUse. Splits troops that could go into those the player can fuel together, and "instead": left out only
  // because the oil runs out, so each could go in place of another fuel user. For an attack, troops that can take land come first.
  const fuelled = (D, res, list, attack) => {
    if (!D.rules.fuelOnUse || !list.some((t) => unitOf(D.T, t).fuel)) return { go: list, instead: [] };
    const left = Object.assign({}, res), yes = new Set(), sort = byWorth(D.T), hold = (t) => (attack && unitOf(D.T, t).capture ? 0 : 1);
    for (const t of list.slice().sort((a, b) => hold(a) - hold(b) || sort(a, b))) {
      const { fuel } = unitOf(D.T, t);
      if (fuel && !afford(left, fuel)) continue;
      for (const k in fuel) left[k] -= fuel[k];
      yes.add(t);
    }
    return { go: list.filter((t) => yes.has(t)), instead: list.filter((t) => !yes.has(t) && afford(res, unitOf(D.T, t).fuel)) };
  };

  function legal(state) {
    const D = prep(state.data), T = D.T, p = state.player, side = sideOf(state, D, p), out = { phase: state.phase, buy: [], moves: [], trade: false, canEnd: state.phase !== 'over', truces: { offer: [], answer: [], end: [] }, powers: [] };
    const step = state.phase, marching = step === 'buy' || step === 'fortify';      // buy = build and move, war = attack, fortify = move once more
    if (step === 'buy') {
      const res = state.players[p].res;
      for (const u of T.units) if (canBuy(side, u) && afford(res, priceOf(side, u))) {
        const territories = buildSpots(state, D, p, u).filter((id) => state.territories[id].troops.length < T.stack);
        if (territories.length) out.buy.push({ unit: u.id, territories });
      }
      out.trade = !!D.bank && D.resources.length > 1 && D.resources.some((k) => res[k] >= D.bank.give);
    }
    if (step !== 'over' && D.rules.truceRounds > 0) state.players.forEach((_, q) => {
      if (q === p || !state.players[q].alive) return;
      if (offerOf(state, q, p)) out.truces.answer.push(q);
      else if (pactOf(state, p, q)) { if (step !== 'fortify' && !sum(breakLack(state, D, p))) out.truces.end.push(q); }
      else if (step === 'buy' && !offerOf(state, p, q) && !truceBar(state, D, p, q)) out.truces.offer.push(q);
    });
    if (step !== 'over' && D.rules.powerFrom > 0 && state.turn >= D.rules.powerFrom && !(state.powers && state.powers[p])) out.powers = powersNow(state);
    if (step !== 'over') {
      const res = state.players[p].res, id = (t) => t.id;
      const offer = (m, able, room) => {
        const { go, instead } = m.kind === 'move' ? { go: able, instead: [] } : fuelled(D, res, able, m.kind === 'attack');
        m.units = go.map(id); m.max = Math.min(room, go.length);
        if (m.kind === 'attack') m.needs = go.filter((t) => unitOf(T, t).capture).map(id);
        if (instead.length) m.instead = instead.map(id);
        if (go.length && (!m.needs || m.needs.length)) out.moves.push(m);
      };
      for (let i = 0; i < D.n; i++) {
        const from = D.ts[i].id, here = state.territories[from];
        if (here.owner !== p) continue;
        const ready = here.troops.filter((t) => !t.acted && !t.dry);
        if (!ready.length) continue;
        const us = ready.map((t) => unitOf(T, t)), spare = here.troops.length - side.rules.mustLeave;
        let steps = 0, far = 0, range = 0;
        for (const u of us) { steps = Math.max(steps, u.move); far = Math.max(far, u.drop); range = Math.max(range, u.range); }
        if (spare > 0) {
          const dist = walk(state, D, i, marching ? steps : 1, p);
          if (far && !marching) for (let j = 0; j < D.n; j++) if (!dist.has(j) && D.hops[i * D.n + j] <= far) dist.set(j, 255);
          for (const [j, d] of dist) {
            if (j === i) continue;
            const land = D.ts[j], to = land.id, there = state.territories[to], hostile = there.owner !== p;
            if (hostile === marching || (hostile && pactOf(state, p, there.owner))) continue;
            const room = Math.min(spare, hostile ? T.stack : T.stack - there.troops.length);
            if (room <= 0) continue;
            const empty = hostile && !there.troops.some((t) => visible(T, t));
            offer({ from, to, kind: hostile ? 'attack' : 'move', units: null, max: 0 },
              ready.filter((t, k) => (hostile ? d <= 1 || byAir(D, us[k], i, j) : us[k].move >= d) && (!hostile || canAssault(T, us[k], land)) && (!empty || holds(D, us[k], land))), room);
          }
        }
        if (range && !marching) for (let j = 0; j < D.n; j++) {
          const d = D.hops[i * D.n + j], there = state.territories[D.ts[j].id];
          if (j === i || d > range || there.owner === p || pactOf(state, p, there.owner)) continue;
          const foes = there.troops.filter((t) => visible(T, t));
          offer({ from, to: D.ts[j].id, kind: 'strike', units: null, max: 0 }, ready.filter((t, k) => us[k].range >= d && canHitAny(T, us[k], foes)), T.stack);
        }
      }
    }
    return out;
  }

  // ───────────────────────── actions ─────────────────────────
  // Checks an order to troops. Returns the chosen troops, the enemies they can see, and the options for the battle.
  function order(g, a) {
    const { s, D, T } = g, p = s.player, verb = a.type, { mustLeave } = sideOf(s, D, p).rules;
    if (verb === 'move' ? s.phase !== 'buy' && s.phase !== 'fortify' : s.phase !== 'war') g.no('act.phase', {}, verb === 'move' ? 'You can move before your attacks or after them, not in between.' : 'You can attack only in the attack step.');
    for (const id of [a.from, a.to]) if (!has(D.at, id)) g.no('unknown', {}, `There is no territory "${id}".`);
    const from = g.terr(a.from), to = g.terr(a.to), i = D.at[a.from], j = D.at[a.to], hostile = verb !== 'move', land = D.ts[j];
    if (from.owner !== p) g.no('unknown', {}, `${g.name(a.from)} is not yours.`);
    if (i === j) g.no('unknown', {}, 'Choose a different territory to go to.');
    if (hostile && to.owner === p) g.no('attack.yours', { to: a.to }, `${g.name(a.to)} is already yours.`);
    const pact = hostile && pactOf(s, p, to.owner);
    if (pact) g.no('truce.holds', { player: s.players[to.owner].name, n: pact.left }, `You have a truce with ${s.players[to.owner].name}. Rounds left: ${pact.left}. Break it first to attack.`);
    if (!hostile && to.owner !== p) g.no('move.notYours', { to: a.to }, `${g.name(a.to)} is not yours. Attack it instead.`);
    if (!Array.isArray(a.units) || !a.units.length) g.no('act.none', {}, 'Choose at least one troop.');
    if (new Set(a.units).size !== a.units.length) g.no('unknown', {}, 'The same troop was chosen twice.');
    const chosen = a.units.map((id) => from.troops.find((t) => t.id === id) || g.no('unknown', {}, `Troop ${id} is not in ${g.name(a.from)}.`));
    const foes = hostile ? to.troops.filter((t) => visible(T, t)) : [], us = chosen.map((t) => unitOf(T, t));
    chosen.forEach((t, k) => {
      if (t.dry) g.no('act.noOil', { unit: t.unit }, `This ${us[k].name} has no fuel and cannot act this turn.`);
      if (t.acted) g.no('act.used', { unit: t.unit }, `This ${us[k].name} has already acted this turn.`);
    });
    const burned = {};
    if (D.rules.fuelOnUse && verb !== 'move') for (const u of us) {
      add(burned, u.fuel);
      if (!afford(s.players[p].res, burned)) g.no('act.noOil', { unit: u.id }, `Not enough fuel for ${u.name}.`);
    }
    if (verb === 'strike') {
      const d = D.hops[i * D.n + j];
      for (const u of us) {
        if (!u.range) g.no('strike.range', {}, `${u.name} cannot strike from a distance.`);
        if (d > u.range) g.no('strike.range', {}, `${g.name(a.to)} is out of range for ${u.name}.`);
        if (!canHitAny(T, u, foes)) g.no('strike.noHit', { to: a.to }, `${u.name} sees nothing it can hit in ${g.name(a.to)}.`);
      }
      return { chosen, foes, burned, opts: { strike: d } };
    }
    const dist = walk(s, D, i, hostile ? 1 : Math.max(...us.map((u) => u.move)), p);
    for (const u of us) {
      if (hostile && u.range) g.no('attack.support', { unit: u.id }, `${u.name} does not march in. It strikes from a distance.`);
      if (hostile && barred(T, u, land)) g.no('attack.ground', { unit: u.id }, `${u.name} cannot attack ${T.terrName[land.terrain]}.`);
      if (!((dist.has(j) && dist.get(j) <= (hostile ? 1 : u.move)) || (hostile && byAir(D, u, i, j)))) g.no('act.tooFar', { to: a.to }, `${u.name} cannot reach ${g.name(a.to)} from ${g.name(a.from)}.`);
      if (!hostile || foes.length || holds(D, u, land)) continue;
      if (u.capture) g.no('attack.capitalNeeds', { unit: D.rules.capitalNeeds }, `Only ${needName(D)} can take a capital.`);
      g.no('attack.noCapture', {}, `${u.name} cannot take territory.`);
    }
    if (foes.length && !us.some((u) => u.capture)) g.no('attack.noCapture', {}, `${us[0].name} cannot take territory alone. Send a troop that can.`);   // P6
    if (from.troops.length - chosen.length < mustLeave) {   // P10
      g.no('act.leaveOne', { n: mustLeave, territory: a.from }, `At least ${mustLeave} must stay behind in ${g.name(a.from)}.`);
    }
    let opts = {};
    if (hostile && D.rules.seaRoll) {     // P14: only for troops whose last step has to be over water
      const dry = (u) => D.land[j].some((k) => dist.has(k) && dist.get(k) < u.move && s.territories[D.ts[k].id].owner === p);
      opts = { atkRoll: us.map((u) => (byAir(D, u, i, j) || dry(u) ? 0 : D.rules.seaRoll)) };
    }
    return { chosen, foes, burned, opts };
  }

  // Pays for an order that has passed every check. "burned" is empty unless rules.fuelOnUse.
  function burn(g, a, burned) {
    if (!sum(burned)) return;
    g.pay(g.s.player, burned, -1);
    const troops = a.units.filter((id) => unitOf(g.T, g.terr(a.from).troops.find((t) => t.id === id)).fuel);
    g.events.push({ type: 'fuel', player: g.s.player, at: a.from, troops, burned, total: g.s.players[g.s.player].res });
  }

  function battle(g, a, chosen, foes, opts) {
    const to = g.terr(a.to), terrain = g.D.ts[g.D.at[a.to]].terrain, f = fight(chosen, foes, terrain, g.s.data.troops, g.roll, opts);
    g.events.push({ type: 'battle', kind: a.type, player: g.s.player, enemy: to.owner, from: a.from, to: a.to, terrain,
      attackers: chosen, defenders: foes, winner: f.winner, outcome: f.outcome });
    f.rounds.forEach((r, i) => g.events.push(Object.assign({ type: 'round', at: a.to, round: i + 1 }, r)));
    return f;
  }
  // Deaths, hidden troops seen, experience and promotions after a battle. Returns the survivors.
  function aftermath(g, after, kills, player, at, won) {
    const T = g.T, left = [];
    for (let t of after) {
      const u = unitOf(T, t);
      if (u.hidden && !t.seen) { t = Object.assign({}, t, { seen: true }); g.events.push({ type: 'reveal', player, at, troop: t.id, unit: t.unit }); }
      if (t.hp <= 0) { g.events.push({ type: 'death', player, at, troop: t.id, unit: t.unit, reason: 'battle' }); continue; }
      const xp = (t.xp || 0) + (won ? T.xpWin : 0) + (kills[t.id] || 0) * T.xpKill;
      if (xp !== t.xp) {
        const r0 = rankOf(T, t.xp || 0), r1 = rankOf(T, xp), hp = t.hp + (T.ranks[r1].hp || 0) - (T.ranks[r0].hp || 0);
        t = Object.assign({}, t, { xp, hp });
        if (r1 > r0) g.events.push({ type: 'promotion', player, at, troop: t.id, unit: t.unit, rank: r1, name: T.ranks[r1].name, hp });
      }
      left.push(t);
    }
    return left;
  }
  // Beaten defenders go to neighbouring land of the same owner, the emptiest first; whoever finds no room is lost (P7).
  function flee(g, troops, at, owner) {
    const { D, T } = g, open = D.near[D.at[at]].map((j) => D.ts[j].id).filter((id) => g.terr(id).owner === owner)
      .map((id) => ({ id, free: T.stack - g.terr(id).troops.length })).filter((x) => x.free > 0).sort((x, y) => y.free - x.free);
    troops = troops.slice().sort(byWorth(T));
    for (const x of open) {
      const go = troops.splice(0, x.free);
      if (!go.length) return;
      g.touch(x.id).troops.push(...go.map((t) => g.moved(t, false)));
      g.events.push({ type: 'retreat', side: 'def', player: owner, from: at, to: x.id, troops: go.map((t) => t.id), reason: 'gave ground' });
    }
    for (const t of troops) g.events.push({ type: 'death', player: owner, at, troop: t.id, unit: t.unit, reason: 'nowhere to go' });
  }

  const ACTIONS = {
    buy(g, a) {
      const { s, D, T } = g, p = s.player, u = T.units[T.at[a.unit]], side = sideOf(s, D, p), cost = u && priceOf(side, u);
      if (s.phase !== 'buy') g.no('buy.phase', {}, 'You can buy only in the buying phase.');
      if (!u) g.no('unknown', {}, `There is no troop called "${a.unit}".`);
      if (!canBuy(side, u)) g.no('unknown', {}, `Your army has no ${u.name}.`);
      if (!has(D.at, a.at)) g.no('unknown', {}, `There is no territory "${a.at}".`);
      if (g.terr(a.at).owner !== p) g.no('buy.notYours', { territory: a.at }, `${g.name(a.at)} is not yours.`);
      if (!buildSpots(s, D, p, u).includes(a.at)) {
        if (limited(s, D, p, u)) g.no('buy.oneLand', { territory: s.buildAt }, `Without a capital you can build only in ${g.name(s.buildAt)} this turn.`);
        g.no('buy.capitalOnly', { unit: u.id }, `${u.name} cannot be built in ${g.name(a.at)}, only in a capital of yours.`);
      }
      if (g.terr(a.at).troops.length >= T.stack) g.no('buy.full', { territory: a.at, max: T.stack }, `${g.name(a.at)} is full (${T.stack} troops).`);
      if (!afford(s.players[p].res, cost)) {
        const missing = {};
        for (const k in cost) if (cost[k] > s.players[p].res[k]) missing[k] = cost[k] - s.players[p].res[k];
        g.no('buy.cost', { missing }, `You cannot afford ${u.name}.`);
      }
      if (limited(s, D, p, u)) s.buildAt = a.at;
      g.pay(p, cost, -1);
      const troop = g.newTroop(a.unit, p);
      if (!D.rules.freshActs) troop.acted = true;
      g.touch(a.at).troops.push(troop);
      g.events.push({ type: 'buy', player: p, at: a.at, troop, cost, hidden: u.hidden });
    },
    trade(g, a) {
      const { s, D } = g, p = s.player, b = D.bank;
      if (s.phase !== 'buy') g.no('trade.phase', {}, 'You can trade only in the buying phase.');
      if (!b) g.no('unknown', {}, 'There is no bank in this game.');
      for (const k of [a.give, a.get]) if (!D.resources.includes(k)) g.no('unknown', {}, `There is no resource called "${k}".`);
      if (a.give === a.get) g.no('trade.same', {}, 'Choose two different resources.');
      const have = s.players[p].res[a.give];
      if (have < b.give) g.no('trade.short', { need: b.give, resource: a.give, have }, `The bank wants ${b.give} ${a.give} for ${b.get} ${a.get}.`);
      const gave = { [a.give]: b.give }, got = { [a.get]: b.get };
      g.pay(p, gave, -1); g.pay(p, got, 1);
      g.events.push({ type: 'trade', player: p, gave, got });
    },
    move(g, a) {
      const { chosen, burned } = order(g, a), room = g.T.stack - g.terr(a.to).troops.length;
      if (room <= 0) g.no('move.full', { to: a.to }, `${g.name(a.to)} is full.`);
      if (chosen.length > room) g.no('move.room', { to: a.to, n: room }, `${g.name(a.to)} has room for only ${room} more.`);
      burn(g, a, burned);
      const from = g.touch(a.from), to = g.touch(a.to);
      from.troops = from.troops.filter((t) => !a.units.includes(t.id));
      to.troops.push(...chosen.map((t) => g.moved(t, true)));
      g.events.push({ type: 'move', player: g.s.player, from: a.from, to: a.to, troops: a.units.slice(), hidden: chosen.every((t) => !visible(g.T, t)) });
    },
    strike(g, a) {
      const { chosen, foes, burned, opts } = order(g, a);
      burn(g, a, burned);
      const f = battle(g, a, chosen, foes, opts), foe = g.terr(a.to).owner;
      noOffersAfter(g, g.s.player, foe);
      const mine = new Map(aftermath(g, f.attackers, f.kills, g.s.player, a.from, false).map((t) => [t.id, g.moved(t, true)]));
      const theirs = new Map(aftermath(g, f.defenders, f.kills, foe, a.to, false).map((t) => [t.id, t]));
      const settle = (at, fought, now) => { const t = g.touch(at); t.troops = t.troops.filter((x) => !fought.includes(x) || now.has(x.id)).map((x) => now.get(x.id) || x); };
      settle(a.from, chosen, mine); settle(a.to, foes, theirs);
    },
    attack(g, a) {
      const { s, D, T } = g, p = s.player, { chosen, burned, opts } = order(g, a), land = D.ts[D.at[a.to]], foes = g.terr(a.to).troops, foe = g.terr(a.to).owner;
      let team = chosen, back = null;     // foes includes troops the attacker could not see
      burn(g, a, burned);
      noOffersAfter(g, p, foe);
      if (foes.length) {
        const f = battle(g, a, chosen, foes, opts), won = f.winner === 'atk';
        team = aftermath(g, f.attackers, f.kills, p, a.to, won);
        const rest = aftermath(g, f.defenders, f.kills, foe, a.to, !won);
        g.touch(a.to).troops = won ? [] : rest;
        if (won) flee(g, rest, a.to, foe);
        else back = f.outcome === 'held' ? 'could not break through' : 'beaten back';
        if (won && !team.some((t) => holds(D, unitOf(T, t), land))) back = `no ${needName(D)} left to take the capital`;
      }
      const from = g.touch(a.from);
      from.troops = from.troops.filter((t) => !a.units.includes(t.id));
      team = team.map((t) => g.moved(t, false));      // the same army may attack again
      if (back) {
        from.troops.push(...team);
        if (team.length) g.events.push({ type: 'retreat', side: 'atk', player: p, from: a.to, to: a.from, troops: team.map((t) => t.id), reason: back });
        return;
      }
      const to = g.touch(a.to), whole = D.continents.find((c) => c.id === land.continent), allOf = (q) => whole.members.every((id) => g.terr(id).owner === q);
      const broke = foe != null && allOf(foe) ? whole.id : null;
      to.owner = p; to.troops = team;
      g.events.push({ type: 'capture', player: p, from: a.from, at: a.to, enemy: foe, troops: team.map((t) => t.id), capital: !!land.capital,
        continent: allOf(p) ? whole.id : null, broke });
      if (foe != null && !D.ts.some((t) => g.terr(t.id).owner === foe)) {
        s.players[foe] = Object.assign({}, s.players[foe], { alive: false });
        g.events.push({ type: 'elimination', player: foe, by: p });
      }
      if (s.players.filter((x) => x.alive).length === 1) win(g, p, 'last');
      else if (!D.rules.holdCapitals && enoughCapitals(g, p)) win(g, p, 'capitals');
      else if (s.truces) checkTruces(g);
    },
    // Truces. "who" is the other player's number.
    truceOffer(g, a) {
      const { s, D } = g, { p, q, no } = rival(g, a), name = s.players[q].name, bar = truceBar(s, D, p, q);
      if (bar) no(bar[0], bar[1]);
      if (s.phase !== 'buy') no('phase', 'You can offer a truce only in step 1, Build and move.');
      if (pactOf(s, p, q)) no('already', `You already have a truce with ${name}.`);
      if (offerOf(s, p, q)) no('open', `${name} has not answered your offer yet.`);
      if (offerOf(s, q, p)) no('theirs', `${name} has offered you a truce. Answer that one.`);
      setTruces(g, { offers: (s.truces || NO_TRUCES).offers.concat({ from: p, to: q }) });
      tellTruce(g, 'offer', p, q);
    },
    truceAccept(g, a) {
      const { p, q } = answered(g, a), left = g.D.rules.truceRounds;
      setTruces(g, { pacts: g.s.truces.pacts.concat({ a: q, b: p, left }) });
      tellTruce(g, 'accept', p, q, { left });
    },
    truceRefuse(g, a) {
      const { p, q } = answered(g, a);
      tellTruce(g, 'refuse', p, q);
    },
    truceBreak(g, a) {
      const { s, D } = g, { p, q, no } = rival(g, a), pact = pactOf(s, p, q), paid = breakPrice(D), lack = breakLack(s, D, p);
      if (!pact) no('none', `You have no truce with ${s.players[q].name}.`);
      if (s.phase === 'fortify') no('late', 'Your attacks are over this turn. You can break the truce on your next turn.');
      if (sum(lack)) {
        const missing = Object.keys(lack).map((k) => `${lack[k]} ${k}`).join(', ');
        g.no('truce.price', { n: D.rules.trucePrice, missing }, `Breaking a truce costs ${D.rules.trucePrice} of each resource. You are missing ${missing}.`);
      }
      g.pay(p, paid, -1); g.pay(q, paid, 1);
      setTruces(g, { pacts: s.truces.pacts.filter((x) => x !== pact), broke: Object.assign({}, s.truces.broke, { [p]: s.turn }) });
      tellTruce(g, 'broken', p, q, { paid });
    },
    // A commander power: "id" of rules.powers, and "at" the land it is used on, if it needs one.
    power(g, a) {
      const { s, D } = g, p = s.player, w = powerOpen(g, a.id), kind = POWERS[w.does], e = { type: 'power', power: w.id, player: p };
      if (kind.land) { if (!has(D.at, a.at)) g.no('unknown', {}, `There is no territory "${a.at}".`); kind.land(g, w, a.at); e.at = a.at; }
      if (kind.attack && s.phase === 'buy') ACTIONS.next(g);
      s.powers = Object.assign({}, s.powers, { [p]: Object.assign({ id: w.id, turn: s.turn }, kind.land ? { at: a.at } : {}) });
      g.events.push(e);
      g.events.push(...(kind.use(g, w, a.at, e) || []));
    },
    // buy (build and move) -> war (attack as often as you like) -> fortify (move once more) -> next player
    next(g) {
      const { s, D } = g, p = s.player;
      if (s.phase === 'fortify') { endTurn(g); return; }
      s.phase = s.phase === 'buy' ? 'war' : 'fortify';
      for (const t of D.ts) if (g.terr(t.id).owner === p) g.terr(t.id).troops.forEach((x, i) => { if (x.acted) g.edit(t.id, i, { acted: false }); });
      g.events.push({ type: 'phase', phase: s.phase, player: p });
    },
  };

  function apply(state, action) {
    const g = new Game(state);
    if (state.phase === 'over') g.no('matchOver', {}, 'The game is over.');
    if (!action || !has(ACTIONS, action.type)) g.no('unknown', {}, `Unknown action "${action && action.type}".`);
    ACTIONS[action.type](g, action);
    return g.done();
  }

  // ───────────────────────── helpers for the UI and the bots ─────────────────────────
  // Win chance of an attack or strike action in this position: visible defenders only, with every modifier that would count.
  function forecast(state, action, n, seed) {
    const { chosen, foes, opts } = order(new Game(state), action), D = prep(state.data);
    return odds(chosen, foes, D.ts[D.at[action.to]].terrain, state.data.troops, n, Object.assign({ seed }, opts));
  }
  // The same position with a different future: without this a searching bot would see the real dice in advance.
  const reseed = (state, seed) => Object.assign({}, state, { rng: hash(seed) });
  // What one player may know: other players' hidden troops and offers of a truce removed, and the dice reseeded.
  function view(state, player) {
    const T = prep(state.data).T, s = reseed(state, 'view' + state.rng);
    s.seed = null;
    if (s.truces) s.truces = Object.assign({}, s.truces, { offers: s.truces.offers.filter((o) => o.from === player || o.to === player) });   // offers are between two players
    if (T.units.some((u) => u.hidden)) {
      s.territories = Object.assign({}, s.territories);
      for (const id in s.territories) {
        const t = s.territories[id];
        if (t.owner !== player && t.troops.some((x) => !visible(T, x))) s.territories[id] = { owner: t.owner, troops: t.troops.filter((x) => visible(T, x)) };
      }
    }
    return s;
  }
  const replay = (start, actions) => actions.reduce((s, a) => apply(s, a).state, newGame(start));

  return {
    newGame, legal, apply, fight, odds, unsupported, arm,
    recap, ending,
    check, forecast, view, reseed, replay, rng, specials: SPECIALS,
    income: (state, player) => incomeOf(state, prep(state.data), player),
    side: (state, player) => sideOf(state, prep(state.data), player),
    points: (state) => pointsOf(state, prep(state.data)),
    maxHp: (troop, troops) => maxHpOf(prepTroops(troops), troop),
    rank: (troop, troops) => { const T = prepTroops(troops); return T.ranks[rankOf(T, troop.xp || 0)]; },
  };
});

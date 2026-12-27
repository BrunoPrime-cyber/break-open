'use strict';
// node test.js - the server with scripted phones over real connections.
const { createApp } = require('./server/app.js'), Net = require('./public/client-net.js'), Engine = require('./public/engine.js'), Bots = require('./public/bots.js');
let ok = 0, bad = 0; const t = (name, v) => { v ? ok++ : (bad++, console.log('FAILED', name)); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000) => { const e = Date.now() + ms; while (Date.now() < e) { const v = f(); if (v) return v; await wait(5); } return null; };
const quick = { quickMs: 0, fightMs: 0, watchMs: 0, restoreMs: 400, perSeat: 1e6, log: (...a) => console.log('LOG', ...a) }, KEY = 'test key';
const vm = require('vm'), DATA = JSON.parse(vm.runInNewContext(require('fs').readFileSync(__dirname + '/public/data.js', 'utf8') + '\nJSON.stringify(DATA)'));
let raw = '';
function phone(url) {
  const box = {}, storage = { getItem: (k) => box[k] || null, setItem: (k, v) => { box[k] = v; }, removeItem: (k) => { delete box[k]; } }, p = { v: null, st: null, box, storage };
  p.net = Net.create({ url, storage, onView: (v) => { p.v = v; raw = JSON.stringify(v); p.check && p.check(v); }, onStatus: (s) => { p.st = s.state; } }); return p;
}
const full = (v) => { const g = v.game, m = DATA[g.map]; return { ...g.state, rng: 1, data: { map: { ...m, territories: m.territories.map((x) => ({ ...x, capital: g.homes.includes(x.id) })) }, troops: Engine.arm(DATA.troops, DATA.factions), factions: DATA.factions, rules: { ...DATA.rules, capitalsToWin: g.homes.length } } }; };
// the three armies: choosing one online, and what they do to the rules
async function armies(url) {
  const F = DATA.factions, [A, B, C] = F.map((f) => f.id), a = phone(url), b = phone(url), bad = phone(url);
  t('a wrong army is refused when a room is made', (await fails(() => bad.net.newRoom('X', {}, 'nobody'))) === 'err.online.badMessage');
  await a.net.newRoom('A', { seats: 5 }, C); await until(() => a.v); await b.net.join(a.v.room.code, 'B'); await until(() => b.v && a.v.room.seats.length === 2); const of = (v) => v.room.seats.map((s) => s.faction).join();
  t('the chosen army arrives, and who did not choose has one', of(a.v) === [C, A].join());
  await b.net.room('faction', { faction: B }); t('everyone sees a new choice', await until(() => of(a.v) === [C, B].join() && of(b.v) === [C, B].join())); await b.net.room('faction', { faction: C }); t('two may pick the same', await until(() => of(a.v) === [C, C].join()));
  for (const x of ['nobody', '__proto__', 3, null, undefined, [A]]) t('refused army ' + JSON.stringify(x), (await fails(() => b.net.room('faction', { faction: x }))) === 'err.online.badMessage'); t('the choice stays', of(b.v) === [C, C].join());
  await a.net.room('start'); await until(() => a.v.game && b.v.game); const P = a.v.game.state.players; t('the match has the chosen armies', P[a.v.me.player].faction === C && P[b.v.me.player].faction === C && P.every((p) => F.some((f) => f.id === p.faction)));
  t('no change during a match', (await fails(() => a.net.room('faction', { faction: A }))) === 'err.online.running'); a.net.close(); b.net.close();
  // the rules alone
  const homes = ['wells', 'frozen', 'honey'], game = (more, picks = []) => Engine.newGame({ map: { ...DATA.realm, territories: DATA.realm.territories.map((x) => ({ ...x, capital: homes.includes(x.id) })) }, troops: DATA.troops, rules: { ...DATA.rules, capitalsToWin: 3, homeBoost: {} }, seed: 'armies', players: [0, 1, 2].map((i) => ({ name: 'P' + i, color: '#000', bot: true, ...(picks[i] ? { faction: picks[i] } : {}) })), ...more });
  const chance = (s0) => { const r = Engine.rng('dice'), of = (l) => l[Math.floor(r() * l.length)]; let s = s0; for (let i = 0; i < 900 && s.phase !== 'over'; i++) { const l = Engine.legal(s), q = r(), m = l.moves.length && of(l.moves), b = l.buy.length && of(l.buy); s = Engine.apply(s, b && q < .5 ? { type: 'buy', unit: b.unit, at: of(b.territories) } : m && q < .85 ? { type: m.kind, from: m.from, to: m.to, units: (m.needs || m.units).slice(0, m.max) } : { type: 'next' }).state; } return s; };
  const print = (s) => require('crypto').createHash('sha256').update(JSON.stringify([s.territories, s.players.map((p) => p.res), s.rng, s.turn, s.player, s.phase, s.winner])).digest('hex').slice(0, 16);
  t('without armies the game is what it was', print(chance(game())) === '2283c857abc0fb27' && JSON.stringify(game()) === JSON.stringify(game({ factions: F })) && !JSON.stringify(game()).includes('faction'));
  t('a wrong army cannot start', /no army/.test(await fails(() => game({ factions: F }, ['nobody']))));
  let s = game({ factions: F }, [A, B, C]); const own = F.map((f) => f.troop);
  t('starting troops are the army’s own', own.every((u, i) => homes.some((h) => s.territories[h].owner === i && !s.territories[h].troops.some((x) => x.unit === u.base))));
  s = { ...s, players: s.players.map((p) => ({ ...p, res: { food: 20, steel: 20, oil: 20, money: 20 } })) };
  own.forEach((u, i) => { const l = Engine.legal({ ...s, player: i, phase: 'buy' }).buy.map((x) => x.unit); t(F[i].name + ' buys six kinds, one its own', l.length === 6 && l.includes(u.id) && !l.includes(u.base)); });
  const at = Object.keys(s.territories).find((id) => s.territories[id].owner === 0 && s.territories[id].troops.length < 6); t('nobody else’s troop can be bought', (await fails(() => Engine.apply(s, { type: 'buy', unit: own[1].id, at }))) !== '' && (await fails(() => Engine.apply(s, { type: 'buy', unit: own[0].base, at }))) !== '' && (await fails(() => Engine.apply(s, { type: 'buy', unit: own[0].id, at }))) === '');
  s = game({ factions: F }, [A, B, C]); const got = {}; for (let i = 0; i < 9000 && s.phase !== 'over'; i++) { const r = Engine.apply(s, Bots.next(s, { level: 'normal', style: Bots.styles[s.player], seed: 5 })); s = r.state; for (const e of r.events) if (e.type === 'buy') got[e.troop.unit] = 1; }
  t(`all three armies in one match, to the end (round ${s.turn}, bots bought ${Object.keys(got).join(' ')})`, s.phase === 'over' && own.some((u) => got[u.id]));
}
const mine = (p) => p.v.game && p.v.room.status === 'playing' && p.v.game.waiting.includes(p.v.me.player) && !p.v.game.botFinishing;
const fails = async (work) => { try { await work(); return ''; } catch (e) { return e.code || String(e); } };
(async () => {
  let app = createApp({ settings: quick, saveKey: KEY, ...null }), port = await app.start(0, '127.0.0.1'), url = `http://127.0.0.1:${port}`;
  // every size and both maps: matches with people who play like bots, to the end
  for (const map of ['realm', 'world']) for (const seats of [2, 3, 4, 5]) {
    const a = phone(url), b = phone(url); await a.net.newRoom('A', { map, seats, botLevel: 'easy' }); await until(() => a.v); await b.net.join(a.v.room.code, 'B'); await until(() => a.v.room.seats.length === 2);
    let leak = 0; for (const p of [a, b]) p.check = (v) => { if (!v.game) return; const s = v.game.state; if (s.rng !== undefined || s.seed !== undefined || s.data !== undefined) leak++; s.players.forEach((q, i) => { if (i !== v.me.player && Object.keys(q.res || {}).length) leak++; }); if ((v.events || []).some((e) => ['income', 'trade', 'upkeep'].includes(e.type) && e.player !== v.me.player)) leak++; };
    await a.net.room('start'); await until(() => a.v.game && b.v.game); const caps = a.v.game.homes; t(`${map} ${seats}: one capital each`, caps.length === seats && new Set(caps).size === seats && caps.every((h, i) => a.v.game.state.territories[h].owner === i));
    if (seats === 3 && map === 'realm') {
      const me = await until(() => [a, b].find(mine)), other = me === a ? b : a, s = full(me.v), buy = Engine.legal(s).buy[0], item = { unit: buy.unit, at: buy.territories[0] };
      t('not your turn', (await fails(() => other.net.send({ type: 'end' }))) === 'err.online.yourTurn');
      for (const x of [{ type: 'hack' }, { type: 'buy', unit: '__proto__', at: item.at }, { type: 'buyMany', items: [] }, { type: 'buyMany', items: [null] }, { type: 'attack', from: item.at, to: item.at, units: [] }, null, 'x']) t('refused ' + JSON.stringify(x), (await fails(() => me.net.send(x))) === 'err.online.badMessage');
      const res = JSON.stringify(me.v.game.state.players[me.v.me.player].res); await me.net.send({ type: 'buyMany', items: [item] }); await until(() => JSON.stringify(me.v.game.state.players[me.v.me.player].res) !== res); await me.net.send({ type: 'undo' }); t('undo', await until(() => JSON.stringify(me.v.game.state.players[me.v.me.player].res) === res)); t('undo only once', (await fails(() => me.net.send({ type: 'undo' }))) === 'err.online.noUndo');
      t('too expensive is refused whole', (await fails(() => me.net.send({ type: 'buyMany', items: Array(30).fill(item) }))).startsWith('err.buy') && JSON.stringify(me.v.game.state.players[me.v.me.player].res) === res);
      t('third person cannot walk in', (await fails(() => phone(url).net.join(a.v.room.code, 'C'))) === 'err.online.started'); t('only the host starts', (await fails(() => other.net.room(other === a ? 'free' : 'start'))) !== '');
      await me.net.send({ type: 'fortify' }); t('step 3', await until(() => me.v.game.state.phase === 'fortify')); await me.net.send({ type: 'end' }); t('turn passes', await until(() => !mine(me)));
    }
    const end = Date.now() + 60000; let turns = 0;
    while (a.v.room.status === 'playing' && Date.now() < end) { const p = [a, b].find(mine); if (!p) { await wait(1); continue; } const v0 = p.v.v, s = full(p.v); let x = Bots.next(s, { level: 'normal', style: 'capital', seed: 4 }); if (x.type === 'next') x = s.phase === 'fortify' ? { type: 'end' } : { type: 'next' }; const e = await fails(() => p.net.send(x)); if (e) { t('a legal move was refused: ' + e + JSON.stringify(x), false); break; } await until(() => p.v.v > v0); turns++; }
    t(`${map} ${seats}: match ends (${a.v.game.state.turn} rounds, ${turns} orders, ${a.v.game.state.reason})`, a.v.room.status === 'over'); t('nothing secret was sent', leak === 0); t('both see the same end', await until(() => b.v.game.state.winner === a.v.game.state.winner));
    a.net.close(); b.net.close();
  }
  // the clock: a bot finishes for someone who does nothing
  { const slow = createApp({ settings: { ...quick, minTurn: 0 }, saveKey: KEY }), u = `http://127.0.0.1:${await slow.start(0, '127.0.0.1')}`, a = phone(u); await a.net.newRoom('A', { seats: 2, turnSecs: 1 }); await until(() => a.v); await a.net.room('start'); const me = await until(() => a.v.game && mine(a) && a.v.game.state.turn, 9000); t('time runs out: a bot finishes the turn and play goes on', await until(() => a.v.game.state.turn > me, 6000)); a.net.close(); await slow.stop(); }
  // the server restarts in the middle: the phones bring the match back
  { const a = phone(url), b = phone(url); await a.net.newRoom('A', { seats: 3 }); await until(() => a.v); await b.net.join(a.v.room.code, 'B'); await until(() => a.v.room.seats.length === 2); await a.net.room('start'); const me = await until(() => [a, b].find((p) => p.v.game && mine(p))); await me.net.send({ type: 'fortify' }); await until(() => me.v.game.state.phase === 'fortify'); await wait(200); const was = JSON.stringify(me.v.game.state.territories), homes = me.v.game.homes.join(), code = me.v.room.code;
    await app.stop(); await wait(300); app = createApp({ settings: quick, saveKey: KEY }); await app.start(port, '127.0.0.1'); const v0 = me.v; await until(() => me.v !== v0 && me.st === 'online' && !me.v.game.paused, 20000); t('match is back after a restart', me.v.room.code === code && JSON.stringify(me.v.game.state.territories) === was && me.v.game.homes.join() === homes && me.v.game.state.phase === 'fortify');
    await me.net.send({ type: 'end' }); t('and goes on', await until(() => !mine(me))); a.net.close(); b.net.close(); }
  await armies(url);
  t('no other file can be read', (await Promise.all(['/server/app.js', '/../server/app.js', '/%2e%2e/test.js', '/constructor'].map((p) => fetch(url + p).then((r) => r.status)))).every((s) => s === 404));
  await app.stop(); console.log(`${ok} checks passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

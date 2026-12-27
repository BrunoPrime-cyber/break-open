'use strict';
// Break Open online. Without dependencies: static page, JSON messages in, one event stream out per phone.
// Run it with: node server/app.js
// It is the only place that runs the engine on the true state. Turns live in turns.js, secrecy in view.js.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const turns = require('./turns.js');
const makeView = require('./view.js');

const vm = require('vm');
const PUBLIC = path.join(__dirname, '..', 'public');
const COLORS = ['#1F55A5', '#C2402A', '#E3AE2B', '#B77BB0', '#33393D'];     // the same five as WarUI.PALETTE
const BOT_NAMES = ['Osk', 'Verra', 'Dunmore', 'Ilse', 'Tarn'];
const FILES = { '/': 'index.html', '/index.html': 'index.html' };
for (const f of ['style.css', 'data.js', 'icons.js', 'engine.js', 'bots.js', 'sound.js', 'feel.js', 'ui.js', 'client-net.js', 'online.js']) FILES['/' + f] = f;
for (const f of ['index.html', 'style.css', 'engine.js', 'game.js']) FILES['/new/' + f] = 'new/' + f;     // the version where everyone plays at the same time
FILES['/new/'] = 'new/index.html';
const RESOURCES = ['food', 'steel', 'oil', 'money'];
const MAX_BODY = 4 * 1024;
const MAX_SAVE = 128 * 1024;
const MAX_SEATS = 5;
const TOKEN = /^[0-9a-f]{32,64}$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const TEXT = require('./strings.json');

// Something a phone may not do. `key` is a line of TEXT; the engine's own refusals pass their code and params through.
class Refused extends Error {
  constructor(key, status = 400, params = {}, detail = '') {
    const code = key.startsWith('err.') ? key : `err.online.${key}`;
    super(detail || (TEXT[code] || code).replace(/\{(\w+)\}/g, (_, k) => params[k]));
    Object.assign(this, { status, code, params });
  }
}
const ofEngine = (e) => new Refused(e.code || 'err.unknown', 400, e.params || {}, e.message);

// The server plays with exactly the files the phones get.
function loadGame() {
  const read = (f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8');
  const data = JSON.parse(vm.runInNewContext(`${read('data.js')}\nJSON.stringify(DATA)`));
  const version = sha(Object.values(FILES).map(read).join('\n'));
  return { engine: require(path.join(PUBLIC, 'engine.js')), bots: require(path.join(PUBLIC, 'bots.js')), data, version };
}

// The key that seals saves. Set SAVE_KEY on a host whose disk is wiped (Render); elsewhere a file next to the server does.
function saveKey() {
  if (process.env.SAVE_KEY) return process.env.SAVE_KEY;
  if (process.env.RENDER_SERVICE_ID) return `break-open/${process.env.RENDER_SERVICE_ID}`; // stays the same across restarts; set SAVE_KEY for a real secret
  const file = path.join(__dirname, 'save.key');
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    const k = crypto.randomBytes(32).toString('hex');
    try {
      fs.writeFileSync(file, k, { mode: 0o600 });
    } catch (e2) {
      console.error('No SAVE_KEY and no writable disk: matches will not survive a restart');
    }
    return k;
  }
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function cleanName(x, fallback) {
  const n = Array.from(String(typeof x === 'string' ? x : '').replace(/[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2060-\u206f\ufeff\u115f\u1160\u3164\uffa0<>]/g, '').replace(/\p{Cs}/gu, '').trim()); // \p{Cs}: half an emoji, cut off by the name field
  const name = n.slice(0, 16).join('').trim();
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) ? name : fallback;
}

function createApp(opts = {}) {
  const { engine, bots, data, version = '' } = opts.engine ? opts : loadGame();
  const set = Object.assign({
    quickMs: 60, fightMs: 1100, // pause after a bot's quiet step, and after a fight so that people can follow it
    minTurn: 30, maxTurn: 900, // seconds the host may choose
    maxRooms: 200, roomsPerAddress: 20, wrongCodes: 30, perSeat: 240, linesPerSeat: 20, // messages and new lines in 10 seconds
    maxStreams: 600, watchMs: 5e3,
    emptyMs: 60e3, // nobody connected: may go when the server is full
    idleMs: 2 * 3600e3, // nobody connected
    staleMs: 6 * 3600e3, // connected, but nobody did anything
    hostAwayMs: 60e3, lostMs: 10e3, silentMs: 90e3, pingMs: 15e3, sweepMs: 5e3,
    restoreMs: 8e3, saveDays: 7, maxBotSteps: 140,
    log: (...a) => console.error(...a),
  }, opts.settings);
  const view = makeView(engine);
  if (bots.use) bots.use(engine);
  const styles = bots.styles || [undefined];
  const bot = (state, level, seed, own) => bots.next(state, { level, seed, truces: own, powers: own, style: styles[seed % styles.length] });
  const key = crypto.createHash('sha256').update(opts.saveKey || saveKey()).digest();
  const dataId = sha(version).slice(0, 12); // a page with another id is out of date and reloads itself
  const known = {
    land: new Set([...data.realm.territories, ...data.world.territories].map((t) => t.id)),
    unit: new Set(engine.arm(data.troops, data.factions).units.map((u) => u.id)),
    faction: new Set(data.factions.map((f) => f.id)),
    power: new Set((data.rules.powers || []).map((w) => w.id)),
  };
  const rooms = new Map();
  let closing = false;

  // ---- rooms and seats ------------------------------------------------------

  function newRoom(code) {
    const room = {
      code, status: 'lobby', settings: { map: 'realm', seats: 4, turnSecs: 180, botLevel: 'easy' }, homes: [], undo: null, seats: [], hostId: null, state: null, matchNo: 0, v: 0,
      touched: Date.now(), emptySince: Date.now(), holdUntil: 0, savedAt: 0, botTimer: null, botSeed: crypto.randomInt(2 ** 31), handed: new Map(), fault: null,
      restoredAt: 0, heard: new Set(), // brought back from a save: when, and which phones have handed in theirs
    };
    room.clock = new turns.Clock((k) => guard(room, () => timeUp(room, k)));
    rooms.set(code, room);
    return room;
  }

  // A full server lets go of the room that has been empty the longest. Nothing is lost: the phones hold the save and bring it back.
  function makePlace() {
    if (rooms.size < set.maxRooms) return;
    const empty = [...rooms.values()].filter((r) => !connected(r) && Date.now() - r.emptySince > set.emptyMs).sort((a, b) => a.emptySince - b.emptySince)[0];
    if (!empty) throw new Refused('busy', 409);
    closeRoom(empty, 'gone');
  }

  function newCode() {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    for (let i = 0; i < 500; i++) {
      let c = '';
      for (let j = 0; j < 4; j++) c += letters[crypto.randomInt(letters.length)];
      if (!rooms.has(c)) return c;
    }
    throw new Refused('busy', 409);
  }

  // `hash` is the fingerprint of the phone's own secret token. The token itself is never stored and never sent by the server.
  // Someone who has not chosen gets an army nobody in the room has; bots take one that the fewest have, so a match shows them all.
  function anArmy(room, hash) {
    const had = (f) => room.seats.filter((s) => s.faction === f.id).length, few = Math.min(...data.factions.map(had)), free = data.factions.filter((f) => had(f) === few), from = hash !== null && !few ? free.slice(0, 1) : free;
    return from[crypto.randomInt(from.length)].id;
  }

  function newSeat(room, name, hash, faction) {
    const taken = new Set(room.seats.map((s) => s.name));
    let n = name;
    for (let i = 2; taken.has(n); i++) n = `${name} ${i}`;
    const seat = {
      id: crypto.randomBytes(4).toString('hex'), name: n, color: COLORS.find((c) => !room.seats.some((s) => s.color === c)), faction: faction === undefined ? anArmy(room, hash) : oneOf(faction, known.faction),
      hash, other: null, player: -1, stream: null, goneAt: Date.now(), away: false, open: false, done: new Map(),
    };
    room.seats.push(seat);
    return seat;
  }

  const isHuman = (s) => s.hash !== null;
  const connected = (room) => room.seats.some((s) => s.stream);
  // `other` is a second browser of the same person: a link opened inside a chat app and later again in the real browser.
  const holds = (s, hash) => s.hash !== null && (s.hash === hash || s.other === hash);
  const seatOf = (room, hash) => room.seats.find((s) => holds(s, hash)) || null;
  const calledLike = (s, name) => s.name.toLowerCase() === name.toLowerCase() || s.name.toLowerCase().replace(/ \d$/, '') === name.toLowerCase();
  const byName = (seats, name) => seats.find((s) => s.name === name) || seats.find((s) => calledLike(s, name));
  // The seat of someone who comes back with the same name from another browser. The first browser keeps its right to the seat.
  const lostSeat = (room, name) => byName(room.seats.filter((s) => isHuman(s) && !s.stream && Date.now() - s.goneAt > set.lostMs), name);
  const botPlays = (room, s) => !isHuman(s) || s.away || room.handed.get(s.player) === turns.key(room.state);
  const paused = (room) => !connected(room) || Date.now() < room.holdUntil;

  function getRoom(code) {
    const room = typeof code === 'string' && code.length <= 8 ? rooms.get(code.toUpperCase()) : null;
    if (!room) throw new Refused('noRoom', 404);
    return room;
  }

  function getSeat(room, hash) {
    const seat = seatOf(room, hash);
    if (!seat) throw new Refused('noSeat', 403);
    return seat;
  }

  function closeRoom(room, reason) {
    rooms.delete(room.code);
    room.clock.stop();
    clearTimeout(room.botTimer);
    for (const s of room.seats) endStream(s, reason);
  }

  // Runs room work from timers: a fault stops that room only, never the server.
  function guard(room, work) {
    try {
      if (rooms.get(room.code) === room) work();
    } catch (e) {
      set.log(`room ${room.code} fault:`, e);
      room.fault = 'The match stopped because of a fault in the game';
      room.status = 'over';
      room.clock.stop();
      try { broadcast(room); } catch (e2) { closeRoom(room, 'gone'); }
    }
  }

  // ---- what phones receive --------------------------------------------------

  function write(seat, message) {
    const s = seat.stream;
    if (!s) return;
    if (s.res.writableLength > 1024 * 1024) return dropStream(seat); // reads too slowly: let it reconnect
    s.res.write(`data: ${JSON.stringify(message)}\n\n`);
  }

  function roomInfo(room) {
    return {
      code: room.code, status: room.status, settings: room.settings, host: room.hostId, matchNo: room.matchNo, fault: room.fault,
      seats: room.seats.map((s) => ({ id: s.id, name: s.name, color: s.color, faction: s.faction, player: s.player, bot: !isHuman(s), open: s.open, away: s.away, connected: !!s.stream })),
    };
  }

  function message(room, seat, waiting, events) {
    const out = { t: 'view', v: room.v, dataId, room: roomInfo(room), me: { seat: seat.id, player: seat.player, host: seat.id === room.hostId }, game: null, events: [] };
    if (room.state && seat.player >= 0) {
      const mine = waiting.includes(seat.player) && !botPlays(room, seat);
      out.game = {
        state: view.forPlayer(room.state, seat.player), map: room.settings.map, homes: room.homes, canUndo: !!(mine && room.undo),
        waiting, stamp: turns.stamp(room.state), msLeft: room.clock.msLeft(), paused: paused(room), botFinishing: waiting.includes(seat.player) && !mine,
      };
      out.events = events ? view.events(events.list, events.before, room.state, seat.player) : [];
    }
    return out;
  }

  function broadcast(room, events) {
    room.v++;
    const save = Date.now() < room.holdUntil ? null : seal(room); // phones keep their own save until the newest one is found
    const waiting = room.state && room.status === 'playing' ? turns.waiting(room.state) : [];
    for (const s of room.seats) {
      if (!s.stream) continue;
      try {
        write(s, message(room, s, waiting, events));
        if (save) write(s, { t: 'save', save });
      } catch (e) {
        set.log(`room ${room.code}: could not write to a phone:`, e);
        dropStream(s);
      }
    }
  }

  // ---- saves ----------------------------------------------------------------
  // After every change each phone gets the whole match, encrypted with a key only the server has. After a restart
  // the phones hand it back. The random state is left out (a restored match gets new dice).

  const SEAL = Buffer.from('break-open save 1');
  function seal(room) {
    const body = {
      at: Date.now(), code: room.code, v: room.v, matchNo: room.matchNo, status: room.status, settings: room.settings, hostId: room.hostId, homes: room.homes,
      seats: room.seats.map((s) => ({ id: s.id, name: s.name, color: s.color, faction: s.faction, hash: s.hash, other: s.other, player: s.player, open: s.open, done: [...s.done.keys()].slice(-3) })),
      state: room.state ? view.pack(room.state) : null,
    };
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(SEAL);
    const text = Buffer.concat([c.update(zlib.deflateRawSync(JSON.stringify(body), { level: 3 })), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), text]).toString('base64url');
  }

  function unseal(save) {
    try {
      const b = Buffer.from(save, 'base64url');
      const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 }).setAAD(SEAL).setAuthTag(b.subarray(12, 28));
      return JSON.parse(zlib.inflateRawSync(Buffer.concat([d.update(b.subarray(28)), d.final()]), { maxOutputLength: 8 * 1024 * 1024 }).toString('utf8'));
    } catch (e) {
      throw new Refused('gone', 410);
    }
  }

  function restore(save, hash) {
    if (typeof save !== 'string' || !/^[\w-]{60,}$/.test(save)) throw new Refused('badMessage');
    const b = unseal(save);
    if (!b.seats.some((s) => holds(s, hash))) throw new Refused('noSeat', 403);
    if (b.at < Date.now() - set.saveDays * 86400e3) throw new Refused('gone', 410);
    const state = b.state ? revive(b) : null;
    let room = rooms.get(b.code);
    if (room) {
      if (!isNewer(room, b, hash)) { getSeat(room, hash); return room; }
      room.clock.stop();
      for (const s of room.seats) if (!b.seats.some((x) => x.id === s.id)) endStream(s, 'removed');
    } else {
      makePlace();
      room = newRoom(b.code);
      room.restoredAt = Date.now();
      room.heard.add(hash);
      room.holdUntil = Date.now() + set.restoreMs;
      setTimeout(() => guard(room, () => { room.holdUntil = 0; follow(room); broadcast(room); }), set.restoreMs + 5).unref();
    }
    const streams = new Map(room.seats.map((s) => [s.id, s.stream]));
    Object.assign(room, { savedAt: b.at, v: Math.max(room.v, b.v), matchNo: b.matchNo, status: b.status, settings: b.settings, hostId: b.hostId, homes: b.homes, undo: null });
    room.state = state;
    room.seats = b.seats.map((s) => ({ ...s, stream: streams.get(s.id) || null, goneAt: Date.now(), away: false, done: new Map((s.done || []).map((id) => [id, true])) }));
    for (const s of room.seats) if (s.stream) s.stream.seat = s;
    follow(room);
    broadcast(room);
    return room;
  }

  // The phones come back with saves of different age, some of them late. The newest one wins, unless the match has gone past
  // it by now. Only the first save of each phone counts, so nobody can keep an old one and turn back time with it.
  function isNewer(room, b, hash) {
    if (!room.restoredAt || room.heard.has(hash)) return false;
    room.heard.add(hash);
    if (b.at <= room.savedAt) return false;
    return Date.now() < room.holdUntil || (b.at <= room.restoredAt && progress(b) >= progress(room));
  }
  const progress = (r) => r.matchNo * 1e6 + (r.state ? r.state.turn * 10 + r.state.player : 9e5); // after a match comes the lobby again

  // The state of a save. A new version of the game may have gone live since: the match goes on if every land and troop in it still exists.
  function revive(b) {
    try {
      const state = view.unpack(b.state, freshState(b.seats, b.settings.map, b.homes));
      engine.legal(state);
      state.players.forEach((_, p) => view.forPlayer(state, p));
      return state;
    } catch (e) {
      set.log(`room ${b.code}: this version cannot play the saved match:`, e.message);
      throw new Refused('gone', 410);
    }
  }

  const players = (seats) => seats.filter((s) => s.player >= 0).sort((a, b) => a.player - b.player).map((s) => ({ name: s.name, color: s.color, bot: s.hash === null, faction: s.faction }));
  // Only the players' homes are capitals. `homes` is a list of lands; the engine deals them to the players.
  function freshState(seats, mapName, homes, homeBoost) {
    const m = data[mapName];
    return engine.newGame({
      map: { ...m, territories: m.territories.map((t) => ({ ...t, capital: homes.includes(t.id) })) }, troops: data.troops, factions: data.factions,
      rules: { ...data.rules, capitalsToWin: homes.length, homeBoost }, players: players(seats), seed: crypto.randomInt(1, 2 ** 31),
    });
  }

  // ---- the match ------------------------------------------------------------

  function start(room) {
    const people = room.seats.slice();
    const names = BOT_NAMES;
    while (room.seats.length < room.settings.seats) newSeat(room, names[room.seats.length], null);
    const order = room.seats.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    room.seats.forEach((s, i) => { s.player = order[i]; s.done.clear(); s.away = isHuman(s) && !s.stream && Date.now() - s.goneAt > set.hostAwayMs; }); // whose phone has been gone for a while: a bot plays until it is back, nobody waits for it
    try {
      const sets = data.starts[room.settings.map][room.seats.length];
      const pick = crypto.randomInt(sets.length), homes = sets[pick];
      room.state = freshState(room.seats, room.settings.map, homes, data.boosts[room.settings.map][homes.length][pick]);
      room.homes = room.seats.map((_, p) => homes.find((h) => room.state.territories[h].owner === p));
    } catch (e) {
      room.seats = people;
      people.forEach((s) => { s.player = -1; });
      throw ofEngine(e);
    }
    const extra = view.unknown(room.state);
    if (extra.length) set.log(`view.js does not know these state fields, so they are not sent: ${extra.join(', ')}`);
    room.status = 'playing';
    room.matchNo++;
    room.botSeed = crypto.randomInt(2 ** 31);
    room.fault = null;
    room.handed.clear();
    room.undo = null;
    room.clock.stop();
    follow(room);
  }

  // Brings clock and bots in line with the state. Called after every change.
  function follow(room) {
    if (room.status !== 'playing') return room.clock.stop();
    const k = turns.key(room.state);
    const waiting = turns.waiting(room.state);
    if (!waiting.length) {
      room.status = 'over';
      return room.clock.stop();
    }
    room.clock.set(k, room.settings.turnSecs * 1000);
    if (paused(room)) {
      room.clock.pause();
      clearTimeout(room.botTimer);
      room.botTimer = null;
      return;
    }
    const seat = room.seats.find((s) => waiting.includes(s.player) && botPlays(room, s));
    if (waiting.some((p) => !botPlays(room, room.seats.find((s) => s.player === p)))) room.clock.run();
    else room.clock.pause();
    if (seat && !room.botTimer) {
      room.botTimer = setTimeout(() => { room.botTimer = null; guard(room, () => botStep(room)); }, room.fought ? set.fightMs : set.quickMs);
    }
  }

  // New dice from the operating system for every action. The engine's own generator has only 32 bits: someone who writes
  // down a dozen rolls could compute the rest of the match from it.
  function play(room, player, action) {
    let state = room.state;
    const events = [];
    const step = (a) => { const r = engine.apply({ ...state, rng: crypto.randomInt(2 ** 32) | 0 }, turns.signed(a, player)); state = r.state; events.push(...(r.events || [])); };
    const next = { type: 'next' };
    if (action.type === 'buyMany') action.items.forEach((i) => step({ type: 'buy', unit: i.unit, at: i.at }));
    else if (action.type === 'fortify') { while (state.phase === 'buy' || state.phase === 'war') step(next); }   // step 3
    else if (action.type === 'end') { const t = state.turn; for (let i = 0; i < 4 && state.phase !== 'over' && state.player === player && state.turn === t; i++) step(next); }
    else {
      if ((action.type === 'attack' || action.type === 'strike') && state.phase === 'buy') step(next);          // the first attack closes buying
      step(action);
    }
    return { state, events };
  }

  function commit(room, r, undo = null) {
    const before = room.state;
    room.state = r.state;
    room.undo = undo;
    room.fought = (r.events || []).some((e) => e.type === 'battle');
    room.touched = Date.now();
    if (room.fought) room.clock.add(set.watchMs); // the fight is played out on the phone: that time is not taken from the turn
    follow(room);
    broadcast(room, { list: r.events || [], before });
  }

  function botStep(room) {
    if (room.status !== 'playing' || paused(room)) return;
    const waiting = turns.waiting(room.state);
    const seat = room.seats.find((s) => waiting.includes(s.player) && botPlays(room, s));
    if (!seat) return;
    const k = turns.key(room.state);
    if (seat.stepKey !== k) Object.assign(seat, { stepKey: k, steps: 0 });
    let action = turns.pass();
    if (++seat.steps <= set.maxBotSteps) {
      try {
        action = bot(view.blind(room.state, seat.player), room.settings.botLevel, room.botSeed + seat.player, !isHuman(seat)) || action; // bots see no more than people do, and never make or break a truce, or spend the one power, in a person's name
        return commit(room, play(room, seat.player, action));
      } catch (e) {
        set.log(`room ${room.code}: bot move ${JSON.stringify(action)} failed: ${e.message}`);
        action = turns.pass();
      }
    }
    if (seat.steps > set.maxBotSteps + 20) throw new Error('a turn does not end');
    commit(room, play(room, seat.player, action));
  }

  // Time is up: a bot plays the rest of this turn. Someone who is not even connected stays with the bot until they return.
  function timeUp(room, k) {
    if (room.status !== 'playing' || turns.key(room.state) !== k) return;
    for (const p of turns.waiting(room.state)) {
      const s = room.seats.find((x) => x.player === p);
      if (!isHuman(s)) continue;
      room.handed.set(p, k);
      if (!s.stream) s.away = true;
    }
    follow(room);
    broadcast(room);
  }

  // ---- messages from phones -------------------------------------------------

  const text = (x) => {
    if (typeof x !== 'string' || !ID.test(x)) throw new Refused('badMessage');
    return x;
  };
  const oneOf = (x, group) => {
    if (typeof x !== 'string' || !group.has(x)) throw new Refused('badMessage');
    return x;
  };
  const RES = new Set(RESOURCES);

  // Builds a new, clean action. Nothing a phone sends reaches the engine unchecked.
  function cleanAction(a) {
    if (!isObject(a)) throw new Refused('badMessage');
    switch (a.type) {
      case 'next': case 'fortify': case 'end': case 'undo': return { type: a.type };
      case 'buyMany':
        if (!Array.isArray(a.items) || !a.items.length || a.items.length > 40) throw new Refused('badMessage');
        return { type: 'buyMany', items: a.items.map((i) => { if (!isObject(i)) throw new Refused('badMessage'); return { unit: oneOf(i.unit, known.unit), at: oneOf(i.at, known.land) }; }) };
      case 'buy': return { type: 'buy', unit: oneOf(a.unit, known.unit), at: oneOf(a.at, known.land) };
      case 'trade': return { type: 'trade', give: oneOf(a.give, RES), get: oneOf(a.get, RES) };
      case 'move': case 'attack': case 'strike': {
        if (!Array.isArray(a.units) || !a.units.length || a.units.length > 20) throw new Refused('badMessage');
        const units = a.units.map((u) => (Number.isSafeInteger(u) && u >= 0 ? u : text(u)));
        if (new Set(units).size !== units.length) throw new Refused('badMessage');
        return { type: a.type, from: oneOf(a.from, known.land), to: oneOf(a.to, known.land), units };
      }
      case 'power': return Object.assign({ type: 'power', id: oneOf(a.id, known.power) }, a.at === undefined ? {} : { at: oneOf(a.at, known.land) });
      case 'truceOffer': case 'truceAccept': case 'truceRefuse': case 'truceBreak':
        if (!Number.isInteger(a.who) || a.who < 0 || a.who >= MAX_SEATS) throw new Refused('badMessage');
        return { type: a.type, who: a.who };
      default: throw new Refused('badMessage');
    }
  }

  const remember = (seat, id) => { seat.done.set(id, true); if (seat.done.size > 50) seat.done.delete(seat.done.keys().next().value); };

  function onAct(room, seat, b) {
    const id = text(b.id);
    if (seat.done.has(id)) return { ok: true, again: true, v: room.v }; // the same message, sent twice after a lost answer
    if (room.status !== 'playing') throw new Refused('noMatch');
    if (Date.now() < room.holdUntil) throw new Refused('comingBack', 409);
    const no = turns.refusal(room.state, seat.player, b.stamp);
    if (no) throw new Refused(no, 409);
    if (botPlays(room, seat)) throw new Refused('botPlaying', 409);
    const action = cleanAction(b.action);
    let r;
    if (action.type === 'undo') {
      if (!room.undo) throw new Refused('noUndo', 409);
      remember(seat, id);
      commit(room, { state: room.undo, events: [] });
      return { ok: true, v: room.v };
    }
    const calm = ['buy', 'buyMany', 'trade', 'move'].includes(action.type); // no dice, nothing learned: may be taken back. A truce action or a power never is: the others have seen it
    const was = room.state;
    try {
      r = play(room, seat.player, action);
    } catch (e) {
      if (/^(Type|Range|Reference|Syntax)Error$/.test(e.name)) { // not a rule of the game but a fault; the state is unchanged
        set.log(`room ${room.code}: engine fault on ${JSON.stringify(action)}:`, e);
        throw new Refused('fault', 500);
      }
      throw ofEngine(e);
    }
    remember(seat, id);
    commit(room, r, calm ? was : null);
    return { ok: true, v: room.v };
  }

  function vacate(room, seat) {
    endStream(seat, 'removed');
    if (room.status === 'lobby') room.seats = room.seats.filter((s) => s !== seat);
    else Object.assign(seat, { hash: null, other: null, open: room.status === 'playing', away: false }); // a bot plays on; the next person to join takes it over
    if (seat.id === room.hostId) giveHost(room);
    if (!room.seats.some(isHuman)) return closeRoom(room, 'gone');
    if (room.status === 'playing') follow(room);
  }

  function giveHost(room) {
    const next = room.seats.find((s) => isHuman(s) && s.stream) || room.seats.find(isHuman);
    room.hostId = next ? next.id : null;
  }

  function onRoom(room, seat, b, hash) {
    if (b.op === 'name') {
      if (room.status === 'playing') throw new Refused('running');
      const others = room.seats.filter((s) => s !== seat).map((s) => s.name);
      const n = cleanName(b.name, seat.name);
      if (others.includes(n)) throw new Refused('nameTaken');
      seat.name = n;
    } else if (b.op === 'faction') {
      if (room.status !== 'lobby') throw new Refused('running');
      seat.faction = oneOf(b.faction, known.faction);
    } else if (b.op === 'leave') {
      if (seat.other && seat.hash === hash) Object.assign(seat, { hash: seat.other, other: null }); // a late message: the same person is already back in from another browser
      else vacate(room, seat);
    } else {
      if (seat.id !== room.hostId && b.op !== 'again') throw new Refused('hostOnly', 403);
      if (Date.now() < room.holdUntil) throw new Refused('comingBack', 409);
      if (b.op === 'settings') {
        if (room.status !== 'lobby') throw new Refused('running');
        changeSettings(room, b.settings);
      } else if (b.op === 'start') {
        if (room.status === 'playing') return { ok: true }; // the same tap, sent again after a lost answer
        if (room.status !== 'lobby') throw new Refused('started');
        start(room);
      } else if (b.op === 'free') {
        const target = room.seats.find((s) => s.id === b.seat);
        if (!target || target === seat || !isHuman(target)) throw new Refused('pickPlayer');
        vacate(room, target);
      } else if (b.op === 'again') {
        if (room.status === 'lobby') return { ok: true }; // anybody may open the room for the next match; whoever asks later finds it open
        if (room.status !== 'over') throw new Refused('running');
        if (!room.seats.some((s) => s.id === room.hostId && s.stream)) room.hostId = seat.id; // the host's phone is gone: whoever asks starts the match
        room.status = 'lobby';
        room.state = null;
        room.undo = null;
        room.homes = [];
        room.fault = null;
        room.seats = room.seats.filter(isHuman);
        room.seats.forEach((s) => Object.assign(s, { player: -1, away: false, open: false }));
      } else throw new Refused('badMessage');
    }
    room.touched = Date.now();
    if (rooms.has(room.code)) broadcast(room);
    return { ok: true };
  }

  function changeSettings(room, s) {
    if (!isObject(s)) throw new Refused('badMessage');
    const next = { ...room.settings };
    if (s.seats !== undefined) {
      if (!Number.isInteger(s.seats) || s.seats < 2 || s.seats > MAX_SEATS) throw new Refused('seats', 400, { max: MAX_SEATS });
      if (s.seats < room.seats.length) throw new Refused('manyHere');
      next.seats = s.seats;
    }
    if (s.turnSecs !== undefined) {
      if (!Number.isInteger(s.turnSecs) || s.turnSecs < set.minTurn || s.turnSecs > set.maxTurn) throw new Refused('timer', 400, { min: set.minTurn, max: set.maxTurn });
      next.turnSecs = s.turnSecs;
    }
    if (s.botLevel !== undefined) {
      if (!['easy', 'normal'].includes(s.botLevel)) throw new Refused('badMessage');
      next.botLevel = s.botLevel;
    }
    if (s.map !== undefined) {
      if (!['realm', 'world'].includes(s.map)) throw new Refused('badMessage');
      next.map = s.map;
    }
    room.settings = next;
  }

  function onCreate(b, hash) {
    for (const r of rooms.values()) if (seatOf(r, hash)) return { code: r.code }; // the answer got lost and the phone asks again
    makePlace();
    const room = newRoom(newCode());
    try {
      if (b.settings !== undefined) changeSettings(room, b.settings);
      room.hostId = newSeat(room, cleanName(b.name, 'Host'), hash, b.faction).id;
    } catch (e) {
      closeRoom(room, 'gone');
      throw e;
    }
    return { code: room.code };
  }

  function onJoin(b, hash) {
    const room = getRoom(b.code);
    if (seatOf(room, hash)) return { code: room.code };
    const name = cleanName(b.name, 'Player');
    if (room.status === 'lobby' && room.seats.length < room.settings.seats) newSeat(room, name, hash, b.faction);
    else {
      const free = room.seats.filter((s) => s.open), mine = byName(free, name), lost = mine ? null : lostSeat(room, name);
      if (lost) lost.other = hash;
      else if (free.length) Object.assign(mine || free[0], { hash, open: false, away: false, goneAt: Date.now(), done: new Map() });
      else throw new Refused(room.status === 'lobby' ? 'full' : 'started', 409);
    }
    room.touched = Date.now();
    broadcast(room);
    return { code: room.code };
  }

  // ---- streams --------------------------------------------------------------

  function endStream(seat, reason) {
    const s = seat.stream;
    if (!s) return;
    seat.stream = null;
    seat.goneAt = Date.now();
    try { s.res.end(`data: ${JSON.stringify({ t: 'bye', reason })}\n\n`); } catch (e) { /* already closed */ }
  }

  function dropStream(seat) {
    const s = seat.stream;
    if (s) s.res.destroy(); // 'close' does the rest
  }

  function openStream(res, room, seat, url, hash) {
    if (closing) throw new Refused('restarting', 503);
    const at = Number(url.searchParams.get('at')) || 0, late = seat.stream && seat.stream.hash === hash ? seat.stream.at - at : 0;
    if (at && late > 0 && late < 60e3) throw new Refused('movedOn', 409); // asked for before the line that is open now, but slower on the way: it must not push that one out
    endStream(seat, 'replaced'); // the newest phone or tab with the token holds the seat
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    const stream = { res, seat, hash, at, heard: Date.now() };
    seat.stream = stream;
    seat.away = false;
    res.on('error', () => {});
    res.on('close', () => guard(room, () => {
      const s = stream.seat;
      if (s.stream !== stream) return;
      s.stream = null;
      s.goneAt = Date.now();
      if (!connected(room)) room.emptySince = Date.now();
      follow(room);
      broadcast(room);
    }));
    if (room.restoredAt && !room.heard.has(hash)) write(seat, { t: 'offer' }); // the match was brought back: ask for this phone's save too, it may be newer
    follow(room);
    broadcast(room);
  }

  const ping = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      for (const s of room.seats) {
        if (!s.stream) continue;
        if (now - s.stream.heard > set.silentMs) dropStream(s); // locked phone or lost network
        else try { s.stream.res.write(': ping\n\n'); } catch (e) { dropStream(s); }
      }
    }
  }, set.pingMs);

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      guard(room, () => {
        if (now - room.touched > set.staleMs || (!connected(room) && now - Math.max(room.emptySince, room.touched) > set.idleMs)) return closeRoom(room, 'gone');
        const host = room.seats.find((s) => s.id === room.hostId);
        if ((!host || (!host.stream && now - host.goneAt > set.hostAwayMs)) && connected(room)) {
          giveHost(room);
          broadcast(room);
        }
      });
    }
    for (const [k, c] of counters) if (now > c.until) counters.delete(k);
  }, set.sweepMs);
  ping.unref();
  sweep.unref();

  // ---- HTTP -----------------------------------------------------------------

  const counters = new Map();
  function limit(name, max, ms) {
    const now = Date.now();
    let c = counters.get(name);
    if (!c && counters.size > 20000) throw new Refused('tooFast', 429);
    if (!c || now > c.until) counters.set(name, (c = { n: 0, until: now + ms }));
    if (++c.n > max) throw new Refused('tooFast', 429);
  }

  const addressOf = (req) => (process.env.RENDER && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim().slice(0, 45)) || req.socket.remoteAddress || '?';

  function hashOf(req) {
    const t = String(req.headers.authorization || '').replace(/^Bearer /, '');
    if (!TOKEN.test(t)) throw new Refused('noSeat', 401);
    return sha(t);
  }

  function readBody(req, max) {
    return new Promise((resolve, reject) => {
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return reject(new Refused('badMessage', 415));
      const big = () => reject(new Refused('tooBig', 413));
      if (Number(req.headers['content-length']) > max) { req.resume(); return big(); }
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > max) { chunks.length = 0; return big(); }
        chunks.push(c);
      });
      req.on('error', reject);
      req.on('aborted', () => reject(new Refused('badMessage')));
      req.on('end', () => {
        try {
          const b = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!isObject(b)) throw new Error();
          resolve(b);
        } catch (e) {
          reject(new Refused('badMessage'));
        }
      });
    });
  }

  function reply(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(status >= 400 ? { Connection: 'close' } : {}) });
    res.end(text);
  }

  async function api(req, res, url) {
    const route = url.pathname.slice(5);
    if (route === 'health' && req.method === 'GET') return reply(res, 200, { ok: true });
    const address = addressOf(req);
    const find = (code) => {
      try {
        return getRoom(code);
      } catch (e) {
        limit(`wrong ${address}`, set.wrongCodes, 60e3); // nobody gets to guess room codes
        limit('wrong all', 1500, 60e3);
        throw e;
      }
    };
    if (route === 'stream' && req.method === 'GET') {
      const hash = hashOf(req);
      const room = find(url.searchParams.get('code')), seat = getSeat(room, hash);
      limit(`line ${room.code}${seat.id}`, set.linesPerSeat, 10e3); // every new line is told to everyone in the room
      return openStream(res, room, seat, url, hash);
    }
    if (req.method !== 'POST') throw new Refused('badMessage', 404);
    const hash = hashOf(req);
    const b = await readBody(req, route === 'restore' ? MAX_SAVE : MAX_BODY);
    if (closing) throw new Refused('restarting', 503);
    if (route === 'create') {
      limit(`new ${address}`, set.roomsPerAddress, 600e3);
      return reply(res, 200, onCreate(b, hash));
    }
    if (route === 'restore') {
      limit(`back ${address}`, 60, 60e3);
      return reply(res, 200, { code: restore(b.save, hash).code });
    }
    const room = find(b.code);
    if (route === 'join') return reply(res, 200, onJoin(b, hash));
    const seat = getSeat(room, hash);
    limit(`seat ${room.code}${seat.id}`, set.perSeat, 10e3);
    if (seat.stream) seat.stream.heard = Date.now();
    if (route === 'ping') return reply(res, 200, { ok: true, v: room.v, line: !!seat.stream }); // so that a phone notices when its line is dead
    if (route === 'act') return reply(res, 200, onAct(room, seat, b));
    if (route === 'room') return reply(res, 200, onRoom(room, seat, b, hash));
    throw new Refused('badMessage', 404);
  }

  const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
  function page(req, res, pathname) {
    const name = Object.prototype.hasOwnProperty.call(FILES, pathname) ? FILES[pathname] : null; // only the listed files, so nothing else can be read
    const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    if (!name) {
      res.writeHead(404, { ...headers, 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    const tag = `"${dataId}"`;
    if (req.headers['if-none-match'] === tag) { res.writeHead(304, { ...headers, ETag: tag }); return res.end(); }
    const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    const body = file(name, gz);
    res.writeHead(200, { ...headers, ETag: tag, 'Content-Type': `${MIME[name.split('.').pop()]}; charset=utf-8`, 'Content-Length': body.length, Vary: 'Accept-Encoding', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  const packed = new Map();
  function file(name, gz) { // 400 KB of game becomes about 130 KB on the way to the phone
    const k = name + gz;
    if (!packed.has(k)) { const b = fs.readFileSync(path.join(PUBLIC, name)); packed.set(k, gz ? zlib.gzipSync(b, { level: 9 }) : b); }
    return packed.get(k);
  }

  // `prefix` is the path this game lives under in another server, such as "/game"; "" when it runs alone.
  async function handle(req, res, prefix = '') {
    try {
      const url = new URL(req.url, 'http://x');
      if (prefix && url.pathname === prefix) { res.writeHead(302, { Location: `${prefix}/${url.search}` }); return res.end(); }
      url.pathname = url.pathname.slice(prefix.length) || '/';
      if (url.pathname === '/new') { res.writeHead(302, { Location: `${prefix}/new/${url.search}` }); return res.end(); }
      if (url.pathname.startsWith('/new/api/')) await rush.handle(req, res, url);
      else if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else if (req.method === 'GET' || req.method === 'HEAD') page(req, res, url.pathname);
      else throw new Refused('badMessage', 404);
    } catch (e) {
      if (!(e instanceof Refused)) set.log('request fault:', e);
      if (res.headersSent) return res.destroy();
      const r = e instanceof Refused ? e : new Refused('fault', 500);
      reply(res, r.status, { error: r.message, code: r.code, params: r.params });
    }
  }
  const rush = require('./rush.js').createRush(data.realm, opts.rush);
  const server = http.createServer({ headersTimeout: 10e3, requestTimeout: 15e3, keepAliveTimeout: 120e3 }, // longer than the host's front door keeps a line, or it meets closed ones and answers 502
    (req, res) => handle(req, res));
  server.maxConnections = set.maxStreams;

  return {
    server, handle, rooms, rushRooms: rush.rooms, dataId, engine, data,
    start: (port, host = '0.0.0.0') => new Promise((ok, bad) => {
      server.once('error', bad);
      server.listen(port, host, () => ok(server.address().port));
    }),
    stop: () => new Promise((ok) => {
      closing = true;
      rush.stop();
      clearInterval(ping);
      clearInterval(sweep);
      for (const r of [...rooms.values()]) closeRoom(r, 'restarting');
      server.close(ok);
      setTimeout(() => server.closeAllConnections(), 300).unref();
    }),
  };
}

module.exports = { createApp };

if (require.main === module) {
  const app = createApp();
  app.start(Number(process.env.PORT) || 3000, process.env.HOST || '0.0.0.0').then((port) => console.log(`Game server on http://localhost:${port}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => app.stop().then(() => process.exit(0)));
}

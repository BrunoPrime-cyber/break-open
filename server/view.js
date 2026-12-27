'use strict';
// What one player may know. Fields are allowed one by one: anything new in the engine stays on the server until it is added here.
// Which troops are hidden is decided by engine.view; this file adds other players' resources, the events and the dice.

const SHOWN = ['v', 'turn', 'player', 'phase', 'winner', 'reason', 'points', 'truces', 'story', 'powers'];
const HANDLED = ['players', 'territories', 'opening', 'buildAt', 'data', 'rng', 'seed', 'nextId']; // treated below, or never sent
const EVENT = ['type', 'player', 'turn', 'phase', 'at', 'from', 'to', 'troop', 'unit', 'troops', 'kind', 'enemy', 'terrain', 'attackers', 'defenders', 'winner', 'outcome',
  'round', 'hits', 'burned', 'heals', 'healed', 'by', 'hp', 'rank', 'name', 'side', 'reason', 'capital', 'continent', 'points', 'left', 'power', 'need'];
const OWN_ONLY = ['income', 'upkeep', 'trade']; // events that tell what someone has in stock
const BETWEEN = ['offer', 'refuse', 'lapse']; // truce news for the two players concerned; that a truce is made, broken or over is told to everyone

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
const unknown = (state) => Object.keys(state).filter((k) => !SHOWN.includes(k) && !HANDLED.includes(k));

module.exports = function makeView(engine) {
  // A complete state for the engine and the bots, without secrets. Never sent as it is.
  function blind(state, player) {
    const s = engine.view(state, player);
    return { ...s, rng: 0, seed: null, opening: null, players: s.players.map((p, i) => (i === player ? p : { ...p, res: {} })) };
  }

  const ids = (territories, skip) => {
    const out = new Set();
    for (const id in territories) for (const t of territories[id].troops) if (!skip || !skip.has(t.id)) out.add(t.id);
    return out;
  };

  // Troops this player must not hear about: hidden before or after the action, and not uncovered by it.
  function secrets(list, states, player) {
    const out = new Set();
    for (const s of states) for (const id of ids(s.territories, ids(engine.view(s, player).territories))) out.add(id);
    for (const e of list) if (e.type === 'reveal') out.delete(e.troop);
    return out;
  }

  function events(list, before, after, player) {
    const secret = secrets(list, before ? [before, after] : [after], player);
    const open = (x) => !secret.has(x !== null && typeof x === 'object' ? (x.troop === undefined ? x.id : x.troop) : x);
    const out = [];
    for (const e of list) {
      if (e.player !== player && OWN_ONLY.includes(e.type)) continue;
      if (e.type === 'truce' && e.player !== player && e.enemy !== player && BETWEEN.includes(e.kind)) continue;
      if (e.troop !== undefined && !open(e.troop)) continue;
      const c = e.player === player ? { ...e } : pick(e, EVENT);
      if (e.type === 'truce' && e.paid && e.enemy === player) c.paid = e.paid; // what a broken truce paid is known to the two of them
      if (c.by !== undefined && e.type === 'heal' && !open(c.by)) c.by = null;
      let gone = false;
      for (const k of ['troops', 'healed', 'attackers', 'defenders']) {
        if (!Array.isArray(c[k])) continue;
        const left = c[k].filter(open);
        if (c[k].length && !left.length && e.type !== 'capture' && e.type !== 'power') gone = true;
        c[k] = left;
      }
      if (!gone) out.push(c);
    }
    return out;
  }

  function forPlayer(state, player) {
    const s = blind(state, player);
    return {
      ...pick(s, SHOWN),
      players: s.players.map((p) => pick(p, ['name', 'color', 'bot', 'alive', 'res', 'faction'])),
      territories: Object.fromEntries(Object.entries(s.territories).map(([id, t]) => [id, { owner: t.owner, troops: t.troops }])),
      buildAt: state.player === player ? state.buildAt : null,
      opening: state.opening ? events(state.opening, null, state, player) : null,
    };
  }

  // For the sealed save: all but the dice and the data files, which `fresh` (a new game with the same players) brings back.
  const pack = ({ data, rng, seed, ...rest }) => rest;
  const unpack = (packed, { data, rng, seed }) => ({ ...packed, data, rng, seed }); // what an older version did not have stays away: the engine knows how to go on without

  return { blind, forPlayer, events, pack, unpack, unknown };
};

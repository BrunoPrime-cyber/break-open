'use strict';
// THE REPLACEABLE PART: who may act now, and the turn timer. Nothing else in the server knows about turns.
// Today: one player at a time. For "everyone plans at once", rewrite `waiting` (all seats still planning),
// `key` (the round) and `stamp`; the clock and the server stay as they are.

// Seats (player numbers) the match is waiting for. Empty = nobody, the match is over.
const waiting = (state) => (state.phase === 'over' ? [] : [state.player]);

// Changes when the clock must start again.
const key = (state) => `${state.turn}/${state.player}`;

// A phone sends back the stamp it was looking at. A double tap on "next" then cannot skip a phase.
const stamp = (state) => `${key(state)}/${state.phase}`;

// Returns why this player may not act now (a key of strings-online.json), or null.
function refusal(state, player, sentStamp) {
  if (!waiting(state).includes(player)) return 'yourTurn';
  if (sentStamp !== stamp(state)) return 'movedOn';
  return null;
}

// The action that hands on when a bot has nothing better.
const pass = () => ({ type: 'next' });

// What the engine gets. When everyone plans at once, this is where the player's number goes into the action.
const signed = (action, player) => action;

// One clock per room. It can be paused (nobody connected) and never uses a phone's own time.
class Clock {
  constructor(onEnd) {
    this.onEnd = onEnd;
    this.key = null;
    this.left = 0;
    this.endsAt = 0;
    this.timer = null;
  }
  set(k, ms) {
    if (k === this.key) return;
    this.stop();
    this.key = k;
    this.left = ms;
  }
  run() {
    if (this.timer || this.key === null || this.left <= 0) return;
    this.endsAt = Date.now() + this.left;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.left = 0;
      this.onEnd(this.key);
    }, this.left);
  }
  pause() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.left = Math.max(1, this.endsAt - Date.now());
  }
  stop() {
    this.pause();
    this.key = null;
    this.left = 0;
  }
  add(ms) {
    if (this.key === null || this.left <= 0) return;
    const going = !!this.timer;
    this.pause();
    this.left += ms;
    if (going) this.run();
  }
  msLeft() {
    return this.timer ? Math.max(0, this.endsAt - Date.now()) : this.left;
  }
}

module.exports = { waiting, key, stamp, refusal, pass, signed, Clock };

# Break Open: War of Capitals

A turn-based war game for phones. Every player has one capital; take them all to win. Play alone against bots, or online with friends: one person creates a room and shares the 4-letter code.

- Start it: `npm start` (Node 20 or newer, nothing to install), then open http://localhost:3000
- Test it: `npm test`

`public/` is the game that phones load: `engine.js` has the rules, `data.js` the troops, prices and maps, `bots.js` the computer players, `ui.js` and `online.js` the screens. `server/` holds rooms, turns, timers and saves.

## Hosting
`render.yaml` sets up a free Render web service. It sleeps when nobody plays and needs about a minute to wake. If it restarts during a match, the phones hand the match back to it.

Font: Fira Sans, SIL Open Font License 1.1.

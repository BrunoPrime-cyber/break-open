/* icons.js - original silhouettes for the war table. Plain script, no build step.
   Every drawing sits in a 24 x 24 box and uses currentColor, so one shape works on any plaque.
   Icons.svg(id, {size, title, cls})  -> svg string
   Icons.paths(id)                    -> inner markup, for use inside a bigger svg (the map badges)
   Icons.emblem(n)                    -> inner markup of player shape n (second cue beside colour)
   Icons.die(n)                       -> svg string of a die face
   Icons.add(id, markup)              -> register a drawing for a troop id that arrives later */
(function (root) {
  'use strict';
  const P = (d, extra) => `<path fill="currentColor" fill-rule="evenodd" d="${d}"${extra || ''}/>`;
  const ring = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
  const rrect = (x, y, w, h, r) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;

  const I = {
    /* ---- troops ---- */
    /* six shapes that share nothing at map size: a head, a rocket, a low box, a wheel with a barrel, wings, a canopy */
    // rifleman: big helmet, face, shoulders, rifle standing at the shoulder
    INF: P('M4 9.200C4 4.300 6.500 1 10.200 1s6.200 3.300 6.200 8.200l1.500 1.100v1.700H2.500v-1.700z' +
           'M5.700 13.300h9c0 2.600-1.900 4.500-4.500 4.500s-4.500-1.900-4.500-4.500z' +
           'M0 23.600c0-3.800 2-6.200 5.300-6.700 1.200 1.500 2.900 2.300 4.900 2.300s3.700-.8 4.900-2.300c3.200.5 5.200 2.900 5.200 6.700z' +
           'M20.300.8H22v5.700h1.100v9.400h-2.200c-.4-.5-.9-.8-1.400-1V7z'),
    // rocket team: the rocket itself, nose up, fins and flame behind
    RKT: `<g transform="translate(.4 .2) rotate(45 12 12) scale(.96)">${P('M12-3.300c2.900 2.700 4 5.700 4 8.900H8c0-3.200 1.100-6.200 4-8.900z' + 'M8 7.100h8v11H8z' + 'M6.700 10.600v8.700L2.200 22.700v-5.200z M17.300 10.600v8.700l4.500 3.400v-5.200z' + 'M9 19.600h6L12 27.200z')}</g>`,
    // tank: turret and thick gun, hull, broad track with three wheels
    TNK: P('M5.200 9.700 6.800 4h7.400l1 1.500h6V4.700h2.400v4.400h-2.400v-.8h-5.500l.6 1.400z' +
           'M.8 13.600 3.400 11h17.200l2.600 2.600z' +
           rrect(.6, 14.900, 22.800, 7.500, 3.75) + ring(5, 18.650, 1.9) + ring(12, 18.650, 1.9) + ring(19, 18.650, 1.9)),
    // gun: one big wheel, a long barrel raised high, the trail dug in behind
    ART: `<g transform="translate(-.6 .9) rotate(-30 10.500 9.600)">${P('M3 6.600h5.500v.6H21V6.300h3.300v6.200H21v-.9H8.500v1H3z')}</g>` +
         P(ring(12.800, 17.300, 6.1) + ring(12.800, 17.300, 3.9)) + P(ring(12.800, 17.300, 1.9) + 'M5.600 16.200 6.600 19.500 2.600 23.400H0v-2.400z'),
    // jet from above, nose up, a bomb under each wing
    AIR: P('M12 .2c1.300 1.700 2 4 2 6.300v2.300l9.400 7.700v2.700L14.200 17v2.300l3.500 2.800v1.700L12 22.300l-5.700 1.500v-1.700l3.500-2.800V17L.6 19.200v-2.700L10 8.800V6.500c0-2.300.7-4.600 2-6.300z' +
           'M3.200 8.600h2.200v3.300l-2.200 1.800z M20.800 8.600h-2.200v3.300l2.200 1.800z'),
    // flak: two steep barrels with muzzle brakes on a cross-shaped mount
    AA: P('M8.9 13.8 14.3 2.9l-.9-.45.75-1.5 3.2 1.6-.75 1.5-.8-.4-5.3 10.7z' +
          'M13.3 15.2 18.2 5.4l-.9-.45.75-1.5 3.2 1.6-.75 1.5-.8-.4-4.9 9.9z' +
          'M5.5 12.4h3.2l1 2.6h6.3c1.5 0 2.3 1.2 2.3 2.6H4.2z' +
          'M1.4 18.7h21.2v2H20v1.9h-3.4v-1.9H7.4v1.9H4v-1.9H1.4z'),
    /* ---- spares ---- */
    // engineer: spade and spanner crossed
    ENG: P('M18.9 1.3 22.7 5.1 21.3 6.5 20.2 6.3 12.9 13.6 10.4 11.1 17.7 3.8 17.5 2.7z' +
           'M9.6 11.9 12.1 14.4 10.4 16.1C10.9 18.6 8.6 21.8 3 22.3 1.9 22.4 1.6 22.1 1.7 21 2.2 15.4 5.4 13.1 7.9 13.6z') +
         P('M6.3 1.4C8.9 2 10.2 4.6 9.3 7l3 3-2.3 2.3-3-3C4.6 10.2 2 8.9 1.4 6.3l2.9 1.5 2.7-.8.8-2.7z' +
           'M14 11.7l7.6 7.6c1.5 1.5-.8 3.8-2.3 2.3l-7.6-7.6z'),
    // special forces: beret pulled to one side, masked face with an eye slit
    SPC: P('M3.3 7.8C3.6 4 7.4 1.7 12.3 1.7c4.7 0 9.3 2 9.6 6 .1 1.5-1.2 2-2.6 1.5l-.6-.2c-4-1.3-8.7-1.2-12.9.2-1.6.5-2.6-.2-2.5-1.4z' +
           'M6 10.5c3.8-1.2 8.2-1.2 12 0v3.7c0 3.3-2.6 5.9-6 5.9s-6-2.6-6-5.9z' + rrect(7.3, 11.8, 9.4, 2.5, 1.1) +
           'M2.5 23c.2-2.6 1.5-3.7 4.3-4.2 1.3 1.7 3.1 2.6 5.2 2.6s3.9-.9 5.2-2.6c2.8.5 4.1 1.6 4.3 4.2z') +
         P(ring(9.6, 13.05, .7) + ring(14.4, 13.05, .7)),
    // mountain infantry: helmet with snow goggles pushed over the face, double-headed ice axe alongside
    MTN: P('M3.4 10.3 4.4 9.3C4.4 5.2 6.6 2.5 9.7 2.5s5.3 2.7 5.3 6.8l1 1v1.1H3.4z' +
           rrect(3.9, 12.2, 11.6, 3.5, 1.7) + 'M6.3 16.5h6.8c-.6 1.2-1.8 1.9-3.4 1.9s-2.8-.7-3.4-1.9z' +
           'M1 23c0-3 1.7-4.3 4.5-4.5l4.2 2 4.2-2c2.8.2 4.5 1.5 4.5 4.5z' +
           'M19.2 6.2h1.9V23l-.95 1-.95-1z M15.9 7.3C16.8 3.9 18.7 2.3 20.2 2.3s2.9 1.2 3.7 3.9c-1.3-.8-2.3-1-3.7-1-1.7 0-3 .7-4.3 2.1z') +
         P(rrect(5.2, 13, 3.9, 1.9, .9) + rrect(10.3, 13, 3.9, 1.9, .9)),
    // scout car: open top, raked windscreen, whip aerial with a pennant
    REC: P('M3 1.6 8.2 3.4 4.3 5.2V11H3z' +
           'M1 11h7.6l1 1.9h3.7L16 7.2h1.7L16.2 11l5.8 1.3c.7.2 1 .6 1 1.3v3.6h-1.7a3.6 3.6 0 0 0-7 0H9.7a3.6 3.6 0 0 0-7 0H1z' +
           ring(6.2, 18.2, 2.7) + ring(6.2, 18.2, 1) + ring(17.8, 18.2, 2.7) + ring(17.8, 18.2, 1)),
    // ship: long hull, stepped bridge, mast, gun fore
    SHP: P('M.8 15.3h22.7c-.6 2.9-2 5-3.5 5.7H4.2C2.4 20.2 1.2 18.2.8 15.3z' +
           'M5 14.2v-3.3h3.2V7.8h1.6V3.5h-2V2.2h2V.8h1.4v1.4h2v1.3h-2v4.3h2.6v3.1h1.7v3.3z' +
           'M17 14.2v-2.7h1.2l5-1.9.5 1.3-3.5 1.3v2z'),

    /* ---- resources ---- */
    food: P('M11.2 23V9.5h1.6V23z' +
            'M12 1c1.6 1.4 2.3 3.2 2.3 4.7S13.3 8.5 12 9.3c-1.3-.8-2.3-2.1-2.3-3.6S10.4 2.4 12 1z' +
            'M13.3 13.2c.1-2.9 2-4.9 5.6-5.2.3 3.3-1.7 5.5-5.6 5.2zM10.7 13.2c-.1-2.9-2-4.9-5.6-5.2-.3 3.3 1.7 5.5 5.6 5.2z' +
            'M13.3 18.8c.1-2.9 2-4.9 5.6-5.2.3 3.3-1.7 5.5-5.6 5.2zM10.7 18.8c-.1-2.9-2-4.9-5.6-5.2-.3 3.3 1.7 5.5 5.6 5.2z'),
    // a steel girder end
    steel: P('M2.5 5.2 7 2.5h14.5v3.3l-4 2.5h-2.3v7.5h2.3l4-2.5v3.6l-4.5 4.6H2.5v-5.2h4.7V8.9H2.5z'),
    oil: P('M12 .9c3.9 5.2 7.3 9.3 7.3 13.7 0 4.6-3.2 8.2-7.3 8.2s-7.3-3.6-7.3-8.2C4.7 10.2 8.1 6.1 12 .9z' +
           'M7.4 14.2c-.2 3.2 1.5 5.5 4.2 6v-1.9c-1.5-.4-2.5-1.9-2.4-4.1z'),
    money: P('M12 2.2c5 0 9 1.5 9 3.5s-4 3.5-9 3.5-9-1.5-9-3.5 4-3.5 9-3.5z' +
             'M3 8.3c1.7 1.5 5.1 2.3 9 2.3s7.3-.8 9-2.3v2.6c0 2-4 3.5-9 3.5s-9-1.5-9-3.5z' +
             'M3 13.5c1.7 1.5 5.1 2.3 9 2.3s7.3-.8 9-2.3v2.4c0 2-4 3.5-9 3.5s-9-1.5-9-3.5z' +
             'M3 18.5c1.7 1.5 5.1 2.3 9 2.3s7.3-.8 9-2.3c0 2.8-4 4.5-9 4.5s-9-1.7-9-4.5z'),

    /* ---- markers ---- */
    // capital: the ground plan of a star fort
    capital: P('M12 .7 14.9 6.3 21.7 4.9 20 11.6 23.5 16.6 16.9 17.7 12 23.3 7.1 17.7 .5 16.6 4 11.6 2.3 4.9 9.1 6.3z' +
               'M12 7.6 8.2 10.4 9.7 14.9h4.6l1.5-4.5z'),
    shield: P('M12 .8 21.800 3.900v7.300c0 5.600-3.600 9.700-9.800 12C5.800 20.900 2.200 16.800 2.200 11.200V3.900z'),
    dugin: P(rrect(.8, 15.5, 7, 5, 2) + rrect(8.5, 15.5, 7, 5, 2) + rrect(16.2, 15.5, 7, 5, 2) + rrect(4.6, 9.7, 7, 5, 2) + rrect(12.4, 9.7, 7, 5, 2) + rrect(8.5, 3.9, 7, 5, 2)),
    damaged: P('M3 2.5h9.8L10.3 8l3.4 2.4-3.6 4.4 2 6.7C6.2 20 3 16.2 3 11z' + 'M15.3 2.5H21V11c0 4.6-2.5 8-6.9 10l-1.5-5.5 4.3-5.6-3.8-2.5z'),
    rank1: P('M12 7.5 21.5 15v4.2L12 11.9 2.5 19.2V15z'),
    rank2: P('M12 2.7 21.5 10v4.1L12 7 2.5 14.1V10z' + 'M12 10.7 21.5 18v4.1L12 15l-9.5 7.1V18z'),
    // cut off: a supply chain pulled apart
    cutoff: P('M9.8 8.2 7.3 5.7a3.5 3.5 0 0 0-5 5l3.2 3.2 1.8-1.8-3.2-3.2a1 1 0 0 1 1.4-1.4L8 10z' +
              'M14.2 15.8l2.5 2.5a3.5 3.5 0 0 0 5-5l-3.2-3.2-1.8 1.8 3.2 3.2a1 1 0 0 1-1.4 1.4L16 14z' +
              'M13.2 1.5h2.3l-.6 5h-2z M8.5 22.5h2.3l.3-5h-2z M17 7.5l4.5-3.7 1 1.7-4.3 3.4z M7 16.5l-4.5 3.7-1-1.7 4.3-3.4z'),

    /* ---- terrain ---- */
    open: P('M1 19.5c3.5-1.6 7.3-2.2 11-2.2s7.5.6 11 2.2V22H1z' +
            'M5.4 15.5 3.2 9.7l3 3.6.8-6.6 1.1 6.7 2.6-3.2-1.9 5z M14.3 15.2l-1.7-4.7 2.5 2.8.6-5.3 1 5.3 2.3-2.7-1.5 4.7z'),
    city: P('M1.5 22V10.5h5.7V22z M8.5 22V2.5L15 5v17z M16.3 22v-9.5h6.2V22z' +
            'M3.3 12.7v2h2v-2z M3.3 16.7v2h2v-2z M10.3 6.7v2.1h2.9V6.7z M10.3 11v2.1h2.9V11z M10.3 15.3v2.1h2.9v-2.1z M18.3 14.7v2h2.3v-2z'),
    mountain: P('M.5 21.5 8.7 5l4 7.8L15.3 8.6l8.2 12.9z M8.7 9 6.3 13.9l2 -.9 1.3 1.7 1.5-1.2z'),

    /* ---- controls ---- */
    move: P('M2 10.2h11V5.2l9 6.8-9 6.8v-5H2z'),
    attack: P('M12 .8 14.2 7l5.7-3.2-2.6 6 6 2.2-6 2.2 2.6 6L14.2 17 12 23.2 9.8 17l-5.7 3.2 2.6-6L.7 12l6-2.2-2.6-6L9.8 7z'),
    strike: P(ring(12, 12, 8.2) + ring(12, 12, 6) + ring(12, 12, 2) + 'M11 .8h2v5h-2z M11 18.2h2v5h-2z M.8 11h5v2h-5z M18.2 11h5v2h-5z'),
    close: P('M4.2 6.3 6.3 4.2 12 9.9l5.7-5.7 2.1 2.1L14.1 12l5.7 5.7-2.1 2.1L12 14.1l-5.7 5.7-2.1-2.1L9.9 12z'),
    plus: P('M10.5 3.5h3v7h7v3h-7v7h-3v-7h-7v-3h7z'),
    minus: P('M3.5 10.5h17v3h-17z'),
    // commander powers: the bolt on the button, a bomb with fins, a crate under a parachute, a heart with a cross in it
    power: P('M14 .8 3.600 13.800h6.600L7.800 23.200 20.400 9.400h-7.200z'),
    bomb: P('M7.200 1h9.600l-2.400 5.200H9.600z M12 23.200c-3.600-2.700-5.400-5.900-5.400-9.100 0-3.300 1.900-5.700 5.400-7 3.500 1.300 5.400 3.700 5.400 7 0 3.200-1.800 6.400-5.400 9.100z'),
    troops: P('M12 .9c5.900 0 10.200 3.500 10.700 8.700H1.300C1.800 4.400 6.100.9 12 .9z M1.700 10.700h1.700l6.100 5h-1.700z M22.300 10.700h-1.700l-6.100 5h1.700z M11.300 10.700h1.400v5h-1.400z M7.200 15.800h9.600v7.300H7.200z'),
    supply: P('M12 22C5.300 16.900 1.200 13 1.200 8.200 1.200 4.800 3.700 2.300 6.900 2.300c2 0 3.900 1.100 5.100 2.800 1.200-1.700 3.100-2.800 5.100-2.800 3.200 0 5.700 2.500 5.700 5.900 0 4.800-4.100 8.700-10.800 13.800z M10.700 7v3.100H7.600v2.600h3.100v3.100h2.600v-3.100h3.100v-2.600h-3.100V7z'),
    // truce: a white flag on its pole
    truce: P('M4 1.500h2.300v21H4z M7.500 3c3-1.600 5.500-1.200 7.700-.2 1.900.9 3.900 1 6.300 0v10.200c-2.400 1-4.700.9-6.800 0-2.200-1-4.400-1.100-7.200.200z'),
    check: P('M2.8 12.7 5 10.3l4.7 4.4L18.8 4.6l2.4 2.1L9.9 19.3z'),
    guide: P('M2 3.5h7.7v7.7H2z M14.3 3.5H22v7.7h-7.7z M2 14h7.7v7.7H2z M14.3 14H22v7.7h-7.7z M4.2 5.7v3.3h3.3V5.7z M16.5 16.2v3.3h3.3v-3.3z'),
    buy: P('M2 4.5h12.5v3H5v11h11v-6h3v9H2z M17.3 1h2.7v4H24v2.7h-4v4h-2.7v-4h-4V5h4z'),
    map: P('M1.5 5 8 2.5v16.6L1.5 21.5z M9.3 2.5l5.5 2.5v16.5l-5.5-2.4z M16.1 5l6.4-2.5V19l-6.4 2.5z'),
    trade: P('M2 7.2h12V3.5l7 5.2-7 5.2V10H2z M22 14.5H10v-2.3l-7.5 4.9 7.5 5.4v-4.5h12z'),
    end: P('M3 3h3v18H3z M8 4.5l13 7.5-13 7.5z'),
    skip: P('M2.5 4.5 11 12l-8.5 7.5z M11 4.5l8.5 7.5-8.5 7.5z M19.5 4.5H22v15h-2.5z'),
    pause: P('M5 3.5h5v17H5z M14 3.5h5v17h-5z'),
    play: P('M5 2.5 21 12 5 21.5z'),
    up: P('M12 4 21 15.5h-5.5V20h-7v-4.5H3z'),
    down: P('M12 20 3 8.5h5.5V4h7v4.5H21z'),
    // any troop without its own drawing: a plain pennant on a stand
    special: P('M10.2 1.5h3.6v6.9l6-3.5 1.8 3.1-6 3.5 6 3.5-1.8 3.1-6-3.5v6.9h-3.6v-6.9l-6 3.5-1.8-3.1 6-3.5-6-3.5L4.200 4.9l6 3.5z'),
    unknown: P('M6 1.5h2.2v1.7L20.5 7.7 8.2 12.2v6.3H15l2.5 4H2l2-4h2z')
  };

  /* Player shapes. Colour is the first cue, the shape is the second, the border pattern on the map is the third. */
  const EMBLEMS = [
    P('M12 2.5 22.5 21h-21z'),
    P(ring(12, 12, 9.5) + ring(12, 12, 4)),
    P('M12 .8 23.2 12 12 23.2.8 12z'),
    P('M3 3h18v18H3z M9.5 3v18h5V3z'),
    P('M8.3 2h7.4v6.3H22v7.4h-6.3V22H8.3v-6.3H2V8.3h6.3z'),
    P('M12 1.5 22.5 9 18.5 21.5h-13L1.5 9z')
  ];

  const PIPS = { 1: [[12, 12]], 2: [[7, 7], [17, 17]], 3: [[6.5, 6.5], [12, 12], [17.5, 17.5]], 4: [[7, 7], [17, 7], [7, 17], [17, 17]],
    5: [[6.5, 6.5], [17.5, 6.5], [12, 12], [6.5, 17.5], [17.5, 17.5]], 6: [[7, 5.8], [17, 5.8], [7, 12], [17, 12], [7, 18.2], [17, 18.2]] };

  /* Other names seen in the troop drafts. Remove or extend freely; anything unknown gets the pennant. */
  const ALIAS = { AT: 'RKT', CMD: 'SPC', COM: 'SPC', RAI: 'REC' };
  for (const a in ALIAS) if (!I[a]) I[a] = I[ALIAS[a]];

  const Icons = {
    has: id => Object.prototype.hasOwnProperty.call(I, id),
    paths: id => I[id] || I.unknown,
    ids: () => Object.keys(I),
    add(id, markup) { I[id] = markup; },
    svg(id, o) {
      o = o || {};
      const s = o.size || 24;
      const a = o.title ? `role="img" aria-label="${o.title}"` : 'aria-hidden="true"';
      return `<svg class="ic ${o.cls || ''}" viewBox="0 0 24 24" width="${s}" height="${s}" ${a}>${Icons.paths(id)}</svg>`;
    },
    emblem: n => EMBLEMS[((n % EMBLEMS.length) + EMBLEMS.length) % EMBLEMS.length],
    emblemSvg(n, size, cls) { return `<svg class="ic em ${cls || ''}" viewBox="0 0 24 24" width="${size || 16}" height="${size || 16}" aria-hidden="true">${Icons.emblem(n)}</svg>`; },
    die(n, size, cls) {
      return `<svg class="die ${cls || ''}" viewBox="0 0 24 24" width="${size || 26}" height="${size || 26}" role="img" aria-label="rolled ${n}"><rect class="die-face" x="1.2" y="1.2" width="21.6" height="21.6" rx="4"/>` +
        (PIPS[n] || []).map(p => `<circle class="die-pip" cx="${p[0]}" cy="${p[1]}" r="2.15"/>`).join('') + '</svg>';
    }
  };
  root.Icons = Icons;
  if (typeof module !== 'undefined' && module.exports) module.exports = Icons;
})(typeof window !== 'undefined' ? window : globalThis);

/* paratrooper: open canopy, lines, soldier below.  strike: a shell burst. */
(function (I) {
  const P = d => `<path fill="currentColor" fill-rule="evenodd" d="${d}"/>`;
  I.add('PAR', P('M6.900 10.500c-1.500-1.400-4.700-1.500-6.700.4C.2 5.900 3.700 1.900 8.600.7 7 3.300 6.500 6.900 6.900 10.500zM17.100 10.500c1.500-1.400 4.700-1.500 6.700.4 0-5-3.500-9-8.400-10.200 1.600 2.600 2.100 6.200 1.700 9.800zM8.300 9.700C7.800 6 8.900 2 10.800.4c.8-.1 1.600-.1 2.400 0 1.900 1.600 3 5.600 2.500 9.300-2-1.500-5.400-1.500-7.400 0z') +
    '<path fill="none" stroke="currentColor" stroke-width="1.500" d="M1.700 11 8.800 17.600M22.300 11l-7.100 6.600"/>' + P('M12 11.200a2.700 2.700 0 1 1 0 5.400 2.700 2.700 0 0 1 0-5.400zM7.800 17.400h8.400l.6 3.200h-1.900l-.4 3.300h-1.900l-.6-2.200-.6 2.200H9.500l-.4-3.300H7.200z'));
  I.add('strike', P('M12 1.500l2 5.600 5.200-3-2.600 5.300 5.900 1.500-5.700 2 3.200 5.100-5.500-2.400L12 22l-2.500-6.400L4 18l3.200-5.100-5.700-2 5.900-1.500L4.800 4.100l5.200 3z'));
})(window.Icons);

/* the three armies: their emblems and their signature troops. An army's emblem is only used on its card; a player's own shape stays the one above. */
(function (I) {
  const P = d => `<path fill="currentColor" fill-rule="evenodd" d="${d}"/>`, dot = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;
  // nine dots in a square, joined by thin lines, the middle one larger
  I.add('lattice', '<path fill="none" stroke="currentColor" stroke-width="1.3" d="M4 4h16v16H4zM4 12h16M12 4v16"/>' + [4, 12, 20].map(x => [4, 12, 20].map(y => dot(x, y, x === 12 && y === 12 ? 4 : 2.6)).join('')).join(''));
  // three rounded swells, each wider than the one on top
  I.add('groundswell', P('M8 7.500C8 1.700 16 1.700 16 7.500zM4.800 14.500c0-6.700 14.400-6.700 14.400 0zM1 22c0-7.300 22-7.300 22 0z'));
  // one owl feather, tip up, notched along its edge
  I.add('hush', P('M20.500 1.200C11.500 2 5.400 7.800 5.300 15.600L2.200 21.900l1.900.9 2.700-5.200c2.500.2 4.900-.4 6.900-1.500l-2-1.200 3.900-.2c1.300-1.100 2.300-2.400 3.100-3.800l-2.300-.5 3.200-1.500c1.100-2.700 1.400-5.500.9-7.700zM8.200 14.200 15.600 6.400l.8.8-7.300 8.200z'));
  // Fortress Tank: a tank with a battlement for a turret and plates over its wheels
  I.add('FTK', P('M4.200 10.600V3h2.300v1.900h2V3h2.400v1.900h2V3h2.300v2.700H23v2.500h-7.800v2.400zM1.200 13.900l2-2.300h17.600l2 2.300zM1.200 14.900h21.600v2.500H1.200zM2.200 18.400h19.600c0 1.900-1.200 3.200-2.900 3.200H5.100c-1.700 0-2.900-1.300-2.900-3.200z'));
  // Mortar Team: a short tube on two legs, a shell just out of it
  I.add('MOR', P('M3.900 17.100 11.200 5.500l4.100 2.600L8 19.700zM1.200 20.600h11v2.400h-11zM12.900 12.900l1.800-1.200 6.500 11.300h-2.500zM16.200 5.300l1.700-3.200L21.300.6l.3 3.700-2.600 2.700z'));
  // Night Jumpers: a wing-shaped canopy, the soldier already firing
  I.add('NJP', P('M.8 8.200C3.600 3.200 7.600 1 12 1s8.400 2.200 11.200 7.200l-3.300 1.100C17.700 7.500 15 6.600 12 6.600s-5.700.9-7.900 2.700z') + '<path fill="none" stroke="currentColor" stroke-width="1.300" d="M3 9l7 6.200M9 7l1.700 6.500M15 7l-1.700 6.500M21 9l-7 6.200"/>' +
    P('M12 12.600a2.200 2.200 0 1 1 0 4.400 2.200 2.200 0 0 1 0-4.400zM9 17.700h6l.5 2.200H23v1.500h-7.300l.3 2H8zM1 19.100l5 1.100-5 1.100z'));
})(window.Icons);

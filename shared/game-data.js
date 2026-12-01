/**
 * ARENA 5 - shared game data (map, weapons, constants).
 * Loaded by the server (CommonJS) and by the browser (global `GAME`).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GAME = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAP_W = 1800;
  var MAP_H = 1200;
  var TICK_RATE = 30;          // server ticks per second
  var PLAYER_RADIUS = 16;
  var PLAYER_SPEED = 270;      // px / s
  var MAX_PLAYERS = 5;

  // ------------------------------------------------------------------
  // MAPA - symetricka arena (4 kvadranty + stred), zdi jako obdelniky
  // ------------------------------------------------------------------
  var WALLS = [
    // okraje mapy
    { x: 0, y: 0, w: MAP_W, h: 40 },
    { x: 0, y: MAP_H - 40, w: MAP_W, h: 40 },
    { x: 0, y: 0, w: 40, h: MAP_H },
    { x: MAP_W - 40, y: 0, w: 40, h: MAP_H },

    // centralni "kriz" - glavni kryt
    { x: 820, y: 470, w: 160, h: 260 },
    { x: 700, y: 580, w: 400, h: 40 },

    // sloupy kolem stredu
    { x: 640, y: 400, w: 56, h: 56 },
    { x: 1104, y: 400, w: 56, h: 56 },
    { x: 640, y: 744, w: 56, h: 56 },
    { x: 1104, y: 744, w: 56, h: 56 },

    // bunkry v rozich (vstup dovnitr)
    // levy horni
    { x: 300, y: 40, w: 40, h: 220 },
    { x: 300, y: 220, w: 220, h: 40 },
    // pravy horni
    { x: 1460, y: 40, w: 40, h: 220 },
    { x: 1280, y: 220, w: 220, h: 40 },
    // levy dolni
    { x: 300, y: 940, w: 40, h: 220 },
    { x: 300, y: 940, w: 220, h: 40 },
    // pravy dolni
    { x: 1460, y: 940, w: 40, h: 220 },
    { x: 1280, y: 940, w: 220, h: 40 },

    // bozni kryty (uprostred lev/boky hranice)
    { x: 40, y: 500, w: 200, h: 40 },
    { x: 40, y: 660, w: 200, h: 40 },
    { x: 1560, y: 500, w: 200, h: 40 },
    { x: 1560, y: 660, w: 200, h: 40 },

    // horni / dolni stredne kryty s pulkou ulicky
    { x: 560, y: 40, w: 40, h: 180 },
    { x: 1200, y: 40, w: 40, h: 180 },
    { x: 560, y: 980, w: 40, h: 180 },
    { x: 1200, y: 980, w: 40, h: 180 },

    // diagonalni kryty v kvadrantech
    { x: 470, y: 470, w: 120, h: 36 },
    { x: 1210, y: 470, w: 120, h: 36 },
    { x: 470, y: 694, w: 120, h: 36 },
    { x: 1210, y: 694, w: 120, h: 36 },

    // male kryty u spawnu
    { x: 150, y: 420, w: 36, h: 120 },
    { x: 1614, y: 420, w: 36, h: 120 },
    { x: 150, y: 660, w: 36, h: 120 },
    { x: 1614, y: 660, w: 36, h: 120 },
    { x: 840, y: 200, w: 120, h: 36 },
    { x: 840, y: 964, w: 120, h: 36 }
  ];

  // 5 spoinych bodu - 4 rohy + stred
  var SPAWNS = [
    { x: 140, y: 140 },
    { x: MAP_W - 140, y: 140 },
    { x: 140, y: MAP_H - 140 },
    { x: MAP_W - 140, y: MAP_H - 140 },
    { x: MAP_W / 2, y: MAP_H - 120 }
  ];

  // ------------------------------------------------------------------
  // ZBRANE
  // ------------------------------------------------------------------
  var WEAPONS = {
    pistol: {
      label: 'Pistol', icon: 'P', color: '#ffd166',
      dmg: 18, pellets: 1, spread: 0.035, speed: 900, cooldown: 0.26,
      ammo: Infinity, auto: false, bulletR: 3, bulletLife: 1.2, kick: 40
    },
    smg: {
      label: 'SMG', icon: 'S', color: '#4cc9f0',
      dmg: 9, pellets: 1, spread: 0.1, speed: 880, cooldown: 0.075,
      ammo: 180, auto: true, bulletR: 3, bulletLife: 1.1, kick: 25
    },
    shotgun: {
      label: 'Drobnohled', icon: 'D', color: '#f3722c',
      dmg: 11, pellets: 7, spread: 0.3, speed: 820, cooldown: 0.72,
      ammo: 30, auto: false, bulletR: 3, bulletLife: 0.5, kick: 160
    },
    sniper: {
      label: 'Ostřelka', icon: 'O', color: '#90e0ef',
      dmg: 72, pellets: 1, spread: 0.004, speed: 1700, cooldown: 1.05,
      ammo: 16, auto: false, bulletR: 4, bulletLife: 1.6, kick: 120, pierce: true
    },
    rocket: {
      label: 'Raketa', icon: 'R', color: '#ef476f',
      dmg: 70, pellets: 1, spread: 0.02, speed: 520, cooldown: 1.35,
      ammo: 6, auto: false, bulletR: 7, bulletLife: 3, kick: 60,
      explosive: 120, selfDmg: 0.4
    }
  };

  // Prepravky se zbranemi na mape (typ = klic z WEAPONS)
  var CRATE_SPAWNS = [
    { x: 480, y: 300, weapon: 'smg' },
    { x: 1320, y: 300, weapon: 'shotgun' },
    { x: 900, y: 340, weapon: 'sniper' },
    { x: 480, y: 900, weapon: 'shotgun' },
    { x: 1320, y: 900, weapon: 'smg' },
    { x: 900, y: 860, weapon: 'rocket' },
    { x: 200, y: 600, weapon: 'sniper' },
    { x: 1600, y: 600, weapon: 'rocket' }
  ];

  // Lekarnicky
  var MEDKIT_SPAWNS = [
    { x: 700, y: 160 },
    { x: 1100, y: 1040 },
    { x: 200, y: 980 },
    { x: 1600, y: 220 }
  ];

  var CRATE_RESPAWN = 20;   // s - doba obnoveni prepravky
  var MEDKIT_RESPAWN = 25;  // s
  var MEDKIT_HEAL = 45;

  return {
    MAP_W: MAP_W, MAP_H: MAP_H, TICK_RATE: TICK_RATE,
    PLAYER_RADIUS: PLAYER_RADIUS, PLAYER_SPEED: PLAYER_SPEED, MAX_PLAYERS: MAX_PLAYERS,
    WALLS: WALLS, SPAWNS: SPAWNS, WEAPONS: WEAPONS,
    CRATE_SPAWNS: CRATE_SPAWNS, MEDKIT_SPAWNS: MEDKIT_SPAWNS,
    CRATE_RESPAWN: CRATE_RESPAWN, MEDKIT_RESPAWN: MEDKIT_RESPAWN, MEDKIT_HEAL: MEDKIT_HEAL
  };
});

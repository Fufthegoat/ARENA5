/**
 * Unitovy test: respawn na nahodne pozici mimo zdi, 10 zabitich = vyhra,
 * konec hry, rematch.
 * Spust: node test/respawn.js
 */
'use strict';
const { Room, pointInWall, KILLS_TO_WIN, RESPAWN_DELAY } = require('../server/server.js');
const G = require('../shared/game-data.js');

const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exit(1); } };

const room = new Room('TEST');
const p1 = room.addPlayer('sock1', 'Alice');
const p2 = room.addPlayer('sock2', 'Bob');
p1.ready = p2.ready = true;
room.start();
assert(room.state === 'playing', 'hra ma bezet');

// spawn ochrana muze jen testovane zpusobit nic (nejdriv ji osetrime)
assert(p2.prot > 0, 'hraci startuji se spawn ochranou');
p2.prot = 0;

// smrt Boba Alicinou spravou
room.damage(p2, 999, p1.id);
assert(!p2.alive, 'Bob je mrtev');
assert(Math.abs(p2.respawn - RESPAWN_DELAY) < 0.001, 'ma 3s respawn timer');
assert(p1.kills === 1, 'Alice ma 1 kill');

// Odbehni simulation o ~RESPAWN_DELAY + kousek navic
const ticks = Math.ceil((RESPAWN_DELAY + 0.2) * G.TICK_RATE);
for (let i = 0; i < ticks; i++) room.tick();

assert(p2.alive, 'Bob po case oziven');
assert(p2.hp === 100, 'plne HP po respawnu');
assert(p2.prot > 0, 'spawn ochranu aktivni');
assert(p2.weapon === 'pistol', 'vracena pistol');
assert(!pointInWall(p2.x, p2.y, G.PLAYER_RADIUS), 'respawn NENI ve zdi');
assert(p2.x > 0 && p2.x < G.MAP_W && p2.y > 0 && p2.y < G.MAP_H, 'respawn uvnitr mapy');
console.log(`respawn OK na (${p2.x.toFixed(0)}, ${p2.y.toFixed(0)}), ochrana ${p2.prot.toFixed(1)}s`);

// 10 zabitich = vyhra
p1.kills = KILLS_TO_WIN - 1;
room.damage(p2, 999, p1.id);
assert(room.state === 'playing', ' jeste hraje (9/10)');
// privolej respawn, at checkWin vidi korektni stav
for (let i = 0; i < ticks; i++) room.tick();
p1.kills = KILLS_TO_WIN;
room.checkWin();
assert(room.state === 'over', 'pri 10 zabiti konci hra');
assert(room.winner === 'Alice', 'vitez Alice');
console.log('vyhra po', KILLS_TO_WIN, 'zabiti OK, vitez:', room.winner);

// rematch
room.start();
assert(room.state === 'playing', 'rematch znovu spusti hru');
assert(p1.kills === 0 && p2.kills === 0 && p2.alive, 'skore resetnuto');
console.log('rematch OK');

// odchoz do lobby
room.toLobby();
assert(room.state === 'lobby' && p1.alive && p1.kills === 0, 'konec hry resetuje vse');
console.log('lobby reset OK');
console.log('RESPAWN TEST OK');

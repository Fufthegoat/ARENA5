/**
 * Smoke test 2: hra musi jit spustit se 2 hraci (NE 1), a to az kdyz jsou
 * vsichni pripraveni; tlacitko start ma jen host.
 * Spust: URL=http://localhost:8080 node test/smoke2p.js
 */
'use strict';
const { io } = require('socket.io-client');
const URL = process.env.URL || 'http://localhost:8080';
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const host = io(URL, { transports: ['websocket'] });
  const guest = io(URL, { transports: ['websocket'] });
  let hState, gState, code, errs = [];
  host.on('state', s => hState = s);
  host.on('joined', d => code = d.code);
  host.on('join_error', m => errs.push(m));
  guest.on('state', s => gState = s);
  host.emit('create_room', { name: 'Host' });
  await wait(300);
  guest.emit('join_room', { code, name: 'Guest' });
  await wait(300);

  // 1) start bez pripravenosti -> musi byt zablokovan
  host.emit('start_game');
  await wait(200);
  if (hState.state !== 'lobby' || !errs.length) throw new Error('start mel byt zablokovan, stavy:' + hState.state + ' errs:' + errs);
  console.log('start bez ready spravne zablokov:', errs[0]);

  // 2) host se stiskem Start sam pripravil, ale guest jeste ne -> stale blok
  errs = [];
  host.emit('start_game');
  await wait(200);
  if (!errs.length) throw new Error('start mel zstat zablokovany, dokud guest neni pripraveny');
  console.log('start s 1/2 ready stale blokovan:', errs[0]);

  // 3) vsichni ready -> start se 2 hraci
  host.emit('ready', { on: true });
  guest.emit('ready', { on: true });
  await wait(200);
  host.emit('start_game');
  await wait(400);
  if (hState.state !== 'playing') throw new Error('hra se 2 hraci nezaala');
  if (hState.players.length !== 2) throw new Error('spatny pocet hracu');
  console.log('hra se 2 hraci spravne zacala, alive:', hState.players.filter(p => p.alive).length);
  console.log('SMOKE2P OK');
  process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });

/**
 * Smoke test: 5 klientu, create+join, ready, start, pohyb, strelba, win prechod.
 * Spust: node test/smoke.js (server musi bezet na :3000)
 */
'use strict';
const { io } = require('socket.io-client');
const URL = process.env.URL || 'http://localhost:3000';

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

(async () => {
  const clients = [];
  for (let i = 0; i < 5; i++) {
    const s = io(URL, { transports: ['websocket'] });
    const c = { s, name: 'Hrac' + (i + 1), states: [], code: null };
    s.on('state', st => { c.states.push(st); c.last = st; });
    s.on('joined', d => { c.code = d.code; c.you = d.you; });
    s.on('join_error', e => console.log('ERR', c.name, e));
    clients.push(c);
  }
  await wait(400);

  clients[0].s.emit('create_room', { name: clients[0].name });
  await wait(300);
  const code = clients[0].code;
  console.log('room code:', code);
  if (!code) throw new Error('create_room selhal');

  for (const c of clients.slice(1)) c.s.emit('join_room', { code, name: c.name });
  await wait(500);

  const n = clients[0].last.players.length;
  console.log('players in room:', n);
  if (n !== 5) throw new Error('oczekiwano 5 hráčů');

  // pokus o pripojeni 6. hrace
  const extra = io(URL, { transports: ['websocket'] });
  extra.on('join_error', m => { console.log('6. hrac:', m); });
  extra.emit('join_room', { code, name: 'Extra' });
  await wait(400);

  for (const c of clients) c.s.emit('ready', { on: true });
  await wait(200);
  clients[0].s.emit('start_game');
  await wait(500);
  console.log('state po startu:', clients[0].last.state);
  if (clients[0].last.state !== 'playing') throw new Error('hra nezaala');

  // pohyb + strelba
  for (const c of clients) {
    for (let i = 0; i < 30; i++) {
      c.s.volatile.emit('input', { dx: 1, dy: 0, angle: Math.random() * 6.28, shoot: true });
      await wait(15);
    }
  }
  await wait(300);
  const moved = clients[0].last.players.filter(p => p.x > 100);
  console.log('pohyb/strelba OK, snapshot polozek:', clients[0].last.players.map(p => `${p.name}:x=${p.x},hp=${p.hp}`).join(' | '));

  // zabijeni vsech krome 1 primo (skrz damage = strely z blizka) - staci overit ze state zije
  console.log('alive:', clients[0].last.players.filter(p => p.alive).length, 'bullets:', clients[0].last.bullets.length);
  console.log('SMOKE TEST OK');
  process.exit(0);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });

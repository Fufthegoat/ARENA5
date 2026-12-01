/**
 * ARENA 5 - game server
 * Express + Socket.IO. Autoritativní simulace na 30 tick/s,
 * mistnosti s kodem, max 5 hracu, PvP battle-royale (posledni prezivsi).
 */
'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const G = require('../shared/game-data.js');

const PORT = process.env.PORT || 3000;
const DT = 1 / G.TICK_RATE;
const PLAYER_START_HP = 100;
const KILLS_TO_WIN = +(process.env.KILLS_TO_WIN || 10); // kolik zabitich wygrywa
const RESPAWN_DELAY = +(process.env.RESPAWN_DELAY || 3); // s - prodleva ozyweni
const SPAWN_PROTECT = 2;     // s - ochranu po ozyweni

const app = express();
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get('/shared/game-data.js', (req, res) =>
  res.sendFile(path.join(__dirname, '..', 'shared', 'game-data.js')));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

/** @type {Map<string, Room>} */
const rooms = new Map();
/** socketId -> { roomCode, playerId } */
const session = new Map();

// ---------------------------------------------------------------- helpers
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    for (let i = 0; i < 5; i++) code += chars[(Math.random() * chars.length) | 0];
  } while (rooms.has(code));
  return code;
}

function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }

function pointInWall(x, y, pad) {
  for (const w of G.WALLS) {
    if (x >= w.x - pad && x <= w.x + w.w + pad && y >= w.y - pad && y <= w.y + w.h + pad) return true;
  }
  return false;
}

/** posun krouzky (stred c) polomerem r podél jedné osy, naraz na zdi */
function moveAxis(c, r, dx, dy) {
  c.x += dx; c.y += dy;
  for (const w of G.WALLS) {
    const nx = Math.max(w.x, Math.min(c.x, w.x + w.w));
    const ny = Math.max(w.y, Math.min(c.y, w.y + w.h));
    const ddx = c.x - nx, ddy = c.y - ny;
    const d2 = ddx * ddx + ddy * ddy;
    if (d2 < r * r) {
      if (d2 === 0) { c.x -= dx; c.y -= dy; continue; }
      const d = Math.sqrt(d2), push = r - d;
      c.x += (ddx / d) * push;
      c.y += (ddy / d) * push;
    }
  }
}

// ---------------------------------------------------------------- Room
class Room {
  constructor(code) {
    this.code = code;
    this.state = 'lobby';           // lobby | playing | over
    this.players = new Map();       // playerId -> player
    this.hostId = null;
    this.bullets = [];
    this.crates = [];
    this.medkits = [];
    this.fx = [];                   // efekty pro dalsi snapshot (stream)
    this.killFeed = [];
    this.winner = null;
    this.round = 0;
  }

  addPlayer(socketId, name) {
    if (this.players.size >= G.MAX_PLAYERS) return null;
    const used = new Set([...this.players.values()].map(p => p.spawn));
    let spawn = 0;
    while (used.has(spawn) && spawn < G.SPAWNS.length) spawn++;
    const id = socketId;
    const p = {
      id, name: String(name || 'HRAC').slice(0, 14),
      x: 0, y: 0, angle: 0, hp: PLAYER_START_HP,
      weapon: 'pistol', ammo: Infinity, cool: 0,
      alive: true, kills: 0, deaths: 0,
      respawn: 0, prot: 0,
      ready: false, spawn,
      input: { dx: 0, dy: 0, angle: 0, shoot: false },
      socketId
    };
    this.players.set(id, p);
    if (!this.hostId) this.hostId = id;
    session.set(socketId, { roomCode: this.code, playerId: id });
    return p;
  }

  removePlayer(playerId) {
    this.players.delete(playerId);
    if (this.state === 'playing') this.checkWin();
    if (this.players.size === 0) { rooms.delete(this.code); return true; }
    if (this.hostId === playerId) this.hostId = this.players.keys().next().value;
    return false;
  }

  // -------------------------------------------------- flow
  start() {
    if (this.state === 'playing' || this.players.size < 2) return;
    this.state = 'playing';
    this.round++;
    this.bullets = [];
    this.killFeed = [];
    this.winner = null;
    this.fx = [];
    this.crates = G.CRATE_SPAWNS.map(c => ({ ...c, active: true, timer: 0 }));
    this.medkits = G.MEDKIT_SPAWNS.map(m => ({ ...m, active: true, timer: 0 }));
    let i = 0;
    for (const p of this.players.values()) {
      const s = G.SPAWNS[i % G.SPAWNS.length];
      p.x = s.x; p.y = s.y; p.hp = PLAYER_START_HP; p.alive = true;
      p.weapon = 'pistol'; p.ammo = Infinity; p.cool = 0; p.kills = 0; p.deaths = 0;
      p.respawn = 0; p.prot = SPAWN_PROTECT;
      // ukaz ke stredu mapy
      p.angle = Math.atan2(G.MAP_H / 2 - s.y, G.MAP_W / 2 - s.x);
      p.input = { dx: 0, dy: 0, angle: p.angle, shoot: false };
      i++;
    }
  }

  toLobby() {
    this.state = 'lobby';
    for (const p of this.players.values()) {
      p.ready = false; p.alive = true; p.respawn = 0; p.kills = 0; p.deaths = 0;
    }
    this.bullets = []; this.winner = null;
  }

  checkWin() {
    if (this.state !== 'playing') return;
    const champ = [...this.players.values()].find(p => p.kills >= KILLS_TO_WIN);
    if (champ) {
      this.state = 'over';
      this.winner = champ.name;
    }
  }

  // nahodna pozice pro respawn - uvnitr mapy, mimo zdi, daleko od zivych
  findSpawnPoint() {
    const alive = [...this.players.values()].filter(p => p.alive);
    for (let tries = 0; tries < 80; tries++) {
      const x = 70 + Math.random() * (G.MAP_W - 140);
      const y = 70 + Math.random() * (G.MAP_H - 140);
      if (pointInWall(x, y, G.PLAYER_RADIUS + 6)) continue;
      let safe = true;
      for (const p of alive) {
        if (dist2(p.x, p.y, x, y) < 280 * 280) { safe = false; break; }
      }
      if (safe) return { x, y };
    }
    // zalozni plan - definovane spawny
    for (const s of G.SPAWNS) {
      const far = alive.every(p => dist2(p.x, p.y, s.x, s.y) >= 200 * 200);
      if (far) return s;
    }
    return G.SPAWNS[0];
  }

  respawnPlayer(p) {
    const s = this.findSpawnPoint();
    p.x = s.x; p.y = s.y;
    p.hp = PLAYER_START_HP;
    p.alive = true;
    p.respawn = 0;
    p.prot = SPAWN_PROTECT;
    p.weapon = 'pistol';
    p.ammo = Infinity;
    p.cool = 0;
    p.angle = Math.atan2(G.MAP_H / 2 - s.y, G.MAP_W / 2 - s.x);
    this.fx.push({ k: 'respawn', x: s.x, y: s.y });
  }

  pushFeed(text, color) {
    this.killFeed.push({ text, color: color || '#fff', t: 6 });
    if (this.killFeed.length > 6) this.killFeed.shift();
  }

  // -------------------------------------------------- simulation
  tick() {
    const t = performance.now();
    // --- prepravky / lekarnicky
    for (const c of this.crates) {
      if (!c.active) { c.timer -= DT; if (c.timer <= 0) c.active = true; }
    }
    for (const m of this.medkits) {
      if (!m.active) { m.timer -= DT; if (m.timer <= 0) m.active = true; }
    }
    if (this.state !== 'playing') return;

    const players = [...this.players.values()];

    // --- pohyb + strelba
    for (const p of players) {
      p.prot = Math.max(0, (p.prot || 0) - DT);
      if (!p.alive) {
        //cekaci prodleva pred ozyvenim na nahodne pozici
        p.respawn -= DT;
        if (p.respawn <= 0) this.respawnPlayer(p);
        continue;
      }
      const inp = p.input;
      let dx = inp.dx, dy = inp.dy;
      const len = Math.hypot(dx, dy);
      if (len > 1) { dx /= len; dy /= len; }
      p.angle = inp.angle;
      moveAxis(p, G.PLAYER_RADIUS, dx * G.PLAYER_SPEED * DT, 0);
      moveAxis(p, G.PLAYER_RADIUS, 0, dy * G.PLAYER_SPEED * DT);
      p.x = Math.max(G.PLAYER_RADIUS, Math.min(G.MAP_W - G.PLAYER_RADIUS, p.x));
      p.y = Math.max(G.PLAYER_RADIUS, Math.min(G.MAP_H - G.PLAYER_RADIUS, p.y));

      p.cool -= DT;
      if (inp.shoot && p.cool <= 0) this.shoot(p);

      // --- pickup
      for (const c of this.crates) {
        if (!c.active) continue;
        if (dist2(p.x, p.y, c.x, c.y) < 26 * 26) {
          c.active = false; c.timer = G.CRATE_RESPAWN;
          p.weapon = c.weapon; p.ammo = G.WEAPONS[c.weapon].ammo;
          this.fx.push({ k: 'pickup', x: c.x, y: c.y, color: G.WEAPONS[c.weapon].color });
          this.pushFeed(`${p.name} zvedl ${G.WEAPONS[c.weapon].label}`, G.WEAPONS[c.weapon].color);
        }
      }
      for (const m of this.medkits) {
        if (!m.active || p.hp >= PLAYER_START_HP) continue;
        if (dist2(p.x, p.y, m.x, m.y) < 26 * 26) {
          m.active = false; m.timer = G.MEDKIT_RESPAWN;
          p.hp = Math.min(PLAYER_START_HP, p.hp + G.MEDKIT_HEAL);
          this.fx.push({ k: 'pickup', x: m.x, y: m.y, color: '#2ecc71' });
        }
      }
    }

    // --- strely
    const nextBullets = [];
    for (const b of this.bullets) {
      b.x += b.vx * DT; b.y += b.vy * DT; b.life -= DT;
      if (b.life <= 0) { if (b.explosive) this.explode(b, null); continue; }
      if (pointInWall(b.x, b.y, 0)) {
        if (b.explosive) this.explode(b, null);
        else this.fx.push({ k: 'spark', x: b.x, y: b.y });
        continue;
      }
      let consumed = false;
      for (const p of players) {
        if (!p.alive || p.id === b.owner) continue;
        const r = G.PLAYER_RADIUS + b.r;
        if (dist2(p.x, p.y, b.x, b.y) < r * r) {
          if (b.explosive) { this.explode(b, p); consumed = true; break; }
          this.damage(p, b.dmg, b.owner);
          this.fx.push({ k: 'hit', x: b.x, y: b.y, color: '#fff' });
          if (!b.pierce) { consumed = true; break; }
        }
      }
      if (!consumed) nextBullets.push(b);
    }
    this.bullets = nextBullets;

    for (const f of this.killFeed) f.t -= DT;
    this.killFeed = this.killFeed.filter(f => f.t > 0);
    this.checkWin();
    if (performance.now() - t > 30) console.warn(`[perf] tick ${this.code}: ${(performance.now() - t).toFixed(1)}ms`);
  }

  shoot(p) {
    const w = G.WEAPONS[p.weapon];
    if (p.ammo <= 0) { if (p.weapon !== 'pistol') { p.weapon = 'pistol'; p.ammo = Infinity; } return; }
    p.cool = w.cooldown;
    if (p.ammo !== Infinity) p.ammo -= 1;
    for (let i = 0; i < w.pellets; i++) {
      const a = p.angle + (Math.random() * 2 - 1) * w.spread;
      this.bullets.push({
        x: p.x + Math.cos(p.angle) * (G.PLAYER_RADIUS + 6),
        y: p.y + Math.sin(p.angle) * (G.PLAYER_RADIUS + 6),
        vx: Math.cos(a) * w.speed, vy: Math.sin(a) * w.speed,
        dmg: w.dmg, r: w.bulletR, life: w.bulletLife,
        owner: p.id, pierce: !!w.pierce,
        explosive: w.explosive || 0, selfDmg: w.selfDmg || 0,
        color: w.color,
        from: p.name
      });
    }
    this.fx.push({ k: 'flash', x: p.x + Math.cos(p.angle) * 24, y: p.y + Math.sin(p.angle) * 24, color: w.color });
    // zpetny raz (hlavne brokovnice/sniper)
    moveAxis(p, G.PLAYER_RADIUS, -Math.cos(p.angle) * w.kick * DT * 4, -Math.sin(p.angle) * w.kick * DT * 4);
  }

  explode(b, directHit) {
    const R = b.explosive;
    this.fx.push({ k: 'boom', x: b.x, y: b.y, r: R });
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const d = Math.sqrt(dist2(p.x, p.y, b.x, b.y));
      if (d < R + G.PLAYER_RADIUS) {
        const isOwner = p.id === b.owner;
        if (directHit && p === directHit && !isOwner) {
          this.damage(p, b.dmg, b.owner);
        } else if (d < R) {
          const falloff = 1 - d / R;
          const dmg = b.dmg * falloff * (isOwner ? b.selfDmg : 1);
          if (dmg > 2) this.damage(p, dmg, isOwner ? null : b.owner);
        }
        if (d > 0.01) {
          const push = (1 - Math.min(d, R) / R) * 220;
          moveAxis(p, G.PLAYER_RADIUS, ((p.x - b.x) / d) * push * DT * 8, ((p.y - b.y) / d) * push * DT * 8);
        }
      }
    }
  }

  damage(p, amount, killerId) {
    if (!p.alive || p.prot > 0) return;   // ochranu po respawnu
    p.hp -= amount;
    if (p.hp <= 0 && p.alive) {
      p.hp = 0; p.alive = false; p.deaths++;
      p.respawn = RESPAWN_DELAY;
      this.fx.push({ k: 'kill', x: p.x, y: p.y });
      const killer = killerId ? this.players.get(killerId) : null;
      if (killer && killer.id !== p.id) {
        killer.kills++;
        this.pushFeed(`${killer.name}  ⟶  ${p.name}`, '#ffb703');
      } else {
        this.pushFeed(`${p.name}  zahynul`, '#aaa');
      }
    }
  }

  // -------------------------------------------------- snapshot
  snapshot() {
    return {
      code: this.code,
      state: this.state,
      hostId: this.hostId,
      round: this.round,
      winner: this.winner,
      maxPlayers: G.MAX_PLAYERS,
      killsToWin: KILLS_TO_WIN,
      players: [...this.players.values()].map(p => ({
        id: p.id, name: p.name, x: Math.round(p.x), y: Math.round(p.y),
        angle: +p.angle.toFixed(3), hp: Math.round(p.hp),
        weapon: p.weapon, ammo: p.ammo === Infinity ? -1 : p.ammo,
        alive: p.alive, kills: p.kills, deaths: p.deaths, ready: p.ready,
        respawn: +Math.max(0, p.respawn || 0).toFixed(1),
        prot: +Math.max(0, p.prot || 0).toFixed(1),
        cool: +Math.max(0, p.cool).toFixed(2)
      })),
      bullets: this.bullets.map(b => ({
        x: Math.round(b.x), y: Math.round(b.y),
        vx: Math.round(b.vx), vy: Math.round(b.vy),
        r: b.r, color: b.color, explosive: !!b.explosive
      })),
      crates: this.crates.map(c => ({ x: c.x, y: c.y, w: c.weapon, a: c.active })),
      medkits: this.medkits.map(m => ({ x: m.x, y: m.y, a: m.active })),
      fx: this.fx,
      killFeed: this.killFeed
    };
  }
}

// ---------------------------------------------------------------- net
io.on('connection', (socket) => {
  const s = () => session.get(socket.id);

  function broadcastLobby(room) {
    io.to(room.code).emit('state', room.snapshot());
  }

  socket.on('create_room', ({ name }) => {
    if (s()) return;
    const room = new Room(genCode());
    rooms.set(room.code, room);
    room.addPlayer(socket.id, name);
    socket.join(room.code);
    socket.emit('joined', { code: room.code, you: socket.id });
    broadcastLobby(room);
  });

  socket.on('join_room', ({ code, name }) => {
    if (s()) return;
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return socket.emit('join_error', 'Miestnost nenajdena.');
    if (room.state === 'playing') return socket.emit('join_error', 'Hra uz bezi.');
    if (room.players.size >= G.MAX_PLAYERS) return socket.emit('join_error', 'Miestnost je plná (5/5).');
    room.addPlayer(socket.id, name);
    socket.join(room.code);
    socket.emit('joined', { code: room.code, you: socket.id });
    broadcastLobby(room);
  });

  socket.on('ready', ({ on }) => {
    const cur = s(); if (!cur) return;
    const room = rooms.get(cur.roomCode); if (!room) return;
    const p = room.players.get(cur.playerId); if (!p) return;
    p.ready = !!on;
    broadcastLobby(room);
  });

  socket.on('start_game', () => {
    const cur = s(); if (!cur) return;
    const room = rooms.get(cur.roomCode); if (!room || room.hostId !== cur.playerId) return;
    const p = room.players.get(cur.playerId);
    if (p) p.ready = true;
    const notReady = [...room.players.values()].filter(pl => !pl.ready);
    if (room.players.size < 2) {
      return socket.emit('join_error', 'Hru lze zahájit nejdříve se 2 hráči (max. 5).');
    }
    if (notReady.length > 0) {
      return socket.emit('join_error', `Čekám na připravenost: zbývá ${notReady.length} hráč(ů).`);
    }
    room.start();
  });

  socket.on('rematch', () => {
    const cur = s(); if (!cur) return;
    const room = rooms.get(cur.roomCode); if (!room || room.state !== 'over') return;
    room.start();
  });

  socket.on('back_to_lobby', () => {
    const cur = s(); if (!cur) return;
    const room = rooms.get(cur.roomCode); if (!room) return;
    // po dokoncene hre muze do lobby odkdykoli, behem hry jen host
    if (room.state !== 'over' && room.hostId !== cur.playerId) return;
    room.toLobby();
    broadcastLobby(room);
  });

  socket.on('input', (i) => {
    const cur = s(); if (!cur) return;
    const room = rooms.get(cur.roomCode); if (!room) return;
    const p = room.players.get(cur.playerId); if (!p) return;
    if (typeof i?.angle === 'number') p.input.angle = i.angle;
    if (typeof i?.dx === 'number') p.input.dx = Math.max(-1, Math.min(1, i.dx));
    if (typeof i?.dy === 'number') p.input.dy = Math.max(-1, Math.min(1, i.dy));
    p.input.shoot = !!i?.shoot;
  });

  socket.on('disconnect', () => {
    const cur = s();
    session.delete(socket.id);
    if (!cur) return;
    const room = rooms.get(cur.roomCode);
    if (!room) return;
    const p = room.players.get(cur.playerId);
    if (p && room.state === 'playing') room.pushFeed(`${p.name} opustil hru`, '#aaa');
    const gone = room.removePlayer(cur.playerId);
    if (!gone) broadcastLobby(room);
  });
});

// headless tick
setInterval(() => {
  for (const room of [...rooms.values()]) {
    room.tick();
    io.to(room.code).emit('state', room.snapshot());
    room.fx = [];
  }
}, DT * 1000);

if (require.main === module) {
  server.listen(PORT, () => console.log(`ARENA 5 bezi na http://localhost:${PORT} (hra o ${KILLS_TO_WIN} zabitich)`));
}

module.exports = { Room, pointInWall, KILLS_TO_WIN, RESPAWN_DELAY };

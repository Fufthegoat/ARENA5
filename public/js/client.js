/**
 * ARENA 5 - klient
 * Render na canvasu, interpolace snapshotu, WASD + míšení myší, HUD, minimapa.
 */
'use strict';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d');
const mini = $('minimap');
const mctx = mini.getContext('2d');

const socket = io();

// ---------- stav ----------
let myId = null;
let roomCode = null;
let state = null;          // posledni snapshot
let prevPlayers = new Map(); // interpolace
let nextPlayers = new Map();
let lastStateAt = 0;
const keys = {};
let mouse = { x: innerWidth / 2, y: innerHeight / 2 };
let mouseDown = false;
let cam = { x: 0, y: 0 };
let shake = 0;
const particles = [];      // lokalni FX z snapshotu
const flash = { a: 0 };    // cerveny okraj pri zasahu

const COLORS = ['#e63946', '#4cc9f0', '#90e0ef', '#ffb703', '#b5e48c', '#f72585', '#f3722c'];
function playerColor(id) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

// ---------- UI: lobby ----------
function show(el, on) { el.classList.toggle('hidden', !on); }
function err(msg) {
  const box = $('roomBox').classList.contains('hidden') ? $('err') : $('err2');
  box.textContent = msg || '';
  if (msg) setTimeout(() => { if (box.textContent === msg) box.textContent = ''; }, 4000);
}

$('btnCreate').onclick = () => {
  const name = $('name').value.trim() || 'HRAC';
  localStorage.setItem('a5name', name);
  socket.emit('create_room', { name });
};
$('btnJoin').onclick = () => {
  const name = $('name').value.trim() || 'HRAC';
  localStorage.setItem('a5name', name);
  socket.emit('join_room', { code: $('joinCode').value, name });
};
$('name').value = localStorage.getItem('a5name') || '';
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnCreate').click(); });

$('btnReady').onclick = () => {
  const me = state?.players.find(p => p.id === myId);
  socket.emit('ready', { on: !me?.ready });
};
$('btnStart').onclick = () => socket.emit('start_game');
$('btnLeave').onclick = () => location.reload();
$('btnAgain').onclick = () => socket.emit('back_to_lobby');
$('btnRematch').onclick = () => socket.emit('rematch');

socket.on('joined', (d) => {
  myId = d.you; roomCode = d.code;
  show($('lobbyMain'), false);
  show($('roomBox'), true);
  $('roomCode').textContent = d.code;
});
socket.on('join_error', err);

function renderLobby() {
  const box = $('playerList');
  box.innerHTML = '';
  state.players.forEach((p, i) => {
    const div = document.createElement('div');
    div.className = 'p';
    const tags = [];
    if (p.id === state.hostId) tags.push('<span class="tag host">HOST</span>');
    if (p.ready) tags.push('<span class="tag rdy">PŘIPRAVEN</span>');
    if (p.id === myId) tags.push('<span class="tag">TY</span>');
    div.innerHTML = `<span style="color:${playerColor(p.id)}">● ${p.name}</span><span>${tags.join(' ')}</span>`;
    box.appendChild(div);
  });
  for (let i = state.players.length; i < state.maxPlayers; i++) {
    const div = document.createElement('div');
    div.className = 'p';
    div.innerHTML = `<span style="color:#3a465e">— volná pozice —</span><span class="tag full">${i + 1}/5</span>`;
    box.appendChild(div);
  }
  const me = state.players.find(p => p.id === myId);
  const rb = $('btnReady');
  rb.textContent = me?.ready ? 'Připraven ✅' : 'Připraven?';
  rb.classList.toggle('ready-on', !!me?.ready);

  // pripravenost ostatnich (host se pripravi stiskem Start)
  const readyN = state.players.filter(p => p.ready).length;
  const canStart = state.players.length >= 2 &&
    state.players.every(p => p.ready || p.id === state.hostId);
  const isHost = state.hostId === myId;
  const btn = $('btnStart');
  show(btn, isHost && state.players.length >= 2);
  btn.disabled = !canStart;
  $('readyHint').textContent = isHost
    ? (canStart
      ? 'Všichni připraveni — můžete zahájit hru.'
      : `Připraveno ${readyN}/${state.players.length} · hru lze zahájit od 2 hráčů, všichni musí být připraveni.`)
    : `Připraveno ${readyN}/${state.players.length} · až všichni kliknou na Připraven, host zahájí hru.`;
}

// ---------- sit -----
let sendAcc = 0;
function sendInput(dt) {
  sendAcc += dt;
  if (sendAcc < 1 / 30) return;
  sendAcc = 0;
  let dx = (keys['d'] || keys['arrowright'] ? 1 : 0) - (keys['a'] || keys['arrowleft'] ? 1 : 0);
  let dy = (keys['s'] || keys['arrowdown'] ? 1 : 0) - (keys['w'] || keys['arrowup'] ? 1 : 0);
  const me = nextPlayers.get(myId);
  const angle = me ? Math.atan2(mouse.y - innerHeight / 2, mouse.x - innerWidth / 2) : 0;
  socket.volatile.emit('input', { dx, dy, angle, shoot: mouseDown });
}

socket.on('state', (s) => {
  // interpolace
  prevPlayers = nextPlayers;
  nextPlayers = new Map(s.players.map(p => [p.id, p]));
  lastStateAt = performance.now();

  const wasPlaying = state?.state;
  state = s;

  // FX
  for (const f of s.fx) spawnFx(f);
  const me = s.players.find(p => p.id === myId);
  if (me && s.state === 'playing' && !me.alive && wasPlaying === 'playing') {
    // smrt
  }

  // prepnuti obrazovek
  if (s.state === 'lobby') {
    show($('lobby'), true); show($('over'), false); show($('hud'), false); show($('died'), false);
    if (roomCode) renderLobby();
  } else if (s.state === 'playing') {
    show($('lobby'), false); show($('over'), false); show($('hud'), true);
    const dead = !!me && !me.alive;
    show($('died'), dead);
    if (dead) $('respawnTxt').textContent = `Respawn za ${me.respawn.toFixed(1)} s…`;
    renderFeed(s);
  } else if (s.state === 'over') {
    show($('hud'), false); show($('died'), false);
    show($('over'), true);
    renderScore(s);
  }
});

function renderFeed(s) {
  $('feed').innerHTML = s.killFeed
    .map(f => `<div style="color:${f.color};opacity:${Math.min(1, f.t / 2)}">${f.text}</div>`).join('');
  const best = s.players.reduce((a, b) => (b.kills > (a?.kills ?? -1) ? b : a), null);
  $('aliveCtn').textContent = best
    ? `☠ ${best.kills} / ${s.killsToWin} — nejlepší ${best.name}` : '';
}

function renderScore(s) {
  const sorted = [...s.players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  $('winTitle').innerHTML = s.winner ? `🏆 <span>${s.winner}</span> VÍTĚZÍ` : 'KONEC';
  $('winSub').textContent = s.winner ? `${s.killsToWin} zabití — konec zápasu` : '';
  $('scoreboard').innerHTML = `
    <div class="r head"><span>#</span><span>Hráč</span><span>Zabití</span><span>Smrti</span></div>` +
    sorted.map((p, i) => `
    <div class="r ${p.id === myId ? 'me' : ''}">
      <span>${i + 1}.</span><span class="n">${p.name}</span>
      <span class="k">${p.kills} / ${s.killsToWin}</span><span>${p.deaths}</span>
    </div>`).join('');
}

// ---------- FX ----------
function spawnFx(f) {
  if (f.k === 'spark' || f.k === 'hit' || f.k === 'flash') {
    const n = f.k === 'flash' ? 3 : 6;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 160;
      particles.push({ x: f.x, y: f.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: .25, max: .25, r: 2, color: f.color || '#fff' });
    }
  } else if (f.k === 'kill') {
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 260;
      particles.push({ x: f.x, y: f.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: .6, max: .6, r: 2 + Math.random() * 3, color: '#e63946' });
    }
    const me = state?.players.find(p => p.id === myId);
    if (me && Math.hypot(me.x - f.x, me.y - f.y) < 500) shake = Math.max(shake, 6);
  } else if (f.k === 'boom') {
    particles.push({ x: f.x, y: f.y, vx: 0, vy: 0, life: .45, max: .45, ring: f.r, color: '#ffb703' });
    const me = state?.players.find(p => p.id === myId);
    if (me && Math.hypot(me.x - f.x, me.y - f.y) < 400) shake = Math.max(shake, 14);
  } else if (f.k === 'pickup') {
    particles.push({ x: f.x, y: f.y, vx: 0, vy: 0, life: .4, max: .4, ring: 34, color: f.color });
  } else if (f.k === 'respawn') {
    particles.push({ x: f.x, y: f.y, vx: 0, vy: 0, life: .6, max: .6, ring: 60, color: '#8ecae6' });
  }
}

// ---------- vstupy ----------
addEventListener('keydown', e => { keys[e.key.toLowerCase()] = true; });
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
addEventListener('mousedown', e => { if (e.button === 0) mouseDown = true; });
addEventListener('mouseup', () => mouseDown = false);
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('blur', () => { mouseDown = false; for (const k in keys) keys[k] = false; });

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}
addEventListener('resize', resize);
resize();

// ---------- render ----------
function render(dt) {
  ctx.fillStyle = '#0b0e14';
  ctx.fillRect(0, 0, innerWidth, innerHeight);
  if (!state || state.state === 'lobby') return;

  const me = state.players.find(p => p.id === myId);
  const focus = me || state.players.find(p => p.alive) || state.players[0];

  // interpolace pozic mezi snapshoty
  const t = Math.min(1, (performance.now() - lastStateAt) / (1000 / GAME.TICK_RATE));
  const pos = new Map();
  for (const [id, np] of nextPlayers) {
    const pp = prevPlayers.get(id) || np;
    pos.set(id, { x: pp.x + (np.x - pp.x) * t, y: pp.y + (np.y - pp.y) * t });
  }

  // kamera sleduje tebe, clamp na mapu
  const viewW = innerWidth, viewH = innerHeight;
  const fx = focus ? (pos.get(focus.id)?.x ?? focus.x) : GAME.MAP_W / 2;
  const fy = focus ? (pos.get(focus.id)?.y ?? focus.y) : GAME.MAP_H / 2;
  const tx = Math.max(viewW / 2, Math.min(GAME.MAP_W - viewW / 2, fx));
  const ty = Math.max(viewH / 2, Math.min(GAME.MAP_H - viewH / 2, fy));
  cam.x += (tx - cam.x) * Math.min(1, dt * 8);
  cam.y += (ty - cam.y) * Math.min(1, dt * 8);
  if (viewW > GAME.MAP_W) cam.x = GAME.MAP_W / 2;
  if (viewH > GAME.MAP_H) cam.y = GAME.MAP_H / 2;

  shake = Math.max(0, shake - dt * 30);
  const sx = (Math.random() * 2 - 1) * shake, sy = (Math.random() * 2 - 1) * shake;

  ctx.save();
  ctx.translate(viewW / 2 - cam.x + sx, viewH / 2 - cam.y + sy);

  drawFloor();
  drawPickups();
  drawWalls();
  drawPlayers(t);
  drawBullets();
  drawParticles(dt);
  drawCrosshair(focus);

  ctx.restore();

  drawHud(me);
  drawMinimap();

  // cerveny okraj pri niske HP / zasahu
  if (me && me.alive && me.hp < 35) flash.a = Math.max(flash.a, 0.25);
  flash.a = Math.max(0, flash.a - dt * 0.8);
  if (flash.a > 0) {
    const g = ctx.createRadialGradient(viewW / 2, viewH / 2, Math.min(viewW, viewH) * 0.35, viewW / 2, viewH / 2, Math.max(viewW, viewH) * 0.7);
    g.addColorStop(0, 'rgba(239,71,111,0)');
    g.addColorStop(1, `rgba(239,71,111,${flash.a})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, viewW, viewH);
  }
}

function drawFloor() {
  // zaklad
  ctx.fillStyle = '#121826';
  ctx.fillRect(0, 0, GAME.MAP_W, GAME.MAP_H);
  // sablovita mesa
  const S = 120;
  ctx.fillStyle = '#151d2e';
  for (let gy = 0; gy < GAME.MAP_H / S; gy++)
    for (let gx = 0; gx < GAME.MAP_W / S; gx++)
      if ((gx + gy) % 2 === 0) ctx.fillRect(gx * S, gy * S, S, S);
  // mriežka
  ctx.strokeStyle = 'rgba(80,110,160,.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= GAME.MAP_W; x += 60) { ctx.moveTo(x, 0); ctx.lineTo(x, GAME.MAP_H); }
  for (let y = 0; y <= GAME.MAP_H; y += 60) { ctx.moveTo(0, y); ctx.lineTo(GAME.MAP_W, y); }
  ctx.stroke();
  // stredove logo
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = '#ffb703';
  ctx.font = '900 260px system-ui';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('A5', GAME.MAP_W / 2, GAME.MAP_H / 2);
  ctx.restore();
}

function drawWalls() {
  for (const w of GAME.WALLS) {
    // stín
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.fillRect(w.x + 5, w.y + 7, w.w, w.h);
    // telo
    const g = ctx.createLinearGradient(w.x, w.y, w.x, w.y + w.h);
    g.addColorStop(0, '#33415e');
    g.addColorStop(1, '#232e46');
    ctx.fillStyle = g;
    ctx.fillRect(w.x, w.y, w.w, w.h);
    // horni hrana
    ctx.fillStyle = 'rgba(140,170,220,.18)';
    ctx.fillRect(w.x, w.y, w.w, 3);
  }
}

function drawPickups() {
  const pulse = 1 + Math.sin(performance.now() / 260) * 0.08;
  for (const c of state.crates) {
    ctx.globalAlpha = c.a ? 1 : 0.18;
    const wp = GAME.WEAPONS[c.w];
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.scale(pulse, pulse);
    ctx.shadowColor = wp.color; ctx.shadowBlur = c.a ? 18 : 0;
    ctx.fillStyle = '#0d1320';
    ctx.strokeStyle = wp.color; ctx.lineWidth = 2;
    roundRect(-16, -16, 32, 32, 6); ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = wp.color;
    ctx.font = '900 18px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(wp.icon, 0, 1);
    ctx.restore();
  }
  for (const m of state.medkits) {
    ctx.globalAlpha = m.a ? 1 : 0.18;
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.scale(pulse, pulse);
    ctx.shadowColor = '#2ecc71'; ctx.shadowBlur = m.a ? 16 : 0;
    ctx.fillStyle = '#f4fbf6';
    roundRect(-14, -14, 28, 28, 6); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#2ecc71';
    ctx.fillRect(-3, -9, 6, 18); ctx.fillRect(-9, -3, 18, 6);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawPlayers(t) {
  for (const p of state.players) {
    const pos2 = posNow(p.id);
    if (!pos2) continue;
    const col = playerColor(p.id);
    ctx.save();
    ctx.translate(pos2.x, pos2.y);

    if (!p.alive) {
      // hromada
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#3a1218';
      ctx.beginPath(); ctx.ellipse(0, 0, 22, 14, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7a2733';
      ctx.font = '700 12px system-ui'; ctx.textAlign = 'center';
      ctx.fillText(p.name, 0, -20);
      ctx.restore();
      continue;
    }

    // palebny kužel pri namireni (jen ja)
    if (p.id === myId) {
      ctx.globalAlpha = 0.07;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 240, p.angle - 0.05, p.angle + 0.05);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // stín
    ctx.fillStyle = 'rgba(0,0,0,.4)';
    ctx.beginPath(); ctx.ellipse(2, 4, 16, 13, 0, 0, Math.PI * 2); ctx.fill();

    // telo
    ctx.rotate(p.angle);
    // kánon
    ctx.fillStyle = '#dfe7f3';
    const cooling = p.cool > 0;
    ctx.fillRect(6, -3.5, 18, 7);
    // glavni telo
    const grd = ctx.createRadialGradient(-4, -4, 2, 0, 0, 16);
    grd.addColorStop(0, lighten(col, 30));
    grd.addColorStop(1, col);
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = p.id === myId ? '#fff' : 'rgba(0,0,0,.5)';
    ctx.stroke();
    // eye-směr
    ctx.fillStyle = '#0b0e14';
    ctx.beginPath(); ctx.arc(6, 0, 4, 0, Math.PI * 2); ctx.fill();
    ctx.rotate(-p.angle);

    // stev ochrany po respawnu
    if (p.prot > 0) {
      ctx.globalAlpha = 0.35 + 0.3 * Math.sin(performance.now() / 90);
      ctx.strokeStyle = '#8ecae6';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, 23, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // flash po výstrelu
    if (cooling && p.cool > 0.85 * (GAME.WEAPONS[p.weapon]?.cooldown || 1)) {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = GAME.WEAPONS[p.weapon]?.color || '#fff';
      ctx.beginPath();
      ctx.arc(Math.cos(p.angle) * 28, Math.sin(p.angle) * 28, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // HP bar + jmeno
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    roundRectAt(ctx, -20, -32, 40, 6, 3); ctx.fill();
    const hpPct = Math.max(0, p.hp / 100);
    ctx.fillStyle = hpPct > 0.5 ? '#2ecc71' : hpPct > 0.25 ? '#ffb703' : '#ef476f';
    if (hpPct > 0) { roundRectAt(ctx, -20, -32, 40 * hpPct, 6, 3); ctx.fill(); }
    ctx.font = '700 12px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = p.id === myId ? '#fff' : '#b9c6da';
    ctx.fillText(p.name + (p.id === myId ? ' (ty)' : ''), 0, -38);

    ctx.restore();
  }
}

function drawBullets() {
  for (const b of state.bullets) {
    const lx = b.x - b.vx * 0.02, ly = b.y - b.vy * 0.02;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = b.r;
    ctx.lineCap = 'round';
    ctx.shadowColor = b.color; ctx.shadowBlur = b.explosive ? 12 : 6;
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.shadowBlur = 0;
  }
}

function drawParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    const a = p.life / p.max;
    if (p.ring) {
      ctx.globalAlpha = a;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 4 * a;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.ring * (1 - a) + 8, 0, Math.PI * 2); ctx.stroke();
    } else {
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 0.92; p.vy *= 0.92;
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * a + 1, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function drawCrosshair() {
  const me = state.players.find(p => p.id === myId);
  if (!me || !me.alive) return;
  // misto ve svete pod kurzorem
  const wx = mouse.x - innerWidth / 2 + cam.x;
  const wy = mouse.y - innerHeight / 2 + cam.y;
  ctx.strokeStyle = 'rgba(255,255,255,.7)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(wx, wy, 10, 0, Math.PI * 2);
  ctx.moveTo(wx - 16, wy); ctx.lineTo(wx - 5, wy);
  ctx.moveTo(wx + 5, wy); ctx.lineTo(wx + 16, wy);
  ctx.moveTo(wx, wy - 16); ctx.lineTo(wx, wy - 5);
  ctx.moveTo(wx, wy + 5); ctx.lineTo(wx, wy + 16);
  ctx.stroke();
}

function drawHud(me) {
  if (!me) return;
  $('killCtn').textContent = `☠ ${me.kills} / ${state.killsToWin}`;
  const hpPct = Math.max(0, me.hp);
  $('hpBar').style.width = hpPct + '%';
  $('hpBar').style.background = hpPct > 50
    ? 'linear-gradient(90deg,#2ecc71,#7be495)'
    : hpPct > 25 ? 'linear-gradient(90deg,#ffb703,#ffd166)' : 'linear-gradient(90deg,#ef476f,#ff8fa8)';
  $('hpTxt').textContent = Math.round(hpPct) + ' HP';
  const w = GAME.WEAPONS[me.weapon];
  $('wpn').innerHTML = `${w.label} <small>${me.ammo < 0 ? 'nekonečná munice' : 'zbývá ' + me.ammo + ' nábojů'} · WASD pohyb · myš míření · LKM střelba</small>`;
}

function drawMinimap() {
  mctx.clearRect(0, 0, 180, 120);
  const s = 0.1; // 1800x1200 -> 180x120
  mctx.fillStyle = '#232e46';
  for (const w of GAME.WALLS) mctx.fillRect(w.x * s, w.y * s, w.w * s, w.h * s);
  for (const p of state.players) {
    if (!p.alive) continue;
    const pos2 = posNow(p.id) || p;
    mctx.fillStyle = playerColor(p.id);
    mctx.beginPath();
    mctx.arc(pos2.x * s, pos2.y * s, 3, 0, Math.PI * 2);
    mctx.fill();
  }
}

// ---------- helpers ----------
function posNow(id) {
  const np = nextPlayers.get(id), pp = prevPlayers.get(id) || np;
  if (!np) return null;
  const t = Math.min(1, (performance.now() - lastStateAt) / (1000 / GAME.TICK_RATE));
  return { x: pp.x + (np.x - pp.x) * t, y: pp.y + (np.y - pp.y) * t };
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function roundRectAt(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
function lighten(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, (n >> 16) + amt), g = Math.min(255, ((n >> 8) & 255) + amt), b = Math.min(255, (n & 255) + amt);
  return `rgb(${r},${g},${b})`;
}

// ---------- hlavni smycka ----------
let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (state && state.state === 'playing') sendInput(dt);
  render(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

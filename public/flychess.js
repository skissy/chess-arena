'use strict';

/* ============================================================
 * 飞行棋 · 前端
 * ============================================================ */

const SEATS = ['r', 'b', 'g', 'y'];
const SEAT_NAMES = { r: '红方', b: '蓝方', g: '绿方', y: '黄方' };
const SEAT_COLORS = {
  r: { main: '#e2574c', light: '#ff9d92', dark: '#a33e36' },
  b: { main: '#4b83e8', light: '#a9c8ff', dark: '#2e5fb0' },
  g: { main: '#3ec98e', light: '#7de9b9', dark: '#278d63' },
  y: { main: '#f2c94c', light: '#ffe082', dark: '#b08a1d' },
};

const NICK_POOL = [
  '航空机长', '飞行员小明', '跳伞爱好者', '云端漫步', '逆风翱翔',
  '吃鸡专家', '飞机迷', '蓝天勇士', '老机长', '新手上路',
  '骰子控', '叠子狂魔', '连走王', '跳跃达人', '基地守卫',
];

const $ = (id) => document.getElementById(id);

/* ---------- 状态 ---------- */
const S = {
  view: 'lobby',
  rooms: [],
  room: null,
  roomId: null,
  token: '',
  seat: null,
  seq: 0,
  polling: false,
  clockTimer: null,
  recvAt: 0,
  failures: 0,
};

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function nick() {
  let n = localStorage.getItem('flychess.nick');
  if (!n) {
    n = NICK_POOL[Math.floor(Math.random() * NICK_POOL.length)];
    localStorage.setItem('flychess.nick', n);
  }
  return n;
}
function setNick(n) {
  n = (n || '').trim().slice(0, 12);
  if (n) localStorage.setItem('flychess.nick', n);
}
function tokenKey(roomId) { return 'flychess.token.' + roomId; }

async function confirmDialog(title, message, confirmText = '确定') {
  return new Promise((resolve) => {
    const modal = $('confirmModal');
    const okBtn = $('confirmOk');
    const cancelBtn = $('confirmCancel');
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    okBtn.textContent = confirmText;
    modal.classList.remove('hidden');
    const finish = (result) => {
      modal.classList.add('hidden');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (e) => { if (e.target === modal) finish(false); };
    const onKey = (e) => { if (e.key === 'Escape') finish(false); };
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
  });
}

/* ============================================================
 * 大厅
 * ============================================================ */

async function loadLobby() {
  try {
    const r = await fetch('/api/flychess/rooms', { cache: 'no-store' });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || '加载失败');
    S.rooms = d.rooms || [];
    renderLobby();
  } catch (e) {
    $('roomGrid').innerHTML = `<div class="empty-hint">加载失败：${esc(e.message)}</div>`;
  }
}

function renderLobby() {
  const rooms = S.rooms;
  const live = rooms.filter((r) => r.status === 'playing').length;
  $('statRooms').textContent = rooms.length;
  $('statLive').textContent = live;

  const grid = $('roomGrid');
  if (rooms.length === 0) {
    grid.innerHTML = '<div class="empty-hint">暂无棋室，创建一个吧！</div>';
    return;
  }

  grid.innerHTML = rooms.map((room) => {
    const statusChip = room.status === 'playing'
      ? '<span class="chip live">对局中</span>'
      : room.status === 'over'
        ? '<span class="chip over">已结束</span>'
        : `<span class="chip waiting">等待中 ${room.numPlayers}/4</span>`;

    const playerDots = ['r', 'b', 'g', 'y'].map((s) => {
      const p = room.players.find((pp) => pp.seat === s);
      return p
        ? `<span class="fly-player-dot ${s}" title="${esc(p.name)}">${SEAT_NAMES[s][0]}</span>`
        : '<span class="fly-player-dot empty"></span>';
    }).join('');

    const joinHint = room.numPlayers < 4 ? '点击加入' : '观战模式';

    return `
      <div class="room-card" data-room="${esc(room.id)}">
        <div class="room-card-head">
          <div class="room-card-name">${esc(room.name)}</div>
          ${statusChip}
        </div>
        <div class="fly-players-preview">${playerDots}</div>
        <div class="room-card-row">
          <span class="dot red"></span>
          <span>${room.numPlayers}/4 玩家 · ${room.spectators} 观战</span>
        </div>
        <div class="room-card-foot">
          <span>${esc(joinHint)}</span>
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.room-card').forEach((el) => {
    el.addEventListener('click', () => joinRoom(el.dataset.room));
  });
}

async function createRoom() {
  const n = nick();
  const nickInput = $('nickInput');
  const roomName = $('roomNameInput').value.trim() || '飞行棋对局';
  const usedName = nickInput.value.trim() || n;
  if (usedName !== n) setNick(usedName);

  try {
    const r = await fetch('/api/flychess/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: usedName, roomName }),
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || '创建失败');
    localStorage.setItem(tokenKey(d.roomId), d.token);
    enterRoom(d.roomId, d.token);
  } catch (e) {
    toast('创建失败：' + e.message);
  }
}

async function joinRoom(roomId) {
  const existingToken = localStorage.getItem(tokenKey(roomId));
  const myNick = nick();
  try {
    const r = await fetch(`/api/flychess/rooms/${roomId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: existingToken || '',
        name: myNick,
        seat: 'auto',
      }),
    });
    const d = await r.json();
    if (!d.ok) {
      // 如果满了，尝试观战
      const r2 = await fetch(`/api/flychess/rooms/${roomId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: existingToken || '', name: myNick, seat: 'spec' }),
      });
      const d2 = await r2.json();
      if (!d2.ok) throw new Error(d2.error || d.error || '加入失败');
      localStorage.setItem(tokenKey(roomId), d2.token);
      enterRoom(roomId, d2.token);
      return;
    }
    localStorage.setItem(tokenKey(roomId), d.token);
    enterRoom(roomId, d.token);
  } catch (e) {
    toast('加入失败：' + e.message);
  }
}

/* ============================================================
 * 棋室
 * ============================================================ */

function enterRoom(roomId, token) {
  S.roomId = roomId;
  S.token = token;
  S.view = 'room';

  $('lobby').classList.add('hidden');
  $('roomView').classList.remove('hidden');

  // 初始化 Canvas
  const canvas = $('boardCanvas');
  const dpr = window.devicePixelRatio || 1;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    drawBoard();
  };
  resize();
  window.addEventListener('resize', resize);

  // 尝试从 URL hash 读取房间 ID
  const hashId = location.hash.match(/^#r=([a-f0-9]{8})$/);
  if (!hashId) location.hash = '#r=' + roomId;

  S.polling = false;
  S.seq = 0;
  startPolling();
}

function leaveRoom() {
  S.view = 'lobby';
  S.room = null;
  S.roomId = null;
  S.token = '';
  S.seat = null;
  $('roomView').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  location.hash = '';
  stopPolling();
  loadLobby();
}

/* ---------- 长轮询同步 ---------- */

async function startPolling() {
  if (S.polling) return;
  S.polling = true;
  // 先快速拿一次
  await doSync(false);
  while (S.polling && S.view === 'room') {
    await doSync(true);
  }
}

function stopPolling() {
  S.polling = false;
}

async function doSync(long) {
  if (!S.roomId || !S.token) return;
  try {
    const since = S.seq || 0;
    const url = `/api/flychess/rooms/${S.roomId}/sync?token=${encodeURIComponent(S.token)}&since=${since}`;
    const opts = long ? {} : { cache: 'no-store' };
    const r = await fetch(url, opts);
    if (r.status === 404) {
      toast('棋室不存在或已过期');
      leaveRoom();
      return;
    }
    const d = await r.json();
    if (!d.ok) {
      // 限流或其他错误，短暂等待后重试
      await sleep(1500);
      return;
    }
    S.recvAt = Date.now();
    S.seq = d.state.seq;
    S.room = d.state;
    S.seat = d.state.myColor;
    renderRoom();
  } catch (e) {
    S.failures++;
    await sleep(2000);
  }
}

/* ---------- 渲染棋室 ---------- */

function renderRoom() {
  if (!S.room) return;
  const room = S.room;

  // 顶部标题
  $('roomTitle').textContent = room.name;
  const statusChip = $('roomStatus');
  statusChip.className = 'chip';
  if (room.status === 'playing') statusChip.classList.add('live');
  else if (room.status === 'waiting') statusChip.classList.add('waiting');
  else statusChip.classList.add('over');
  statusChip.textContent = room.status === 'playing' ? '对局中' : room.status === 'waiting' ? `等待中 ${room.numPlayers}/4` : '已结束';

  // 开始按钮：host 且 waiting 且 >= 2 人
  const hostIsMe = S.token && room.players.r && S.token === getHostToken();
  const startBtn = $('startBtn');
  if (hostIsMe && room.status === 'waiting' && room.numPlayers >= 2) {
    startBtn.classList.remove('hidden');
  } else {
    startBtn.classList.add('hidden');
  }

  // 玩家座位
  renderSeats(room);

  // 骰子 + 提示
  renderDice(room);

  // 按钮状态
  const isMyTurn = room.status === 'playing' && room.turn === S.seat;
  $('resignBtn').disabled = !(SEATS.includes(S.seat) && room.status === 'playing');

  const rematchBtn = $('rematchBtn');
  if (room.status === 'over' && SEATS.includes(S.seat)) {
    rematchBtn.classList.remove('hidden');
  } else {
    rematchBtn.classList.add('hidden');
  }

  // 观战
  const specNames = room.spectators || [];
  $('specCount').textContent = room.spectatorsCount || specNames.length;
  $('specList').textContent = specNames.length ? specNames.join('、') : '还没有人观战';

  // 我的身份
  const roleText = S.seat === 'spec' ? '观战者' : SEATS[S.seat] || '未加入';
  $('myRole').textContent = roleText;

  // 删除按钮
  $('deleteBtn').style.display = room.canDelete ? '' : 'none';

  // 聊天
  renderChat(room);

  // 飞机进度
  renderPlaneProgress(room);

  // Canvas
  drawBoard();

  // 结束 Banner
  if (room.status === 'over') {
    const banner = $('banner');
    if (!banner.classList.contains('show-' + room.seq)) {
      banner.classList.remove('hidden');
      banner.classList.add('show-' + room.seq);
      if (room.winner) {
        banner.innerHTML = `<strong>🎉 ${SEAT_NAMES[room.winner]} 获胜！</strong><small>${endReasonText(room.endReason)}</small>`;
      } else {
        banner.innerHTML = `<strong>对局结束</strong><small>${endReasonText(room.endReason)}</small>`;
      }
    }
  }

  // 邀请链接 Toast
}

function getHostToken() {
  // 从 localStorage 获取，或者我们已经知道 S.token 是 host 的 token
  // 其实我们可以在 snapshot 里检查 canDelete 字段
  return S.token;
}

function renderSeats(room) {
  for (const s of SEATS) {
    const seatEl = $('seat' + s.toUpperCase());
    const p = room.players[s];
    seatEl.classList.remove('active');

    if (p) {
      const online = p.online;
      seatEl.querySelector('.fly-seat-name').innerHTML =
        `<span class="presence ${online ? '' : 'off'}"></span>${esc(p.name)}`;
      seatEl.querySelector('.fly-seat-meta').textContent = SEAT_NAMES[s] + (s === 'r' ? ' · 先手' : '');
    } else {
      seatEl.querySelector('.fly-seat-name').innerHTML = '虚位以待';
      seatEl.querySelector('.fly-seat-meta').textContent = SEAT_NAMES[s];
    }

    // 当前回合高亮
    if (room.status === 'playing' && room.turn === s) {
      seatEl.classList.add('active');
    }
  }
}

function renderDice(room) {
  const diceEl = $('diceDisplay');
  const rollBtn = $('rollBtn');
  const hint = $('turnHint');
  const pickHint = $('planePickHint');

  if (room.diceValue != null) {
    diceEl.innerHTML = `<span class="dice-num">${room.diceValue}</span>`;
  } else {
    diceEl.innerHTML = '<span class="dice-placeholder">🎲</span>';
  }

  rollBtn.disabled = !room.canRoll;
  rollBtn.textContent = room.diceRolled ? '已投' : '投骰子';

  if (room.status === 'waiting') {
    const need = Math.max(0, 2 - room.numPlayers);
    hint.textContent = need > 0
      ? `等待 ${need} 位玩家加入… （至少 2 人才能游戏）`
      : '点击"开始游戏"按钮';
    pickHint.classList.add('hidden');
  } else if (room.status === 'over') {
    hint.textContent = '游戏结束';
    pickHint.classList.add('hidden');
  } else if (room.turn === S.seat) {
    if (room.canRoll) {
      hint.textContent = '轮到你了，点击投骰子 🎲';
      pickHint.classList.add('hidden');
    } else if (room.canMove) {
      hint.textContent = `投出 ${room.diceValue}！选择要移动的飞机：`;
      pickHint.classList.remove('hidden');
    } else {
      hint.textContent = '等待骰子动画…';
      pickHint.classList.add('hidden');
    }
  } else {
    hint.textContent = `轮到 ${SEAT_NAMES[room.turn]}，等待中…`;
    pickHint.classList.add('hidden');
  }
}

function renderPlaneProgress(room) {
  for (const s of SEATS) {
    const el = $('planes' + s.toUpperCase());
    const planes = room.planes ? room.planes[s] : null;
    if (!planes) {
      el.innerHTML = Array(4).fill(`<span class="plane-dot ${s}-bg"></span>`).join('');
      continue;
    }
    el.innerHTML = planes.map((pos) => {
      const done = pos >= 58 ? 'done' : '';
      return `<span class="plane-dot ${s}-bg ${done}"></span>`;
    }).join('');
  }
}

function renderChat(room) {
  const list = $('chatList');
  const chats = room.chat || [];
  // 简化：直接全部渲染，不去重
  list.innerHTML = chats.map((c) => {
    const cls = ['r', 'b', 'g', 'y'].includes(c.role) ? c.role : c.role;
    return `<div class="msg ${cls}"><span class="who">${esc(c.name)}:</span>${esc(c.text)}</div>`;
  }).join('');
  list.scrollTop = list.scrollHeight;
}

function endReasonText(reason) {
  const map = {
    'all-finished': '率先到达终点',
    'resign': '认输',
    'resign-all': '所有其他玩家退出',
    'timeout': '超时',
  };
  return map[reason] || '';
}

/* ============================================================
 * Canvas 棋盘绘制
 * ============================================================ */

const TRACK_SIZE = 52;
const FINISH_LINE = 58;

// 起点在全局轨道位置
const START_POSITIONS = { r: 0, b: 13, g: 26, y: 39 };

// 跳跃格和连走格（全局轨道位置 0-51）
const JUMP_SQUARES = new Set([5, 17, 29, 41]);
const DOUBLE_ROLL_SQUARES = new Set([11, 23, 35, 47]);

let ctx = null, canvasSize = 0, lastSig = '';

function drawBoard() {
  const canvas = $('boardCanvas');
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = rect.width * dpr;
  const h = rect.height * dpr;
  if (w <= 0 || h <= 0) return;

  ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  canvasSize = Math.min(w, h);
  ctx.clearRect(0, 0, canvasSize, canvasSize);
  ctx.scale(dpr, dpr);

  // 棋盘参数（用 CSS 像素）
  const cssSize = Math.min(rect.width, rect.height);
  const cx = cssSize / 2;
  const cy = cssSize / 2;
  const trackRadius = cssSize * 0.40;  // 主轨道的半径
  const trackWidth = cssSize * 0.065;  // 格子宽度
  const finishRadius = cssSize * 0.22; // 终点跑道起点半径
  const centerRadius = cssSize * 0.12; // 中心基地区半径

  // 背景
  ctx.fillStyle = '#1a2030';
  roundRectPath(cssSize * 0.02, cssSize * 0.02, cssSize * 0.96, cssSize * 0.96, 20);
  ctx.fill();

  // 绘制中心基地区
  drawBaseArea(cx, cy, centerRadius);

  // 绘制主轨道（52 格环形）
  drawMainTrack(cx, cy, trackRadius, trackWidth);

  // 绘制终点跑道（4 条，从主轨道指向中心）
  drawFinishStretches(cx, cy, trackRadius, trackWidth, centerRadius);

  // 绘制特殊格子标记
  drawSpecialMarks(cx, cy, trackRadius, trackWidth);

  // 绘制飞机
  drawPlanes(cx, cy, trackRadius, trackWidth, centerRadius);
}

function roundRectPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBaseArea(cx, cy, r) {
  // 中心圆
  ctx.fillStyle = '#262e44';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // 四色扇形
  const colors = SEATS.map((s) => SEAT_COLORS[s]);
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, -Math.PI / 2 + i * Math.PI / 2, -Math.PI / 2 + (i + 1) * Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = colors[i].dark;
    ctx.globalAlpha = 0.4;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function drawMainTrack(cx, cy, radius, width) {
  // 先画外圈底色环
  ctx.beginPath();
  ctx.arc(cx, cy, radius + width / 2, 0, Math.PI * 2);
  ctx.arc(cx, cy, radius - width / 2, 0, Math.PI * 2, true);
  ctx.fillStyle = '#323c56';
  ctx.fill();

  // 52 个格子
  for (let i = 0; i < TRACK_SIZE; i++) {
    const angle = (i / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2; // 从正上方开始
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    const size = width * 0.92;

    // 格子颜色：根据所属玩家
    const seat = globalPosToSeat(i);
    const color = SEAT_COLORS[seat].main;
    const isStart = i === START_POSITIONS[seat];

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    // 格子背景
    ctx.fillStyle = isStart ? color : '#2a3350';
    if (isStart) ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.rect(-size / 2, -size * 0.22, size, size * 0.44);
    ctx.fill();
    ctx.globalAlpha = 1;

    // 格子边框
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 0.5;
    ctx.stroke();

    // 起点标记
    if (isStart) {
      ctx.fillStyle = '#fff';
      ctx.font = `${Math.round(width * 0.35)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', 0, 0);
    }

    ctx.restore();
  }
}

function drawSpecialMarks(cx, cy, radius, width) {
  for (const pos of JUMP_SQUARES) {
    drawSpecialIcon(cx, cy, radius, width, pos, '↗', '#ffd966');
  }
  for (const pos of DOUBLE_ROLL_SQUARES) {
    drawSpecialIcon(cx, cy, radius, width, pos, '♦', '#7de9b9');
  }
}

function drawSpecialIcon(cx, cy, radius, width, pos, icon, color) {
  const angle = (pos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
  const x = cx + Math.cos(angle) * radius;
  const y = cy + Math.sin(angle) * radius;

  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.font = `bold ${Math.round(width * 0.38)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(icon, 0, 0);
  ctx.restore();
}

function drawFinishStretches(cx, cy, trackRadius, trackWidth, centerRadius) {
  // 4 条终点跑道
  for (const s of SEATS) {
    const startPos = START_POSITIONS[s];
    // 跑道方向：从起点延伸向中心
    // 起点的角度
    const angle = (startPos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);

    const innerR = trackRadius - trackWidth / 2;
    const outerR = centerRadius;

    // 画一个梯形区域作为跑道
    ctx.save();
    ctx.beginPath();
    // 外弧起点... 简化处理：画 6 个小矩形
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const r1 = innerR - (innerR - outerR) * (i / steps);
      const r2 = innerR - (innerR - outerR) * ((i + 1) / steps);
      const w1 = trackWidth * 0.6;
      const w2 = trackWidth * 0.4;

      const leftAngle = angle - w1 / (2 * r1);
      const rightAngle = angle + w1 / (2 * r1);
      const leftAngle2 = angle - w2 / (2 * r2);
      const rightAngle2 = angle + w2 / (2 * r2);

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(leftAngle) * r1, cy + Math.sin(leftAngle) * r1);
      ctx.lineTo(cx + Math.cos(rightAngle) * r1, cy + Math.sin(rightAngle) * r1);
      ctx.lineTo(cx + Math.cos(rightAngle2) * r2, cy + Math.sin(rightAngle2) * r2);
      ctx.lineTo(cx + Math.cos(leftAngle2) * r2, cy + Math.sin(leftAngle2) * r2);
      ctx.closePath();

      const t = i / steps;
      ctx.fillStyle = SEAT_COLORS[s].main;
      ctx.globalAlpha = 0.55 + t * 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }

    ctx.restore();
  }
}

function globalPosToSeat(pos) {
  if (pos >= 0 && pos < 13) return 'r';
  if (pos >= 13 && pos < 26) return 'b';
  if (pos >= 26 && pos < 39) return 'g';
  return 'y';
}

// 飞机位置 → 画布坐标
function planeToXY(seat, pos, planeIdx, totalInPos) {
  const cx = canvasSize / (window.devicePixelRatio || 1) / 2; // wait... 不对
  // 实际上 drawBoard 已经在 CSS 像素上工作了
  // 让我们重新设计：用 CSS 像素的 cx, cy
  // 这里直接重新计算

  const canvas = $('boardCanvas');
  const rect = canvas.getBoundingClientRect();
  const cssSize = Math.min(rect.width, rect.height);
  const cxCSS = cssSize / 2;
  const cyCSS = cssSize / 2;
  const trackRadius = cssSize * 0.40;
  const trackWidth = cssSize * 0.065;
  const centerRadius = cssSize * 0.12;

  if (pos < 0) {
    // 基地：在中心区域按座位扇形布置
    // 每个座位在中心区域有 4 架飞机
    const seatIdx = SEATS.indexOf(seat);
    const baseAngle = -Math.PI / 2 + seatIdx * Math.PI / 2;
    const baseRadius = centerRadius * 0.5;
    const spread = Math.PI / 4; // 每个座位在中心占 45°
    const angle = baseAngle - spread / 2 + (planeIdx / (NUM_PLANES)) * spread;
    return {
      x: cxCSS + Math.cos(angle) * baseRadius,
      y: cyCSS + Math.sin(angle) * baseRadius,
      onTrack: false,
    };
  }

  if (pos >= FINISH_LINE) {
    // 已到达：中心显示
    return { x: cxCSS, y: cyCSS, onTrack: false };
  }

  if (pos >= 52) {
    // 在终点跑道中
    const startPos = START_POSITIONS[seat];
    const angle = (startPos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const stepsInFinish = pos - 52; // 0-5
    const innerR = trackRadius - trackWidth / 2;
    const outerR = centerRadius;
    const totalSteps = 6;
    const r = innerR - (innerR - outerR) * ((stepsInFinish + 0.5) / totalSteps);
    return { x: cxCSS + dirX * r, y: cyCSS + dirY * r, onTrack: true };
  }

  // 主轨道：位置就是全局轨道位置 pos
  const angle = (pos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
  return {
    x: cxCSS + Math.cos(angle) * trackRadius,
    y: cyCSS + Math.sin(angle) * trackRadius,
    onTrack: true,
    angle,
  };
}

const NUM_PLANES = 4;

function drawPlanes(cx, cy, trackRadius, trackWidth, centerRadius) {
  if (!S.room) return;
  const room = S.room;

  // 飞机按 (seat, pos) 分组，同一组的多架飞机需要错开
  const groups = new Map(); // key: "seat_pos" → [{seat, idx, pos}]
  for (const s of SEATS) {
    const planes = room.planes ? room.planes[s] : null;
    if (!planes) continue;
    for (let i = 0; i < NUM_PLANES; i++) {
      const p = planes[i];
      const key = `${s}_${p}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ seat: s, idx: i, pos: p });
    }
  }

  // 绘制飞机
  for (const [key, list] of groups) {
    const count = list.length;
    list.forEach((item, i) => {
      const seat = item.seat;
      const pos = item.pos;
      // planeToXY 函数需要 CSS 像素的 cx,cy
      // 但我们已经把 ctx 缩放过了
      let px, py;
      if (pos < 0) {
        // 基地
        const seatIdx = SEATS.indexOf(seat);
        const baseAngle = -Math.PI / 2 + seatIdx * Math.PI / 2;
        const baseRadius = centerRadius * 0.55;
        const spread = Math.PI / 4;
        const angle = baseAngle - spread / 2 + ((i + 0.5) / NUM_PLANES) * spread;
        px = cx + Math.cos(angle) * baseRadius;
        py = cy + Math.sin(angle) * baseRadius;
      } else if (pos >= FINISH_LINE) {
        px = cx;
        py = cy;
      } else if (pos >= TRACK_SIZE) {
        const startPos = START_POSITIONS[seat];
        const angle = (startPos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
        const dirX = Math.cos(angle);
        const dirY = Math.sin(angle);
        const innerR = trackRadius - trackWidth / 2;
        const r = innerR - (innerR - centerRadius) * ((pos - TRACK_SIZE + 0.5) / 6);
        px = cx + dirX * r;
        py = cy + dirY * r;
      } else {
        // 主轨道
        const gAngle = (pos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
        const baseX = cx + Math.cos(gAngle) * trackRadius;
        const baseY = cy + Math.sin(gAngle) * trackRadius;
        // 同位置多架飞机，沿线方向错开
        if (count > 1) {
          const perpX = -Math.sin(gAngle);
          const perpY = Math.cos(gAngle);
          const offset = trackWidth * 0.28 * (i - (count - 1) / 2);
          px = baseX + perpX * offset;
          py = baseY + perpY * offset;
        } else {
          px = baseX;
          py = baseY;
        }
      }

      // 高亮可移动的飞机
      const isMovable = room.canMove && room.movablePlanes && room.movablePlanes.includes(item.idx) && seat === S.seat;
      const isMe = seat === S.seat;

      drawPlane(px, py, seat, isMovable, isMe);
    });
  }
}

function drawPlane(x, y, seat, movable, isMe) {
  const col = SEAT_COLORS[seat];
  const size = canvasSize > 0 ? 14 : 14; // 用 CSS 像素
  const cssSize = Math.min($('boardCanvas').getBoundingClientRect().width, $('boardCanvas').getBoundingClientRect().height);
  const s = cssSize * 0.028;

  ctx.save();
  ctx.translate(x, y);

  // 阴影
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(0, s * 0.8, s * 0.8, s * 0.25, 0, 0, Math.PI * 2);
  ctx.fill();

  // 飞机主体（三角形简化）
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(-s * 0.8, s * 0.6);
  ctx.lineTo(s * 0.8, s * 0.6);
  ctx.closePath();

  const grad = ctx.createLinearGradient(-s, -s, s, s);
  grad.addColorStop(0, col.light);
  grad.addColorStop(1, col.main);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = col.dark;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 可移动高亮圈
  if (movable) {
    ctx.strokeStyle = '#ffd966';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(0, 0, s * 1.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

/* ---------- Canvas 点击交互 ---------- */

$('boardCanvas').addEventListener('click', async (e) => {
  if (!S.room || !S.room.canMove) return;
  const canvas = e.target;
  const rect = canvas.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const clickY = e.clientY - rect.top;

  // 找到被点击的飞机
  const room = S.room;
  const planes = room.planes ? room.planes[S.seat] : null;
  if (!planes) return;

  const cssSize = Math.min(rect.width, rect.height);
  const cx = cssSize / 2;
  const cy = cssSize / 2;
  const trackRadius = cssSize * 0.40;
  const trackWidth = cssSize * 0.065;
  const centerRadius = cssSize * 0.12;

  const movablePlanes = room.movablePlanes || [];
  let bestIdx = -1;
  let bestDist = cssSize * 0.06; // 点击容差

  for (const idx of movablePlanes) {
    const pos = planes[idx];
    let px, py;
    if (pos < 0) {
      const seatIdx = SEATS.indexOf(S.seat);
      const baseAngle = -Math.PI / 2 + seatIdx * Math.PI / 2;
      const baseRadius = centerRadius * 0.55;
      const spread = Math.PI / 4;
      const angle = baseAngle - spread / 2 + ((idx + 0.5) / NUM_PLANES) * spread;
      px = cx + Math.cos(angle) * baseRadius;
      py = cy + Math.sin(angle) * baseRadius;
    } else if (pos >= FINISH_LINE) {
      px = cx;
      py = cy;
    } else if (pos >= TRACK_SIZE) {
      const startPos = START_POSITIONS[S.seat];
      const angle = (startPos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
      const dirX = Math.cos(angle);
      const dirY = Math.sin(angle);
      const innerR = trackRadius - trackWidth / 2;
      const r = innerR - (innerR - centerRadius) * ((pos - TRACK_SIZE + 0.5) / 6);
      px = cx + dirX * r;
      py = cy + dirY * r;
    } else {
      const gAngle = (pos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
      px = cx + Math.cos(gAngle) * trackRadius;
      py = cy + Math.sin(gAngle) * trackRadius;
    }
    const d = Math.hypot(clickX - px, clickY - py);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = idx;
    }
  }

  if (bestIdx >= 0) {
    await doMove(bestIdx);
  }
});

/* ============================================================
 * 游戏操作 API 调用
 * ============================================================ */

async function doRoll() {
  if (!S.roomId || !S.token) return;
  try {
    $('diceDisplay').classList.add('rolling');
    const r = await fetch(`/api/flychess/rooms/${S.roomId}/roll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token }),
    });
    const d = await r.json();
    setTimeout(() => $('diceDisplay').classList.remove('rolling'), 400);
    if (!d.ok) {
      toast(d.error || '投骰子失败');
      return;
    }
    // 立即更新
    S.room = d.state;
    S.seq = d.state.seq;
    renderRoom();
  } catch (e) {
    toast('网络错误');
  }
}

async function doMove(planeIndex) {
  if (!S.roomId || !S.token) return;
  try {
    const r = await fetch(`/api/flychess/rooms/${S.roomId}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token, planeIndex }),
    });
    const d = await r.json();
    if (!d.ok) {
      toast(d.error || '移动失败');
      return;
    }
    S.room = d.state;
    S.seq = d.state.seq;
    renderRoom();
  } catch (e) {
    toast('网络错误');
  }
}

async function doStart() {
  if (!S.roomId || !S.token) return;
  try {
    const r = await fetch(`/api/flychess/rooms/${S.roomId}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token }),
    });
    const d = await r.json();
    if (!d.ok) {
      toast(d.error || '开始失败');
      return;
    }
    S.room = d.state;
    S.seq = d.state.seq;
    renderRoom();
  } catch (e) {
    toast('网络错误');
  }
}

async function doResign() {
  if (!await confirmDialog('认输退出', '退出后你的座位将空出，其他玩家可以继续游戏。确定吗？', '认输退出')) return;
  try {
    const r = await fetch(`/api/flychess/rooms/${S.roomId}/resign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token }),
    });
    const d = await r.json();
    if (!d.ok) { toast(d.error); return; }
    S.room = d.state;
    S.seat = d.state.myColor;
    renderRoom();
  } catch (e) { toast('网络错误'); }
}

async function doRematch() {
  try {
    const r = await fetch(`/api/flychess/rooms/${S.roomId}/rematch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token }),
    });
    const d = await r.json();
    if (!d.ok) { toast(d.error); return; }
    S.room = d.state;
    S.seq = d.state.myColor;
    renderRoom();
  } catch (e) { toast('网络错误'); }
}

async function doDelete() {
  if (!await confirmDialog('解散棋室', '确定解散棋室？所有玩家都将被移出。', '解散棋室')) return;
  try {
    const r = await fetch(`/api/flychess/rooms/${S.roomId}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token }),
    });
    const d = await r.json();
    if (!d.ok) { toast(d.error); return; }
    localStorage.removeItem(tokenKey(S.roomId));
    leaveRoom();
  } catch (e) { toast('网络错误'); }
}

async function doChat(text) {
  try {
    await fetch(`/api/flychess/rooms/${S.roomId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token, text }),
    });
  } catch (e) { /* ignore */ }
}

async function inviteLink() {
  const url = location.origin + location.pathname + '#r=' + S.roomId;
  try {
    await navigator.clipboard.writeText(url);
    toast('邀请链接已复制！');
  } catch {
    toast(url);
  }
}

/* ============================================================
 * 初始化
 * ============================================================ */

function init() {
  // URL hash 恢复
  const hashId = location.hash.match(/^#r=([a-f0-9]{8})$/);
  if (hashId) {
    const roomId = hashId[1];
    const token = localStorage.getItem(tokenKey(roomId));
    enterRoom(roomId, token || '');
    // 但如果没有 token，需要 join
    setTimeout(async () => {
      if (!token) {
        await joinRoom(roomId);
      }
    }, 100);
  } else {
    loadLobby();
    setInterval(loadLobby, 5000);
  }

  // 按钮事件
  $('nickInput').value = nick();
  $('createBtn').addEventListener('click', createRoom);
  $('refreshBtn').addEventListener('click', loadLobby);
  $('backBtn').addEventListener('click', leaveRoom);
  $('startBtn').addEventListener('click', doStart);
  $('rollBtn').addEventListener('click', doRoll);
  $('resignBtn').addEventListener('click', doResign);
  $('rematchBtn').addEventListener('click', doRematch);
  $('deleteBtn').addEventListener('click', doDelete);
  $('inviteBtn').addEventListener('click', inviteLink);

  // 聊天
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chatInput');
    const v = input.value.trim();
    if (v) { doChat(v); input.value = ''; }
  });

  // Canvas 初始化时隐藏 banner 的旧状态类
  setTimeout(() => {
    const banner = $('banner');
    banner.classList.remove('hidden');
    banner.classList.add('hidden');
  }, 0);
}

document.addEventListener('DOMContentLoaded', init);

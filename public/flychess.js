'use strict';

/* ============================================================
 * 飞行棋 · 前端
 * ============================================================ */

const SEATS = ['r', 'b', 'g', 'y'];
const SEAT_NAMES = { r: '红方', b: '蓝方', g: '绿方', y: '黄方' };
// flychess.html 里的 DOM id 后缀
const SEAT_DOM = { r: 'Red', b: 'Blue', g: 'Green', y: 'Yellow' };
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
  turnDeadline: 0,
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

// localStorage 在隐私模式/被禁用时可能抛异常，统一包一层
function lsGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* 忽略 */ }
}
function lsRemove(key) {
  try { localStorage.removeItem(key); } catch (e) { /* 忽略 */ }
}

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function nick() {
  let n = lsGet('flychess.nick');
  if (!n) {
    n = NICK_POOL[Math.floor(Math.random() * NICK_POOL.length)];
    lsSet('flychess.nick', n);
  }
  return n;
}
function setNick(n) {
  n = (n || '').trim().slice(0, 12);
  if (n) lsSet('flychess.nick', n);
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
    const r = await fetch('api/flychess/rooms', { cache: 'no-store' });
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

  // 先让用户选择对战方式
  const pick = await openCreateDialog({
    aiHint: '与电脑一对一，立刻开局',
    aiNote: '人机对战：你执红方先手，与蓝方电脑对决，其他玩家仅可观战。',
  });
  if (!pick) return;

  if (usedName !== n) setNick(usedName);

  try {
    const payload = { name: usedName, roomName };
    if (pick.mode === 'ai') payload.mode = 'ai';
    const r = await fetch('api/flychess/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || '创建失败');
    lsSet(tokenKey(d.roomId), d.token);
    enterRoom(d.roomId, d.token);
  } catch (e) {
    toast('创建失败：' + e.message);
  }
}

async function joinRoom(roomId) {
  const existingToken = lsGet(tokenKey(roomId)) || '';
  const myNick = nick();
  try {
    const r = await fetch(`api/flychess/rooms/${roomId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: existingToken,
        name: myNick,
        seat: 'auto',
      }),
    });
    const d = await r.json();
    if (!d.ok) {
      // 如果满了，尝试观战
      const r2 = await fetch(`api/flychess/rooms/${roomId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: existingToken, name: myNick, seat: 'spec' }),
      });
      const d2 = await r2.json();
      if (!d2.ok) throw new Error(d2.error || d.error || '加入失败');
      lsSet(tokenKey(roomId), d2.token);
      enterRoom(roomId, d2.token);
      return;
    }
    lsSet(tokenKey(roomId), d.token);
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
  S.room = null;
  S.seat = null;
  S.seq = 0;
  S.turnDeadline = 0;

  $('lobby').classList.add('hidden');
  $('roomView').classList.remove('hidden');

  // 初始化 Canvas（resize 监听只注册一次）
  bindResize();
  syncCanvasSize();
  drawBoard();

  // 尝试从 URL hash 读取房间 ID
  const hashId = location.hash.match(/^#r=([a-f0-9]{8})$/);
  if (!hashId) location.hash = '#r=' + roomId;

  startPolling();
}

function leaveRoom() {
  S.view = 'lobby';
  S.room = null;
  S.roomId = null;
  S.token = '';
  S.seat = null;
  S.seq = 0;
  S.turnDeadline = 0;
  $('roomView').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  location.hash = '';
  stopPolling();
  stopClock();
  loadLobby();
}

/* ---------- 长轮询同步 ---------- */

let pollGen = 0;
let pollAbort = null;

function startPolling() {
  // 每次进入棋室都开一个新的“代”，旧循环在任意 await 之后都会自行退出
  stopPolling();
  const gen = ++pollGen;
  S.polling = true;
  (async () => {
    while (gen === pollGen && S.view === 'room') {
      const t0 = Date.now();
      const keepGoing = await doSync(gen);
      if (!keepGoing) break;
      // 服务端立刻返回时（例如刚有变更）不要空转刷接口
      const elapsed = Date.now() - t0;
      if (elapsed < 200) await sleep(200 - elapsed);
    }
    if (gen === pollGen) S.polling = false;
  })();
}

function stopPolling() {
  pollGen += 1;
  S.polling = false;
  if (pollAbort) {
    pollAbort.abort();
    pollAbort = null;
  }
}

/**
 * 拉取一次状态。返回 true 表示继续轮询，false 表示应当结束循环
 * （未就绪 / 已离开 / 棋室不存在 / 请求被中止）。
 */
async function doSync(gen) {
  const roomId = S.roomId;
  const tk = S.token;
  // 还没拿到 token（join 还没返回）→ 干净退出，等 joinRoom 重新 startPolling
  if (!roomId || !tk) return false;

  const controller = new AbortController();
  pollAbort = controller;
  try {
    const since = S.seq || 0;
    const url = `api/flychess/rooms/${roomId}/sync?token=${encodeURIComponent(tk)}&since=${since}`;
    const opts = { signal: controller.signal };
    if (!since) opts.cache = 'no-store';
    const r = await fetch(url, opts);
    // 响应回来时可能已经换了房间 / 离开了
    if (gen !== pollGen || roomId !== S.roomId) return false;
    if (r.status === 404) {
      toast('棋室不存在或已过期');
      leaveRoom();
      return false;
    }
    const d = await r.json();
    if (gen !== pollGen || roomId !== S.roomId) return false;
    if (!d.ok) {
      // 限流或其他错误，短暂等待后重试
      await sleep(1500);
      return gen === pollGen;
    }
    S.recvAt = Date.now();
    S.seq = d.state.seq;
    S.room = d.state;
    S.seat = d.state.myColor;
    renderRoom();
    return true;
  } catch (e) {
    if (gen !== pollGen || (e && e.name === 'AbortError')) return false;
    S.failures++;
    await sleep(2000);
    return gen === pollGen;
  } finally {
    if (pollAbort === controller) pollAbort = null;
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

  // 开始按钮：由服务端快照的 canStart 决定（只有主持人、等待中、>=2 人）
  const startBtn = $('startBtn');
  startBtn.classList.toggle('hidden', !room.canStart);
  startBtn.disabled = !room.canStart;

  // 玩家座位
  renderSeats(room);

  // 骰子 + 提示
  renderDice(room);

  // 按钮状态
  $('resignBtn').disabled = !(SEATS.includes(S.seat) && room.status === 'playing');

  const rematchBtn = $('rematchBtn');
  if (room.status === 'over' && SEATS.includes(S.seat)) {
    rematchBtn.classList.remove('hidden');
  } else {
    rematchBtn.classList.add('hidden');
  }

  // 观战
  const specNames = room.spectators || [];
  $('specCount').textContent = room.spectatorsCount || 0;
  $('specList').textContent = specNames.length ? specNames.join('、') : '还没有人观战';

  // 我的身份
  $('myRole').textContent = SEAT_NAMES[S.seat] || (S.seat === 'spec' ? '观战者' : '未加入');

  // 删除按钮
  $('deleteBtn').style.display = room.canDelete ? '' : 'none';

  // 聊天
  renderChat(room);

  // 飞机进度
  renderPlaneProgress(room);

  // Canvas
  drawBoard();

  // 结束 Banner：只有 status === 'over' 时显示，重开后必须收起
  const banner = $('banner');
  if (room.status === 'over') {
    const key = `${room.seq}:${room.winner || ''}:${room.endReason || ''}`;
    if (banner.dataset.key !== key) {
      banner.dataset.key = key;
      banner.innerHTML = room.winner
        ? `<strong>🎉 ${SEAT_NAMES[room.winner]} 获胜！</strong><small>${endReasonText(room.endReason)}</small>`
        : `<strong>对局结束</strong><small>${endReasonText(room.endReason)}</small>`;
    }
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
    banner.dataset.key = '';
  }

  // 回合倒计时（用本地时间推算，避免时钟偏差）
  if (room.status === 'playing' && typeof room.timeLeft === 'number') {
    S.turnDeadline = Date.now() + room.timeLeft;
    startClock();
  } else {
    S.turnDeadline = 0;
    stopClock();
  }
  tickClock();
}

/* ---------- 回合倒计时 ---------- */

function startClock() {
  if (S.clockTimer) return;
  S.clockTimer = setInterval(tickClock, 250);
}

function stopClock() {
  if (S.clockTimer) { clearInterval(S.clockTimer); S.clockTimer = null; }
}

function tickClock() {
  const el = $('turnClock');
  if (!el) return;
  if (!S.room || S.room.status !== 'playing' || !S.turnDeadline) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  const left = Math.max(0, Math.ceil((S.turnDeadline - Date.now()) / 1000));
  el.classList.remove('hidden');
  el.classList.toggle('urgent', left <= 10);
  el.textContent = `本回合剩余 ${left} 秒`;
}

function renderSeats(room) {
  for (const s of SEATS) {
    const seatEl = $('seat' + SEAT_DOM[s]);
    const p = room.players[s];
    seatEl.classList.remove('active');

    if (p) {
      const online = p.online;
      seatEl.querySelector('.fly-seat-name').innerHTML =
        `<span class="presence ${online ? '' : 'off'}"></span>${esc(p.name)}`;
      seatEl.querySelector('.fly-seat-meta').textContent =
        SEAT_NAMES[s] + (p.isAI ? ' · 电脑' : '') + (s === 'r' ? ' · 先手' : '');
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
  } else if (room.turn && room.turn === S.seat) {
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
    const turnPlayer = room.turn ? room.players[room.turn] : null;
    hint.textContent = turnPlayer && turnPlayer.isAI
      ? '电脑思考中…'
      : (room.turn ? `轮到 ${SEAT_NAMES[room.turn]}，等待中…` : '等待玩家入座…');
    pickHint.classList.add('hidden');
  }
}

function renderPlaneProgress(room) {
  for (const s of SEATS) {
    const el = $('planes' + SEAT_DOM[s]);
    const planes = room.planes ? room.planes[s] : null;
    if (!planes) {
      el.innerHTML = Array(NUM_PLANES).fill(`<span class="plane-dot ${s}-bg"></span>`).join('');
      continue;
    }
    el.innerHTML = planes.map((pos) => {
      const done = pos >= FINISH_LINE ? 'done' : '';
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
const HOME_STRETCH = 6;
const FINISH_LINE = TRACK_SIZE + HOME_STRETCH; // 58
const NUM_PLANES = 4;

// 起点在全局轨道位置
const START_POSITIONS = { r: 0, b: 13, g: 26, y: 39 };

// 跳跃格 / 连走格：相对“自己起点”的位置（与服务端一致，四个座位对称）
const JUMP_SQUARES = [5, 17, 29, 41];
const DOUBLE_ROLL_SQUARES = [11, 23, 35, 47];

let ctx = null, canvasSize = 0;

function globalAngle(globalPos) {
  return (globalPos / TRACK_SIZE) * Math.PI * 2 - Math.PI / 2;
}
function startAngle(seat) {
  return globalAngle(START_POSITIONS[seat]);
}
/** 相对位置 → 全局轨道位置（与服务端 toGlobalTrack 一致） */
function toGlobalPos(seat, pos) {
  if (pos < 0 || pos >= TRACK_SIZE) return -1;
  return (START_POSITIONS[seat] + pos) % TRACK_SIZE;
}

/** 棋盘几何参数（CSS 像素），绘制与点击命中共用 */
function boardGeometry(rect) {
  const size = Math.min(rect.width, rect.height);
  return {
    size,
    cx: size / 2,
    cy: size / 2,
    trackRadius: size * 0.40,
    trackWidth: size * 0.065,
    centerRadius: size * 0.12,
  };
}

function syncCanvasSize() {
  const canvas = $('boardCanvas');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(rect.width * dpr);
  const h = Math.round(rect.height * dpr);
  if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
    canvas.width = w;
    canvas.height = h;
  }
}

let resizeBound = false;
function bindResize() {
  if (resizeBound) return;
  resizeBound = true;
  window.addEventListener('resize', () => {
    syncCanvasSize();
    drawBoard();
  });
}

function drawBoard() {
  const canvas = $('boardCanvas');
  if (!canvas) return;
  syncCanvasSize();
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = rect.width * dpr;
  const h = rect.height * dpr;
  if (w <= 0 || h <= 0) return;

  ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  canvasSize = Math.min(w, h);
  ctx.clearRect(0, 0, canvasSize, canvasSize);
  ctx.scale(dpr, dpr);

  const g = boardGeometry(rect);

  // 背景
  ctx.fillStyle = '#1a2030';
  roundRectPath(g.size * 0.02, g.size * 0.02, g.size * 0.96, g.size * 0.96, 20);
  ctx.fill();

  // 绘制中心基地区
  drawBaseArea(g.cx, g.cy, g.centerRadius);

  // 绘制主轨道（52 格环形）
  drawMainTrack(g);

  // 绘制终点跑道（4 条，从主轨道指向中心）
  drawFinishStretches(g);

  // 绘制特殊格子标记
  drawSpecialMarks(g);

  // 绘制飞机
  drawPlanes(g);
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

function drawMainTrack(g) {
  const { cx, cy, trackRadius: radius, trackWidth: width } = g;
  // 先画外圈底色环
  ctx.beginPath();
  ctx.arc(cx, cy, radius + width / 2, 0, Math.PI * 2);
  ctx.arc(cx, cy, radius - width / 2, 0, Math.PI * 2, true);
  ctx.fillStyle = '#323c56';
  ctx.fill();

  // 52 个格子
  for (let i = 0; i < TRACK_SIZE; i++) {
    const angle = globalAngle(i); // 从正上方开始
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

function drawSpecialMarks(g) {
  // 每个座位在自己的相对位置上都有一组跳跃格/连走格
  for (const s of SEATS) {
    for (const rel of JUMP_SQUARES) {
      drawSpecialIcon(g, toGlobalPos(s, rel), '↗', '#ffd966');
    }
    for (const rel of DOUBLE_ROLL_SQUARES) {
      drawSpecialIcon(g, toGlobalPos(s, rel), '♦', '#7de9b9');
    }
  }
}

function drawSpecialIcon(g, globalPos, icon, color) {
  const angle = globalAngle(globalPos);
  const x = g.cx + Math.cos(angle) * g.trackRadius;
  const y = g.cy + Math.sin(angle) * g.trackRadius;

  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.font = `bold ${Math.round(g.trackWidth * 0.38)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(icon, 0, 0);
  ctx.restore();
}

function drawFinishStretches(g) {
  const { cx, cy, trackRadius, trackWidth, centerRadius } = g;
  // 4 条终点跑道
  for (const s of SEATS) {
    // 跑道方向：从自己的起点延伸向中心
    const angle = startAngle(s);

    const innerR = trackRadius - trackWidth / 2;
    const outerR = centerRadius;

    ctx.save();
    const steps = HOME_STRETCH;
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

/**
 * 一架飞机在画布上的坐标（唯一的映射实现，绘制与点击命中共用）。
 * pos 语义与服务端一致：-1=基地, -2=已移除, 0-51=主轨道(相对自己起点),
 * 52-57=终点跑道, 58=终点。
 * slotIndex/slotCount 用于同一格上多架飞机的错位。
 */
function planeXY(g, seat, pos, planeIdx, slotIndex, slotCount) {
  // 基地：每个座位在中心扇形里有 4 个固定机位（按飞机编号，保证命中稳定）
  if (pos < 0) {
    const seatIdx = SEATS.indexOf(seat);
    const baseAngle = -Math.PI / 2 + seatIdx * Math.PI / 2;
    const spread = Math.PI / 4;
    const angle = baseAngle - spread / 2 + ((planeIdx + 0.5) / NUM_PLANES) * spread;
    const r = g.centerRadius * 0.55;
    return { x: g.cx + Math.cos(angle) * r, y: g.cy + Math.sin(angle) * r, onTrack: false };
  }

  // 已到达终点：全部叠在中心
  if (pos >= FINISH_LINE) {
    return { x: g.cx, y: g.cy, onTrack: false };
  }

  let angle;
  let r;
  if (pos >= TRACK_SIZE) {
    // 终点跑道：从自己起点方向指向中心
    angle = startAngle(seat);
    const innerR = g.trackRadius - g.trackWidth / 2;
    r = innerR - (innerR - g.centerRadius) * ((pos - TRACK_SIZE + 0.5) / HOME_STRETCH);
  } else {
    // 主轨道：相对位置 → 全局轨道位置
    angle = globalAngle(toGlobalPos(seat, pos));
    r = g.trackRadius;
  }

  let x = g.cx + Math.cos(angle) * r;
  let y = g.cy + Math.sin(angle) * r;
  if (slotCount > 1) {
    const offset = g.trackWidth * 0.28 * (slotIndex - (slotCount - 1) / 2);
    x += -Math.sin(angle) * offset;
    y += Math.cos(angle) * offset;
  }
  return { x, y, onTrack: true };
}

/** 计算当前所有飞机的画布坐标（绘制与命中都基于它） */
function computePlaneLayout(room, g) {
  const groups = new Map();
  for (const s of SEATS) {
    const planes = room.planes ? room.planes[s] : null;
    if (!planes) continue;
    for (let i = 0; i < NUM_PLANES; i++) {
      const pos = planes[i];
      if (pos < -1) continue; // 已移除（认输/退出）的飞机不画
      const key = pos < 0 || pos >= FINISH_LINE
        ? `${s}_${pos}`
        : pos >= TRACK_SIZE
          ? `${s}_lane_${pos}`
          : `${s}_track_${toGlobalPos(s, pos)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ seat: s, idx: i, pos });
    }
  }

  const out = [];
  for (const list of groups.values()) {
    list.forEach((item, slotIndex) => {
      const pt = planeXY(g, item.seat, item.pos, item.idx, slotIndex, list.length);
      out.push({ seat: item.seat, idx: item.idx, pos: item.pos, x: pt.x, y: pt.y });
    });
  }
  return out;
}

function drawPlanes(g) {
  if (!S.room) return;
  const room = S.room;
  const movable = room.movablePlanes || [];

  for (const p of computePlaneLayout(room, g)) {
    const isMovable = room.canMove && p.seat === S.seat && movable.includes(p.idx);
    drawPlane(p.x, p.y, p.seat, isMovable, g);
  }
}

function drawPlane(x, y, seat, movable, g) {
  const col = SEAT_COLORS[seat];
  const s = g.size * 0.028;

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

async function onBoardClick(e) {
  const room = S.room;
  if (!room || !room.canMove) return;
  const movable = room.movablePlanes || [];
  if (!movable.length) return;

  const canvas = e.currentTarget;
  const rect = canvas.getBoundingClientRect();
  const clickX = e.clientX - rect.left;
  const clickY = e.clientY - rect.top;
  const g = boardGeometry(rect);

  // 与绘制完全相同的映射
  let bestIdx = -1;
  let bestDist = g.size * 0.06; // 点击容差
  for (const p of computePlaneLayout(room, g)) {
    if (p.seat !== S.seat || !movable.includes(p.idx)) continue;
    const d = Math.hypot(clickX - p.x, clickY - p.y);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = p.idx;
    }
  }

  if (bestIdx >= 0) await doMove(bestIdx);
}

/* ============================================================
 * 游戏操作 API 调用
 * ============================================================ */

async function doRoll() {
  if (!S.roomId || !S.token) return;
  try {
    $('diceDisplay').classList.add('rolling');
    const r = await fetch(`api/flychess/rooms/${S.roomId}/roll`, {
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
    const r = await fetch(`api/flychess/rooms/${S.roomId}/move`, {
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
    const r = await fetch(`api/flychess/rooms/${S.roomId}/start`, {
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
    const r = await fetch(`api/flychess/rooms/${S.roomId}/resign`, {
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
    const r = await fetch(`api/flychess/rooms/${S.roomId}/rematch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token }),
    });
    const d = await r.json();
    if (!d.ok) { toast(d.error); return; }
    S.room = d.state;
    S.seq = d.state.seq;
    S.seat = d.state.myColor;
    renderRoom();
  } catch (e) { toast('网络错误'); }
}

async function doDelete() {
  if (!await confirmDialog('解散棋室', '确定解散棋室？所有玩家都将被移出。', '解散棋室')) return;
  try {
    const r = await fetch(`api/flychess/rooms/${S.roomId}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: S.token }),
    });
    const d = await r.json();
    if (!d.ok) { toast(d.error); return; }
    lsRemove(tokenKey(S.roomId));
    leaveRoom();
  } catch (e) { toast('网络错误'); }
}

async function doChat(text) {
  try {
    await fetch(`api/flychess/rooms/${S.roomId}/chat`, {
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
    const token = lsGet(tokenKey(roomId)) || '';
    enterRoom(roomId, token);
    // 没有 token 时先 join，joinRoom 会重新 startPolling
    if (!token) joinRoom(roomId);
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
  $('boardCanvas').addEventListener('click', onBoardClick);

  // 聊天
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chatInput');
    const v = input.value.trim();
    if (v) { doChat(v); input.value = ''; }
  });
}

document.addEventListener('DOMContentLoaded', init);

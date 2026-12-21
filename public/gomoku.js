'use strict';

/* ============================================================
 * 連珠成五 · 在线五子棋  前端
 * ============================================================ */

const SIZE = 15;

/* ---------- 皮肤 ---------- */
const SKINS = {
  wood: {
    id: 'wood', name: '古木',
    swatch: 'linear-gradient(140deg,#f4e3c0,#2b3542)',
    board: {
      bg: ['#f7e7c5', '#efd9ac', '#e2c48d'],
      grain: 'rgba(122, 74, 28, 0.05)',
      border: 'rgba(112, 66, 22, 0.85)',
      border2: 'rgba(112, 66, 22, 0.4)',
      line: 'rgba(112, 66, 22, 0.72)',
      star: 'rgba(90, 52, 16, 0.8)',
      coord: 'rgba(112, 66, 22, 0.55)',
      last_b: '#f0c987', last_w: '#c8483d',
      win: 'rgba(200, 72, 61, 0.92)', winOuter: 'rgba(200, 72, 61, 0.7)', winRing: 'rgba(255, 236, 190, 0.8)',
    },
    stones: {
      b: { top: '#6a7684', mid: '#2b3542', bot: '#0d1219', stroke: 'rgba(255,255,255,0.12)', glossA: 0.16 },
      w: { top: '#ffffff', mid: '#f3f6fa', bot: '#c3cdd9', stroke: 'rgba(80,96,116,0.35)', glossA: 0.85 },
    },
  },
  ink: {
    id: 'ink', name: '墨玉',
    swatch: 'linear-gradient(140deg,#39434c,#c9a96a)',
    board: {
      bg: ['#3a424b', '#2d333a', '#1e2328'],
      grain: 'rgba(255,255,255,0.03)',
      border: 'rgba(214, 190, 140, 0.62)',
      border2: 'rgba(214, 190, 140, 0.26)',
      line: 'rgba(214, 190, 140, 0.42)',
      star: 'rgba(214, 190, 140, 0.6)',
      coord: 'rgba(214, 190, 140, 0.45)',
      last_b: '#e8c98b', last_w: '#d67066',
      win: 'rgba(227, 176, 106, 0.95)', winOuter: 'rgba(227, 176, 106, 0.6)', winRing: 'rgba(244,232,170,0.85)',
    },
    stones: {
      b: { top: '#4a5562', mid: '#1e252d', bot: '#06090d', stroke: 'rgba(214,190,140,0.2)', glossA: 0.2 },
      w: { top: '#eef2f6', mid: '#dce3ec', bot: '#9ba6b3', stroke: 'rgba(56,70,85,0.4)', glossA: 0.65 },
    },
  },
  celadon: {
    id: 'celadon', name: '青瓷',
    swatch: 'linear-gradient(140deg,#e6f1e8,#3f7f6a)',
    board: {
      bg: ['#f0f7f1', '#e4f0e7', '#d5e5da'],
      grain: 'rgba(60, 96, 82, 0.05)',
      border: 'rgba(58, 96, 82, 0.7)',
      border2: 'rgba(58, 96, 82, 0.32)',
      line: 'rgba(58, 96, 82, 0.52)',
      star: 'rgba(58, 96, 82, 0.7)',
      coord: 'rgba(58, 96, 82, 0.5)',
      last_b: '#b5d4c7', last_w: '#a85a4c',
      win: 'rgba(198, 70, 56, 0.9)', winOuter: 'rgba(198, 70, 56, 0.55)', winRing: 'rgba(255,255,255,0.8)',
    },
    stones: {
      b: { top: '#50626f', mid: '#2a3742', bot: '#111820', stroke: 'rgba(255,255,255,0.15)', glossA: 0.2 },
      w: { top: '#ffffff', mid: '#f4f8f5', bot: '#cbd7d1', stroke: 'rgba(58, 96, 82, 0.3)', glossA: 0.7 },
    },
  },
};

function skin() { return SKINS[S.skin] || SKINS.wood; }

const REASON = {
  five: '五子连珠',
  resign: '认输',
  timeout: '超时',
  draw: '和棋',
};

const $ = (id) => document.getElementById(id);

const S = {
  view: 'lobby',
  rooms: [],
  room: null,
  roomId: null,
  token: '',
  role: 'spec',
  seq: 0,
  lastChatId: 0,
  lastDanmakuId: 0,
  histSig: '',
  hover: null,
  touchMode: false,
  pendingTap: null,
  pendingTimer: null,
  busy: false,
  polling: false,
  choseSpec: false,
  danmakuOn: true,
  recvAt: 0,
  failures: 0,
  joined: false,
  clockTimer: null,
  skin: lsGet('gomoku.skin', 'wood') || 'wood',
  undoPromptAt: 0,
};

/* ---------- 离屏缓存 ---------- */
let bgCache = null, bgCacheKey = '';
let stoneCache = null, stoneCacheKey = '';
let needDraw = false, rafScheduled = false;

function scheduleDraw() {
  needDraw = true;
  if (rafScheduled) return;
  rafScheduled = true;
  requestAnimationFrame(() => { rafScheduled = false; if (needDraw) { needDraw = false; drawBoard(); } });
}

function roundRectOn(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function roundRect(x, y, w, h, r) { roundRectOn(ctx, x, y, w, h, r); }

/* ---------------- 基础工具 ---------------- */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* ---------- 本地存储：隐私模式/被禁用时访问会抛异常，统一兜底 ---------- */
function lsGet(key, fallback) {
  try {
    const v = window.localStorage.getItem(key);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}
function lsSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch (e) { /* 无法持久化不影响对局 */ }
}

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function confirmDialog(title, message, confirmText = '确定', cancelText = '取消') {
  return new Promise((resolve) => {
    const modal = $('confirmModal');
    const okBtn = $('confirmOk');
    const cancelBtn = $('confirmCancel');
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    okBtn.textContent = confirmText;
    cancelBtn.textContent = cancelText;
    modal.classList.remove('hidden');
    okBtn.focus();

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

const NICK_POOL = [
  '公园棋王', '街边老炮', '五子连珠', '天元开局', '堵你活三', '连五就收工',
  '三三禁手', '落子无悔', '悔棋大师', '观棋不语', '长考型选手', '随手一步',
  '不服再来', '一子定乾坤', '半夜下棋人', '佛系棋手', '硬核老棋迷', '菜鸟求轻虐',
  '专治各种不服', '输棋不输嘴', '赢棋靠运气', '想三步再说', '棋盘扫地僧',
  '隔壁棋摊王', '横着连竖着连', '四四也能赢', '堵不住的活三', '爱下天元的人',
];

function nick() {
  let n = lsGet('gomoku.nick', '');
  if (!n || /^棋友\d{3}$/.test(n)) {
    n = NICK_POOL[Math.floor(Math.random() * NICK_POOL.length)];
    lsSet('gomoku.nick', n);
  }
  return n;
}

function setNick(n) {
  n = (n || '').trim().slice(0, 12);
  if (n) lsSet('gomoku.nick', n);
}

function tokenKey(roomId) { return 'gomoku.token.' + roomId; }

function fmtClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ':' + String(s).padStart(2, '0');
}

function fmtTime(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* ============================================================
 * 大厅
 * ============================================================ */
async function loadRooms() {
  try {
    const res = await fetch('api/gomoku/rooms', { cache: 'no-store' });
    const data = await res.json();
    if (!data.ok) throw new Error();
    S.rooms = data.rooms || [];
    renderRoomList();
  } catch (e) {
    $('roomGrid').innerHTML = '<div class="empty-hint">加载失败，请点击刷新重试</div>';
  }
}

function renderRoomList() {
  const grid = $('roomGrid');
  const list = S.rooms;
  $('statRooms').textContent = list.length;
  $('statLive').textContent = list.filter((r) => r.status === 'playing').length;

  if (!list.length) {
    grid.innerHTML = '<div class="empty-hint">还没有棋室，创建一间并邀请朋友来对弈吧</div>';
    return;
  }

  grid.innerHTML = list.map((r) => {
    const chip = r.status === 'playing'
      ? '<span class="chip live">对局中</span>'
      : r.status === 'waiting'
        ? '<span class="chip waiting">等待棋手</span>'
        : '<span class="chip over">已结束</span>';
    const blackName = r.black ? esc(r.black) : '虚位以待';
    const whiteName = r.white ? esc(r.white) : '虚位以待';
    return `
      <div class="room-card" data-id="${esc(r.id)}">
        <div class="room-card-head">
          <div class="room-card-name">${esc(r.name)}</div>
          ${chip}
        </div>
        <div class="room-card-row"><span class="dot ${r.black ? (r.blackOnline ? 'black' : 'off') : 'off'}"></span>黑 · ${blackName}</div>
        <div class="room-card-row"><span class="dot ${r.white ? (r.whiteOnline ? 'red' : 'off') : 'off'}"></span>白 · ${whiteName}</div>
        <div class="room-card-foot">
          <span>观战 ${r.spectators}</span>
          <span>${r.moveCount} 手</span>
        </div>
      </div>`;
  }).join('');

  grid.querySelectorAll('.room-card').forEach((el) => {
    el.addEventListener('click', () => enterRoom(el.dataset.id));
  });
}

async function createRoom() {
  const btn = $('createBtn');
  const name = $('nickInput').value.trim() || nick();
  setNick(name);
  btn.disabled = true;
  try {
    const mode = $('modeSelect')?.value === 'ai' ? 'ai' : 'multi';
    const aiLevel = $('levelSelect')?.value || 'normal';
    const humanColor = $('colorSelect')?.value || 'b';
    const body = { name, roomName: $('roomNameInput').value.trim() };
    if (mode === 'ai') { body.mode = 'ai'; body.aiLevel = aiLevel; body.humanColor = humanColor; }
    const res = await fetch('api/gomoku/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '创建失败');
    lsSet(tokenKey(data.roomId), data.token);
    enterRoom(data.roomId);
  } catch (e) {
    toast(e.message || '创建失败');
  } finally {
    btn.disabled = false;
  }
}

/* ============================================================
 * 进入 / 离开棋室
 * ============================================================ */
function enterRoom(roomId) {
  leaveRoom(true);
  S.roomId = roomId;
  S.token = lsGet(tokenKey(roomId), '') || '';
  S.room = null;
  S.seq = 0;
  S.hover = null;
  clearPendingTap();
  S.choseSpec = false;
  S.joined = false;
  S.lastChatId = 0;
  S.lastDanmakuId = 0;
  S.histSig = '';
  S.view = 'room';

  if (location.hash !== '#r=' + roomId) location.hash = '#r=' + roomId;

  $('lobby').classList.add('hidden');
  $('roomView').classList.remove('hidden');
  $('chatList').innerHTML = '';
  $('joinOverlay').classList.add('hidden');
  $('banner').classList.add('hidden');

  pollLoop(roomId);

  clearInterval(S.clockTimer);
  S.clockTimer = setInterval(tickClock, 250);

  requestAnimationFrame(() => {
    resizeCanvas();
    scheduleDraw();
  });
}

function leaveRoom(silent) {
  stopPolling();
  clearInterval(S.clockTimer);
  S.clockTimer = null;
  S.roomId = null;
  S.room = null;
  S.seq = 0;
  S.hover = null;
  clearPendingTap();
  if (silent) return;
  S.view = 'lobby';
  if (location.hash) history.replaceState(null, '', location.pathname);
  $('roomView').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  loadRooms();
}

function backToLobby() {
  leaveRoom(false);
}

/* ============================================================
 * 轮询同步
 * ============================================================ */
let pollGen = 0;
let pollAbort = null;

/** 终止当前轮询循环：代数 +1 并中断在途请求，避免离开后再进入同一棋室时叠加循环 */
function stopPolling() {
  pollGen += 1;
  if (pollAbort) {
    try { pollAbort.abort(); } catch (e) { /* 已结束 */ }
    pollAbort = null;
  }
  S.polling = false;
}

async function pollLoop(roomId) {
  pollGen += 1;
  const gen = pollGen;
  if (pollAbort) {
    try { pollAbort.abort(); } catch (e) { /* 已结束 */ }
  }
  const controller = new AbortController();
  pollAbort = controller;
  S.polling = true;
  const stale = () => gen !== pollGen || S.roomId !== roomId;

  while (!stale()) {
    const started = Date.now();
    try {
      const url = `api/gomoku/rooms/${roomId}/sync?token=${encodeURIComponent(S.token)}&since=${S.seq}`;
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (stale()) return;
      if (res.status === 404) {
        toast('棋室不存在或已过期');
        leaveRoom(false);
        return;
      }
      const data = await res.json();
      if (stale()) return;
      if (data.ok && data.state) {
        applyState(data.state);
        S.failures = 0;
      } else {
        // 限流等非致命错误：退避后重试，避免空转
        S.failures += 1;
        await sleep(Math.min(5000, 600 * S.failures));
      }
    } catch (e) {
      if (stale()) return;
      S.failures += 1;
      await sleep(Math.min(5000, 600 * S.failures));
    }
    const cost = Date.now() - started;
    if (cost < 300) await sleep(300 - cost);
  }
}

function applyState(st) {
  if (S.room && st.seq < S.seq) return;
  const firstState = !S.room;
  S.room = st;
  S.seq = st.seq;
  S.role = st.myColor;
  S.recvAt = performance.now();

  // 轮次或对局状态变化后，作废触屏待确认的落点
  if (S.pendingTap && (st.turn !== st.myColor || st.status !== 'playing')) {
    clearPendingTap();
    S.hover = null;
  }

  if (st.myColor !== 'spec') {
    S.joined = true;
    $('joinOverlay').classList.add('hidden');
  } else if (!S.choseSpec && !S.joined) {
    showJoinOverlay(st);
  }

  // 解散按钮：由服务端按创建者身份与对局状态下发
  $('deleteBtn').style.display = st.canDelete ? '' : 'none';

  $('roomTitle').textContent = st.name;
  const chip = $('roomStatus');
  chip.className = 'chip ' + (st.status === 'playing' ? 'live' : st.status === 'waiting' ? 'waiting' : 'over');
  chip.textContent = st.status === 'playing' ? '对局中' : st.status === 'waiting' ? '等待棋手' : '已结束';

  renderSeats(st);
  renderMyRole(st);
  renderHint(st);
  renderBanner(st);
  renderButtons(st);
  maybeAskUndo(st);
  renderMoveLog(st);
  appendChat(st.chat || [], firstState);
  updateSpecList(st);
  scheduleDraw();
}

/** 对手发起悔棋时自动弹出确认框，同一请求只弹一次 */
function maybeAskUndo(st) {
  const pending = st.undo && st.undo.pending;
  if (!pending) {
    S.undoPromptAt = 0;
    return;
  }
  if (!pending.canRespond || S.undoPromptAt === pending.at) return;
  S.undoPromptAt = pending.at;
  const name = (st.players[pending.by] && st.players[pending.by].name) || '对方';
  confirmDialog('悔棋请求', `${name} 想悔棋，是否同意回退到对方落子前？`, '同意', '拒绝')
    .then((ok) => postAction('undo', { action: ok ? 'accept' : 'reject' }));
}

function renderSeats(st) {
  paintSeat('seatBlack', st.players.b, 'b', st);
  paintSeat('seatWhite', st.players.w, 'w', st);
}

function paintSeat(id, p, color, st) {
  const el = $(id);
  const nameEl = el.querySelector('.seat-name');
  if (p) {
    nameEl.innerHTML = `<span class="presence ${p.online || p.isAI ? '' : 'off'}"></span>${esc(p.name)}`;
    const tag = p.isAI ? ' · AI' : (p.online ? ' · 在线' : ' · 离线');
    el.querySelector('.seat-meta').textContent = (color === 'b' ? '黑方 · 先手' : '白方 · 后手') + tag;
  } else {
    nameEl.textContent = '虚位以待';
    el.querySelector('.seat-meta').textContent = color === 'b' ? '黑方 · 先手' : '白方 · 后手';
  }
  el.classList.toggle('active', st.status === 'playing' && st.turn === color);
}

function renderMyRole(st) {
  const el = $('myRole');
  if (st.myColor === 'b') { el.textContent = '黑方棋手'; el.style.color = '#a9c8ff'; }
  else if (st.myColor === 'w') { el.textContent = '白方棋手'; el.style.color = '#f0dcb4'; }
  else { el.textContent = '观战者'; el.style.color = ''; }
}

function renderHint(st) {
  const el = $('turnHint');
  if (st.status === 'waiting') {
    el.innerHTML = '等待另一位棋手入座<br>把邀请链接发给朋友，或等观战者上座';
  } else if (st.status === 'over') {
    if (!st.winner) {
      el.innerHTML = '本局结束 · <strong>和棋</strong>（棋盘已满）';
    } else {
      const winner = st.winner === 'b' ? '黑方' : '白方';
      el.innerHTML = `本局结束 · <strong>${winner}获胜</strong>（${REASON[st.endReason] || '结束'}）`;
    }
  } else if (st.myColor === st.turn) {
    el.innerHTML = '<strong>轮到你落子</strong> · 每步限时 60 秒';
  } else if (st.myColor === 'spec') {
    el.innerHTML = (st.turn === 'b' ? '黑方' : '白方') + '正在思考… · 你正在观战';
  } else {
    el.textContent = '等待对方落子…';
  }
}

function renderBanner(st) {
  const b = $('banner');
  if (st.status === 'playing') {
    b.classList.add('hidden');
    return;
  }
  b.classList.remove('hidden');
  if (st.status === 'waiting') {
    b.innerHTML = '等待棋手入座<small>分享邀请链接，即可开始对弈</small>';
  } else if (!st.winner) {
    b.innerHTML = '和棋<small>点击「重新开始」再来一局</small>';
  } else {
    const winner = st.winner === 'b' ? '黑方' : '白方';
    b.innerHTML = `${winner}胜 · ${REASON[st.endReason] || ''}<small>点击「重新开始」再来一局</small>`;
  }
}

function renderButtons(st) {
  const resign = $('resignBtn');
  const rematch = $('rematchBtn');
  const undo = $('undoBtn');
  const isPlayer = st.myColor === 'b' || st.myColor === 'w';
  resign.disabled = !(isPlayer && st.status === 'playing');
  rematch.disabled = !(isPlayer && st.status === 'over');

  const u = st.undo || { remaining: 0 };
  if (u.pending && u.pending.mine) {
    undo.textContent = '等待对方同意…';
    undo.disabled = true;
  } else {
    undo.textContent = u.remaining > 0 ? `悔棋 (剩 ${u.remaining})` : '悔棋';
    undo.disabled = !u.canRequest;
  }

  const voted = (st.rematch || []).includes(st.myColor);
  if (st.status === 'over' && isPlayer && st.players.b && st.players.w && voted) {
    rematch.textContent = '等待对手确认…';
    rematch.disabled = true;
  } else {
    rematch.textContent = '重新开始';
  }
}

function renderMoveLog(st) {
  const hist = st.history || [];
  $('moveCount').textContent = st.moveCount;
  const tail = hist.length ? hist[hist.length - 1] : null;
  const sig = hist.length + ':' + (tail ? tail.n + tail.text : '');
  if (sig === S.histSig) return;
  S.histSig = sig;

  const el = $('moveLog');
  if (!hist.length) {
    el.innerHTML = '<div class="move-empty">开局后此处记录落子坐标</div>';
    renderLastMove(null);
    return;
  }

  const rows = new Map();
  for (const mv of hist) {
    const key = Math.ceil(mv.n / 2);
    let row = rows.get(key);
    if (!row) {
      row = { n: key, b: '', w: '' };
      rows.set(key, row);
    }
    if (mv.color === 'b') row.b = mv.text;
    else row.w = mv.text;
  }
  const keys = Array.from(rows.keys()).sort((a, b) => a - b);
  let html = '';
  keys.forEach((key, i) => {
    const row = rows.get(key);
    const isLast = i === keys.length - 1;
    html += `<div class="mv-row${isLast ? ' last' : ''}">`
      + `<span class="mv-n">${row.n}</span>`
      + `<span class="mv-black">${esc(row.b || '')}</span>`
      + `<span class="mv-white">${esc(row.w || '')}</span>`
      + '</div>';
  });
  el.innerHTML = html;
  el.scrollTop = el.scrollHeight;
  renderLastMove(hist[hist.length - 1]);
}

function renderLastMove(mv) {
  const el = $('lastMove');
  if (!mv) {
    el.textContent = '';
    el.classList.remove('pop');
    return;
  }
  el.textContent = (mv.color === 'b' ? '黑 ' : '白 ') + mv.text;
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
}

function updateSpecList(st) {
  $('specCount').textContent = st.spectatorsCount;
  const el = $('specList');
  if (!st.spectatorsCount) {
    el.textContent = '还没有人观战';
  } else {
    el.innerHTML = (st.spectators || []).map((n) => esc(n)).join(' · ')
      + (st.spectatorsCount > (st.spectators || []).length ? ' 等 ' + st.spectatorsCount + ' 人' : '');
  }
}

/* ============================================================
 * 加入 / 座位
 * ============================================================ */
function seatState(p) {
  if (!p) return 'free';
  if (p.isAI) return 'ai';
  return p.online ? 'taken' : 'offline';
}

function showJoinOverlay(st) {
  const overlay = $('joinOverlay');
  overlay.classList.remove('hidden');
  const states = { b: seatState(st.players.b), w: seatState(st.players.w) };
  overlay.querySelectorAll('.join-actions .btn').forEach((btn) => {
    const seat = btn.dataset.seat;
    if (seat !== 'b' && seat !== 'w') return;
    const label = seat === 'b' ? '执黑' : '执白';
    const sub = seat === 'b' ? '先手' : '后手';
    const s = states[seat];
    // 空座与离线超过判定窗口的座位都可以入座（服务端仍按 60 秒离线判定）；
    // 在线棋手与电脑座位不可入座
    btn.disabled = !(s === 'free' || s === 'offline');
    btn.innerHTML = s === 'free' ? `${label} <small>${sub}</small>`
      : s === 'offline' ? `${label} <small>离线可接替</small>`
      : s === 'ai' ? `${label} · 电脑`
      : `${label} · 已占`;
  });
  const freeAny = states.b === 'free' || states.w === 'free';
  const offlineAny = states.b === 'offline' || states.w === 'offline';
  $('joinDesc').textContent = freeAny ? '先到先得，空位可入座'
    : offlineAny ? '有棋手已离线，可接替其座位入座'
    : '两个座位都已坐满，你可以观战';
}

async function joinRoom(seat) {
  if (!S.roomId) return;
  const name = nick();
  // 只有观战是幂等的；入座可能接替离线棋手，结果未知时重发会造成重复入座
  const idempotent = seat === 'spec';
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`api/gomoku/rooms/${S.roomId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, seat, token: S.token }),
      });
      let data = null;
      try {
        data = await res.json();
      } catch (e) {
        data = null;
      }
      if (!data) {
        if (idempotent && attempt < 3) { await sleep(200 + attempt * 200); continue; }
        toast('网络异常，请稍后重试');
        return;
      }
      if (!res.ok || !data.ok) {
        if ((res.status === 404 || (res.status === 403 && data.error && data.error.includes('不存在'))) && attempt < 3) {
          await sleep(200 + attempt * 200); continue;
        }
        toast(data.error || '加入失败');
        return;
      }
      S.token = data.token;
      lsSet(tokenKey(S.roomId), data.token);
      if (seat === 'spec') S.choseSpec = true;
      S.joined = true;
      $('joinOverlay').classList.add('hidden');
      if (data.state) applyState(data.state);
      return;
    } catch (e) {
      if (idempotent && attempt === 0) { await sleep(300); continue; }
      toast('网络异常，请检查网络后重试');
      return;
    }
  }
}

/* ============================================================
 * 落子 / 聊天
 * ============================================================ */
/**
 * 提交非幂等操作（落子 / 悔棋 / 认输 / 重开 / 聊天）。
 * 响应无法解析或网络出错时绝不重发：请求可能已经在服务端生效，
 * 重发会造成重复落子、重复悔棋等二次提交；最终状态交给长轮询同步。
 */
async function postAction(action, body) {
  if (!S.roomId) return null;
  try {
    const res = await fetch(`api/gomoku/rooms/${S.roomId}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ token: S.token }, body || {})),
    });
    let data = null;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }
    if (!data) {
      toast('服务器响应异常，操作结果未确认，请查看棋局');
      return null;
    }
    if (!res.ok || !data.ok) {
      toast(data.error || '操作失败');
      return null;
    }
    if (data.state) applyState(data.state);
    return data;
  } catch (e) {
    toast('网络异常，请检查网络后重试');
    return null;
  }
}

async function sendMove(x, y) {
  if (S.busy) return;
  const st = S.room;
  if (!st) return;
  S.busy = true;
  S.hover = null;
  clearPendingTap();
  // 乐观更新
  const board = st.board || (st.board = []);
  while (board.length < SIZE) board.push([]);
  for (let i = 0; i < SIZE; i++) while (board[i].length < SIZE) board[i].push(null);
  const prev = board[y][x];
  const prevLastMove = st.lastMove;
  const prevMoveCount = st.moveCount;
  const prevTurn = st.turn;
  board[y][x] = st.myColor;
  st.lastMove = { x, y, color: st.myColor };
  st.moveCount = (st.moveCount || 0) + 1;
  st.turn = st.turn === 'b' ? 'w' : 'b';
  scheduleDraw();

  const ok = await postAction('move', { x, y });
  if (!ok) {
    board[y][x] = prev;
    st.lastMove = prevLastMove;
    st.moveCount = prevMoveCount;
    st.turn = prevTurn;
    scheduleDraw();
  }
  S.busy = false;
}

async function sendChat(e) {
  e.preventDefault();
  const input = $('chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  await postAction('chat', { text });
}

/* ============================================================
 * 聊天与弹幕渲染
 * ============================================================ */
function appendChat(msgs, firstState) {
  const list = $('chatList');
  let added = 0;
  for (const m of msgs) {
    if (m.id <= S.lastChatId) continue;
    S.lastChatId = m.id;
    added += 1;
    const div = document.createElement('div');
    if (m.role === 'sys') {
      div.className = 'msg sys';
      div.textContent = m.text;
    } else {
      div.className = 'msg ' + m.role;
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = m.name;
      const time = document.createElement('span');
      time.className = 'time';
      time.textContent = fmtTime(m.at);
      const txt = document.createElement('span');
      txt.textContent = m.text;
      div.appendChild(time);
      div.appendChild(who);
      div.appendChild(txt);
      if (m.role !== 'spec' && S.room && m.name === S.room.players[m.role]?.name) div.classList.add('self');
    }
    list.appendChild(div);

    if (!firstState && m.role !== 'sys' && m.id > S.lastDanmakuId) {
      spawnDanmaku(m);
    }
    if (m.id > S.lastDanmakuId) S.lastDanmakuId = m.id;
  }
  if (added) {
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 140;
    if (nearBottom || added <= 2) list.scrollTop = list.scrollHeight;
  }
}

function spawnDanmaku(m) {
  if (!S.danmakuOn) return;
  const layer = $('danmakuLayer');
  if (!layer || layer.children.length > 14) return;

  const el = document.createElement('div');
  el.className = 'danmaku-item ' + (m.role || 'spec');
  const who = document.createElement('span');
  who.className = 'dm-name';
  who.textContent = m.name;
  el.appendChild(who);
  el.appendChild(document.createTextNode(m.text));

  el.style.top = (4 + Math.random() * 78) + '%';
  layer.appendChild(el);

  const dist = layer.clientWidth + el.offsetWidth + 60;
  const duration = Math.max(5200, (dist / 0.13));

  if (el.animate) {
    const anim = el.animate(
      [{ transform: 'translateX(0px)' }, { transform: `translateX(-${dist}px)` }],
      { duration, easing: 'linear', fill: 'forwards' }
    );
    anim.onfinish = () => el.remove();
  } else {
    setTimeout(() => el.remove(), duration);
  }
}

/* ============================================================
 * 计时
 * ============================================================ */
function tickClock() {
  const st = S.room;
  if (!st) return;
  const elapsed = performance.now() - S.recvAt;
  const left = st.status === 'playing' ? Math.max(0, st.timeLeft - elapsed) : st.timeLeft;
  const blackEl = $('clockBlack');
  const whiteEl = $('clockWhite');

  if (st.status === 'playing' && st.turn === 'w') {
    whiteEl.textContent = fmtClock(left);
    blackEl.textContent = fmtClock(st.limit);
  } else if (st.status === 'playing') {
    blackEl.textContent = fmtClock(left);
    whiteEl.textContent = fmtClock(st.limit);
  } else {
    blackEl.textContent = fmtClock(st.limit);
    whiteEl.textContent = fmtClock(st.limit);
  }
  blackEl.classList.toggle('hot', st.status === 'playing' && st.turn === 'b' && left < 10000);
  whiteEl.classList.toggle('hot', st.status === 'playing' && st.turn === 'w' && left < 10000);
}

/* ============================================================
 * 棋盘绘制
 * ============================================================ */
const canvas = $('boardCanvas');
const ctx = canvas.getContext('2d');
const geo = { w: 0, h: 0, cell: 0, ox: 0, oy: 0 };

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  geo.w = rect.width;
  geo.h = rect.height;
  const cell = Math.min(rect.width, rect.height) / (SIZE - 1 + 2.05);
  geo.cell = cell;
  geo.ox = (rect.width - cell * (SIZE - 1)) / 2;
  geo.oy = (rect.height - cell * (SIZE - 1)) / 2;

  bgCache = null; bgCacheKey = '';
  stoneCache = null; stoneCacheKey = '';
  scheduleDraw();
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

function px(c) { return geo.ox + c * geo.cell; }
function py(r) { return geo.oy + r * geo.cell; }

function drawBoard() {
  const st = S.room;
  const { w, h, cell } = geo;
  if (!w || !h || !cell) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // 1. 棋盘底图（离屏缓存）
  const bk = S.skin + '|' + w.toFixed(0) + '|' + h.toFixed(0) + '|' + cell.toFixed(1);
  if (!bgCache || bgCacheKey !== bk) buildBgCache(bk);
  CanvasUtils.drawBackground(ctx, bgCache, w, h);

  if (!st) return;

  // 2. 落子（离屏 sprite）
  const sk = skin().stones;
  const skKey = S.skin + '|' + cell.toFixed(1);
  if (!stoneCache || stoneCacheKey !== skKey) buildStoneCache(skKey);
  const board = st.board || [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const v = board[y] ? board[y][x] : null;
      if (v === 'b' || v === 'w') {
        const sp = v === 'b' ? stoneCache.b : stoneCache.w;
        CanvasUtils.drawCenteredSprite(ctx, sp, px(x), py(y), dpr);
      }
    }
  }

  const pal = skin().board;

  // 3. 最后一手标记
  if (st.lastMove) {
    const lm = st.lastMove;
    ctx.save();
    ctx.beginPath();
    ctx.arc(px(lm.x), py(lm.y), Math.max(2, cell * 0.09), 0, Math.PI * 2);
    ctx.fillStyle = lm.color === 'b' ? pal.last_b : pal.last_w;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  // 4. 悬停预览（触屏模式下作为待确认落点，显示更明显）
  if (S.hover && st.status === 'playing' && st.myColor === st.turn && st.myColor !== 'spec') {
    const { x, y } = S.hover;
    if (!board[y] || !board[y][x]) {
      const sp = st.myColor === 'b' ? stoneCache.b : stoneCache.w;
      const pending = S.touchMode && S.pendingTap
        && S.pendingTap.x === x && S.pendingTap.y === y;
      ctx.save(); ctx.globalAlpha = pending ? 0.72 : 0.38;
      CanvasUtils.drawCenteredSprite(ctx, sp, px(x), py(y), dpr);
      if (pending) {
        ctx.beginPath();
        ctx.arc(px(x), py(y), Math.max(4, cell * 0.52), 0, Math.PI * 2);
        ctx.strokeStyle = pal.win;
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.9;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 5. 获胜连线
  if (st.winLine && st.winLine.length >= 2) {
    const first = st.winLine[0];
    const last = st.winLine[st.winLine.length - 1];
    ctx.save();
    ctx.strokeStyle = pal.win;
    ctx.lineWidth = Math.max(3, cell * 0.13);
    ctx.lineCap = 'round';
    ctx.shadowColor = pal.winOuter;
    ctx.shadowBlur = cell * 0.5;
    ctx.beginPath();
    ctx.moveTo(px(first[0]), py(first[1]));
    ctx.lineTo(px(last[0]), py(last[1]));
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = pal.winRing;
    ctx.lineWidth = Math.max(1.5, cell * 0.05);
    for (const [x, y] of st.winLine) {
      ctx.beginPath();
      ctx.arc(px(x), py(y), cell * 0.3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/* ---------- 棋盘底图缓存 ---------- */
function buildBgCache(key) {
  const { w, h, cell } = geo;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const off = document.createElement('canvas');
  off.width = Math.round(w * dpr);
  off.height = Math.round(h * dpr);
  const g = off.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pal = skin().board;

  // 木色底
  const bg = g.createLinearGradient(0, 0, w * 0.7, h);
  bg.addColorStop(0, pal.bg[0]);
  bg.addColorStop(0.5, pal.bg[1]);
  bg.addColorStop(1, pal.bg[2]);
  roundRectOn(g, 0, 0, w, h, 16);
  g.fillStyle = bg;
  g.fill();

  // 木纹
  g.save();
  g.strokeStyle = pal.grain;
  g.lineWidth = 1;
  for (let i = 0; i < 26; i++) {
    const y = (i / 26) * h + ((i * 37) % 13);
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(w * 0.32, y + 6, w * 0.62, y - 7, w, y + 3);
    g.stroke();
  }
  g.restore();

  // 外框
  const m = cell * 0.62;
  g.strokeStyle = pal.border;
  g.lineWidth = Math.max(2, cell * 0.05);
  g.strokeRect(geo.ox - m, geo.oy - m, cell * (SIZE - 1) + m * 2, cell * (SIZE - 1) + m * 2);
  g.strokeStyle = pal.border2;
  g.lineWidth = Math.max(1, cell * 0.02);
  g.strokeRect(geo.ox - m * 0.6, geo.oy - m * 0.6, cell * (SIZE - 1) + m * 1.2, cell * (SIZE - 1) + m * 1.2);

  // 格线
  g.strokeStyle = pal.line;
  g.lineWidth = Math.max(1, cell * 0.018);
  g.beginPath();
  for (let i = 0; i < SIZE; i++) {
    g.moveTo(px(0), py(i));
    g.lineTo(px(SIZE - 1), py(i));
    g.moveTo(px(i), py(0));
    g.lineTo(px(i), py(SIZE - 1));
  }
  g.stroke();

  // 星位
  g.fillStyle = pal.star;
  for (const [x, y] of [[3, 3], [11, 3], [3, 11], [11, 11], [7, 7]]) {
    g.beginPath();
    g.arc(px(x), py(y), Math.max(1.6, cell * 0.085), 0, Math.PI * 2);
    g.fill();
  }

  // 坐标
  g.save();
  g.fillStyle = pal.coord;
  g.font = `600 ${Math.max(8, Math.round(cell * 0.3))}px "Helvetica Neue", Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i < SIZE; i++) {
    g.fillText(String.fromCharCode(65 + i), px(i), py(0) - cell * 0.72);
    g.fillText(String(SIZE - i), px(0) - cell * 0.72, py(i));
  }
  g.restore();

  bgCache = off; bgCacheKey = key;
}

/* ---------- 棋子 sprite 缓存 ---------- */
function buildStoneCache(key) {
  const { cell } = geo;
  const r = cell * 0.44;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = Math.ceil(r * 2.18 + cell * 0.16);
  const cx = size / 2;
  const cy = size / 2 + cell * 0.03;
  const pieces = {};
  for (const color of ['b', 'w']) {
    const sk = skin().stones[color];
    const off = document.createElement('canvas');
    off.width = Math.round(size * dpr);
    off.height = Math.round(size * dpr);
    const g = off.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 投影
    g.save();
    g.beginPath();
    g.arc(cx + cell * 0.035, cy + cell * 0.06, r, 0, Math.PI * 2);
    g.fillStyle = color === 'b' ? 'rgba(10, 8, 4, 0.32)' : 'rgba(60, 45, 20, 0.28)';
    g.fill();
    g.restore();
    // 本体
    const grad = g.createRadialGradient(cx - r * 0.34, cy - r * 0.4, r * 0.12, cx, cy, r * 1.04);
    grad.addColorStop(0, sk.top);
    grad.addColorStop(0.42, sk.mid);
    grad.addColorStop(1, sk.bot);
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = grad;
    g.fill();
    // 描边
    g.strokeStyle = sk.stroke;
    g.lineWidth = Math.max(1, cell * 0.018);
    g.stroke();
    // 高光
    g.save();
    g.beginPath();
    g.ellipse(cx - r * 0.32, cy - r * 0.38, r * 0.34, r * 0.22, -0.7, 0, Math.PI * 2);
    g.fillStyle = `rgba(255, 255, 255, ${sk.glossA})`;
    g.fill();
    g.restore();
    pieces[color] = off;
  }
  stoneCache = pieces; stoneCacheKey = key;
}

function hitTest(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const c = Math.round((x - geo.ox) / geo.cell);
  const r = Math.round((y - geo.oy) / geo.cell);
  if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return null;
  const dx = x - px(c);
  const dy = y - py(r);
  if (Math.hypot(dx, dy) > geo.cell * 0.52) return null;
  return { x: c, y: r };
}

function clearPendingTap() {
  S.pendingTap = null;
  if (S.pendingTimer) {
    clearTimeout(S.pendingTimer);
    S.pendingTimer = null;
  }
}

// 触屏先预览、再点同一交叉点确认，避免 15 路棋盘上误触直接落子
canvas.addEventListener('pointerdown', (e) => {
  S.touchMode = e.pointerType === 'touch';
});
canvas.addEventListener('touchstart', () => {
  S.touchMode = true;
}, { passive: true });

canvas.addEventListener('mousemove', (e) => {
  if (S.touchMode) return;
  const st = S.room;
  if (!st || st.status !== 'playing' || st.myColor === 'spec' || st.turn !== st.myColor) {
    if (S.hover) { S.hover = null; scheduleDraw(); }
    return;
  }
  const hit = hitTest(e.clientX, e.clientY);
  const same = S.hover && hit && S.hover.x === hit.x && S.hover.y === hit.y;
  if (same || (!hit && !S.hover)) return;
  S.hover = hit;
  scheduleDraw();
});

canvas.addEventListener('mouseleave', () => {
  if (S.touchMode) return;
  if (S.hover) { S.hover = null; scheduleDraw(); }
});

canvas.addEventListener('click', (e) => {
  const st = S.room;
  if (!st || S.busy) return;
  const hit = hitTest(e.clientX, e.clientY);
  if (!hit) return;
  const my = st.myColor;
  if (my !== 'b' && my !== 'w') {
    toast('观战模式不能落子');
    return;
  }
  if (st.status !== 'playing') return;
  if (st.turn !== my) {
    toast('还没轮到你落子');
    return;
  }
  if (st.board[hit.y] && st.board[hit.y][hit.x]) return;

  if (S.touchMode) {
    const p = S.pendingTap;
    if (!p || p.x !== hit.x || p.y !== hit.y) {
      clearPendingTap();
      S.pendingTap = hit;
      S.hover = hit;
      S.pendingTimer = setTimeout(() => {
        S.pendingTap = null;
        S.pendingTimer = null;
        S.hover = null;
        scheduleDraw();
      }, 4000);
      scheduleDraw();
      return;
    }
    clearPendingTap();
  }
  sendMove(hit.x, hit.y);
});

/* ============================================================
 * 事件绑定与启动
 * ============================================================ */
function bind() {
  $('nickInput').value = nick();
  $('createBtn').addEventListener('click', createRoom);
  $('roomNameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') createRoom(); });
  const toggleAIOpts = () => {
    const isAI = $('modeSelect')?.value === 'ai';
    const cs = $('colorSelect');
    const ls = $('levelSelect');
    if (cs) cs.style.display = isAI ? 'inline-flex' : 'none';
    if (ls) ls.style.display = isAI ? 'inline-flex' : 'none';
  };
  $('modeSelect')?.addEventListener('change', toggleAIOpts);
  toggleAIOpts();
  $('refreshBtn').addEventListener('click', loadRooms);
  $('backBtn').addEventListener('click', backToLobby);
  $('brandHome').addEventListener('click', () => { if (S.view === 'room') backToLobby(); });
  $('chatForm').addEventListener('submit', sendChat);

  $('resignBtn').addEventListener('click', async () => {
    const ok = await confirmDialog('认输', '确定认输吗？本局将判对方获胜。', '确定认输');
    if (!ok) return;
    await postAction('resign');
  });
  $('rematchBtn').addEventListener('click', () => postAction('rematch'));
  $('undoBtn').addEventListener('click', async () => {
    const u = S.room && S.room.undo;
    if (!u || !u.canRequest) return;
    const ok = await confirmDialog('悔棋', '悔棋会撤销你最近一手；若对方已经应手，也会一并撤销。每人每局限 3 次。', '确认悔棋');
    if (!ok) return;
    await postAction('undo', { action: 'request' });
  });

  $('inviteBtn').addEventListener('click', async () => {
    const url = location.origin + location.pathname + '#r=' + (S.roomId || '');
    try {
      await navigator.clipboard.writeText(url);
      toast('邀请链接已复制');
    } catch (e) {
      prompt('复制下面的邀请链接：', url);
    }
  });

  $('deleteBtn').addEventListener('click', async () => {
    const ok = await confirmDialog('解散棋室', '确认解散棋室？所有玩家和观战者都会被清退。此操作不可撤销。', '确定解散');
    if (!ok) return;
    const roomId = S.roomId;
    // 解散期间不再同步：服务端会让挂起的长轮询直接收到 404，避免弹出「棋室不存在」
    stopPolling();
    try {
      const r = await fetch(`api/gomoku/rooms/${roomId}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: S.token }),
      });
      const j = await r.json();
      if (j.ok) {
        leaveRoom(false);
        toast('棋室已解散');
        return;
      }
      toast(j.error || '删除失败');
    } catch (e) { toast('网络异常'); }
    if (S.roomId === roomId) pollLoop(roomId); // 删除未生效，恢复同步
  });

  $('danmakuToggle').addEventListener('change', (e) => {
    S.danmakuOn = e.target.checked;
    if (!S.danmakuOn) $('danmakuLayer').innerHTML = '';
  });

  document.querySelectorAll('.join-actions .btn').forEach((btn) => {
    btn.addEventListener('click', () => joinRoom(btn.dataset.seat));
  });

  window.addEventListener('hashchange', () => {
    const m = location.hash.match(/^#r=([a-f0-9]{8})$/);
    if (m) {
      if (m[1] !== S.roomId) enterRoom(m[1]);
    } else if (S.view === 'room') {
      backToLobby();
    }
  });

  window.addEventListener('resize', resizeCanvas);
  if (window.ResizeObserver) {
    new ResizeObserver(() => resizeCanvas()).observe(document.querySelector('.gomoku-board-frame'));
  }

  setInterval(() => {
    if (S.view === 'lobby') loadRooms();
  }, 3500);
}

function setSkin(id) {
  if (!SKINS[id]) return;
  S.skin = id;
  lsSet('gomoku.skin', id);
  bgCache = null; bgCacheKey = '';
  stoneCache = null; stoneCacheKey = '';
  applySkin();
}
function applySkin() {
  const picker = $('skinPicker');
  if (picker) picker.querySelectorAll('.skin-btn').forEach((b) => b.classList.toggle('active', b.dataset.skin === S.skin));
  scheduleDraw();
}
function renderSkinPicker() {
  const el = $('skinPicker');
  if (!el) return;
  el.innerHTML = '';
  Object.keys(SKINS).forEach((key) => {
    const s = SKINS[key];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'skin-btn' + (S.skin === key ? ' active' : '');
    btn.dataset.skin = key;
    btn.title = s.name + '皮肤';
    const dot = document.createElement('i');
    dot.style.background = s.swatch;
    btn.appendChild(dot);
    btn.appendChild(document.createTextNode(s.name));
    btn.addEventListener('click', () => setSkin(key));
    el.appendChild(btn);
  });
}

function start() {
  bind();
  renderSkinPicker();
  applySkin();
  const m = location.hash.match(/^#r=([a-f0-9]{8})$/);
  if (m) enterRoom(m[1]);
  else loadRooms();
}

start();

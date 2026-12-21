'use strict';

/* ============================================================
 * 盲盒暗兽棋 · 前端
 * ============================================================ */

const ANIMALS = [
  { key: 'mouse', name: '鼠', rank: 1 },
  { key: 'cat', name: '猫', rank: 2 },
  { key: 'dog', name: '狗', rank: 3 },
  { key: 'wolf', name: '狼', rank: 4 },
  { key: 'leopard', name: '豹', rank: 5 },
  { key: 'tiger', name: '虎', rank: 6 },
  { key: 'lion', name: '狮', rank: 7 },
  { key: 'elephant', name: '象', rank: 8 },
];
const ANIMAL_MAP = {};
for (const a of ANIMALS) ANIMAL_MAP[a.key] = a;
const COLOR_NAMES = { r: '红方', b: '蓝方' };

const NICK_POOL = [
  '盲盒猎人', '兽王争锋', '翻牌大师', '老鼠吃象', '暗棋高手',
  '象鼻卷月', '虎啸山林', '猫步轻移', '狼影潜行', '棋盘浪人',
  '一翻开盲盒', '兽棋老饕', '暗兽驯养师', '十六宫探子', '同归于尽',
];

const $ = (id) => document.getElementById(id);

const S = {
  view: 'lobby',
  rooms: [],
  room: null,
  roomId: null,
  token: '',
  seq: 0,
  selected: null,
  boardKey: '',
  lastActionKey: '',
  chatKey: '',
  recvAt: 0,
  clockTimer: null,
};

// 轮询代次：每次进入/离开棋室自增，旧循环与旧响应一律作废
let pollGen = 0;
let pollAbort = null;

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** localStorage 在隐私模式等场景可能抛错，统一兜底 */
function lsGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function lsSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* 忽略 */ }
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
  let n = lsGet('banqi.nick');
  if (!n) {
    n = NICK_POOL[Math.floor(Math.random() * NICK_POOL.length)];
    lsSet('banqi.nick', n);
  }
  return n;
}
function setNick(n) {
  n = (n || '').trim().slice(0, 12);
  if (n) lsSet('banqi.nick', n);
}
function tokenKey(roomId) { return 'banqi.token.' + roomId; }

function fmtClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

async function post(path, payload) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  const d = await r.json().catch(() => ({ ok: false, error: '网络错误' }));
  if (!d.ok) throw new Error(d.error || '操作失败');
  return d;
}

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
    const r = await fetch('api/banqi/rooms', { cache: 'no-store' });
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
  $('statRooms').textContent = rooms.length;
  $('statLive').textContent = rooms.filter((r) => r.status === 'playing').length;

  const grid = $('roomGrid');
  if (!rooms.length) {
    grid.innerHTML = '<div class="empty-hint">暂无棋室，创建一个吧！</div>';
    return;
  }

  grid.innerHTML = rooms.map((room) => {
    const statusChip = room.status === 'playing'
      ? '<span class="chip live">对局中</span>'
      : room.status === 'over'
        ? '<span class="chip over">已结束</span>'
        : `<span class="chip waiting">等待中 ${room.numPlayers}/2</span>`;

    const playerChips = ['a', 'b'].map((slot) => {
      const p = room.players.find((pp) => pp.slot === slot);
      if (!p) return '<span class="bq-mini-player empty"><i></i><span>虚位以待</span></span>';
      const cls = p.color === 'r' ? 'red' : p.color === 'b' ? 'blue' : '';
      return `<span class="bq-mini-player ${cls}"><i></i><span>${esc(p.name)}</span></span>`;
    }).join('');

    const hint = room.numPlayers < 2 ? '点击加入 · 直接开局' : '点击观战';

    return `
      <div class="room-card" data-room="${esc(room.id)}">
        <div class="room-card-head">
          <div class="room-card-name">${esc(room.name)}</div>
          ${statusChip}
        </div>
        <div class="bq-lobby-players">${playerChips}</div>
        <div class="room-card-row">
          <span class="dot"></span>
          <span>${room.numPlayers}/2 玩家 · ${room.spectators} 观战</span>
        </div>
        <div class="room-card-foot"><span>${hint}</span></div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.room-card').forEach((el) => {
    el.addEventListener('click', () => joinRoom(el.dataset.room));
  });
}

async function createRoom() {
  const n = nick();
  const usedName = $('nickInput').value.trim() || n;
  const roomName = $('roomNameInput').value.trim() || '暗兽棋对局';

  // 先让用户选择对战方式
  const pick = await openCreateDialog({
    aiHint: '与电脑一对一，立刻开局',
    aiNote: '人机对战：你坐房主先手翻牌，与电脑对弈，其他人仅可观战。',
  });
  if (!pick) return;

  if (usedName !== n) setNick(usedName);

  try {
    const payload = { name: usedName, roomName };
    if (pick.mode === 'ai') payload.mode = 'ai';
    const d = await post('api/banqi/rooms', payload);
    lsSet(tokenKey(d.roomId), d.token);
    enterRoom(d.roomId, d.token);
  } catch (e) {
    toast('创建失败：' + e.message);
  }
}

async function joinRoom(roomId) {
  const existingToken = lsGet(tokenKey(roomId)) || '';
  try {
    const d = await post('api/banqi/rooms/' + roomId + '/join', {
      token: existingToken,
      name: nick(),
    });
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
  // 作废上一个棋室的轮询循环与在途请求
  pollGen += 1;
  if (pollAbort) { pollAbort.abort(); pollAbort = null; }

  S.roomId = roomId;
  S.token = token;
  S.view = 'room';
  S.seq = 0;
  S.room = null;
  S.boardKey = '';
  S.selected = null;
  S.lastActionKey = '';
  S.chatKey = '';
  S.recvAt = 0;

  $('lobby').classList.add('hidden');
  $('roomView').classList.remove('hidden');
  $('board').innerHTML = '';
  $('chatList').innerHTML = '';
  $('banner').classList.add('hidden');
  if (location.hash !== '#r=' + roomId) location.hash = '#r=' + roomId;

  clearInterval(S.clockTimer);
  S.clockTimer = setInterval(tickClock, 250);

  startPolling(pollGen);
}

function leaveRoom() {
  pollGen += 1;
  if (pollAbort) { pollAbort.abort(); pollAbort = null; }
  clearInterval(S.clockTimer);
  S.clockTimer = null;

  S.view = 'lobby';
  S.room = null;
  S.roomId = null;
  S.token = '';
  S.seq = 0;
  S.selected = null;
  S.boardKey = '';
  S.lastActionKey = '';
  S.chatKey = '';
  $('roomView').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  location.hash = '';
  loadLobby();
}

/* ---------- 长轮询 ---------- */

async function startPolling(gen) {
  while (gen === pollGen && S.view === 'room') {
    if (!S.roomId || !S.token) { await sleep(500); continue; }
    await doSync(gen);
  }
}

async function doSync(gen) {
  const roomId = S.roomId;
  const token = S.token;
  if (!roomId || !token) return;
  const ctl = new AbortController();
  pollAbort = ctl;
  try {
    const since = S.seq || 0;
    const url = `api/banqi/rooms/${roomId}/sync?token=${encodeURIComponent(token)}&since=${since}`;
    const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
    if (gen !== pollGen || S.roomId !== roomId) return;
    if (r.status === 404) {
      toast('棋室不存在或已过期');
      leaveRoom();
      return;
    }
    const d = await r.json();
    if (gen !== pollGen || S.roomId !== roomId) return;
    if (!d.ok || !d.state) { await sleep(1500); return; }
    applyState(d.state);
  } catch (e) {
    if (gen !== pollGen || (e && e.name === 'AbortError')) return;
    await sleep(2000);
  } finally {
    if (pollAbort === ctl) pollAbort = null;
  }
}

/** 统一入口：只接受本棋室、且不比当前状态更旧的快照 */
function applyState(state) {
  if (!state || !S.roomId || state.id !== S.roomId) return;
  if (S.room && state.seq < S.seq) return;
  S.room = state;
  S.seq = state.seq;
  S.recvAt = performance.now();
  renderRoom();
}

/* ---------- 渲染 ---------- */

function playerLabel(room, slot) {
  const p = room.players[slot];
  if (!p) return '';
  return p.color ? `${p.name}（${COLOR_NAMES[p.color]}）` : p.name;
}

function renderRoom() {
  const room = S.room;
  if (!room) return;

  // 顶部
  $('roomTitle').textContent = room.name;
  const chip = $('roomStatus');
  chip.className = 'chip';
  if (room.status === 'playing') { chip.classList.add('live'); chip.textContent = '对局中'; }
  else if (room.status === 'waiting') { chip.classList.add('waiting'); chip.textContent = `等待中 ${room.numPlayers}/2`; }
  else { chip.classList.add('over'); chip.textContent = '已结束'; }

  // 玩家面板
  const seated = room.mySlot === 'a' || room.mySlot === 'b';
  for (const slot of ['a', 'b']) {
    const el = slot === 'a' ? $('playerA') : $('playerB');
    const p = room.players[slot];
    const dot = el.querySelector('.bq-player-dot');
    const nameEl = el.querySelector('.bq-player-info strong');
    const metaEl = el.querySelector('.bq-player-info span');
    const takeBtn = el.querySelector('.bq-takeover');

    dot.className = 'bq-player-dot';
    if (p) {
      if (p.color === 'r') dot.classList.add('red');
      else if (p.color === 'b') dot.classList.add('blue');
      dot.textContent = p.color === 'r' ? '红' : p.color === 'b' ? '蓝' : '?';
      nameEl.textContent = p.name + (p.isAI ? ' · AI' : (p.online ? '' : '（离线）'));
      metaEl.textContent = (p.isAI ? '电脑' : (slot === 'a' ? '房主' : '挑战者'))
        + ' · ' + (p.color ? COLOR_NAMES[p.color] : '阵营待定');
    } else {
      dot.classList.add('empty');
      dot.textContent = '空';
      nameEl.textContent = '虚位以待';
      metaEl.textContent = slot === 'a' ? '房主 · 先手翻牌' : '挑战者';
    }
    el.classList.toggle('active', room.status === 'playing' && room.turn === slot);

    // 空位或持有者离线超过 60 秒 → 允许观战者接替
    const canTake = !seated && room.mySlot !== slot && !!(room.takeover && room.takeover[slot]);
    if (takeBtn) {
      takeBtn.classList.toggle('hidden', !canTake);
      takeBtn.textContent = p ? '接替座位' : '入座';
    }
  }

  // 计数
  $('countRed').textContent = room.counts.r;
  $('countBlue').textContent = room.counts.b;
  $('idleCount').textContent = room.idlePlies + '/' + room.idleLimit;

  // 我的身份
  const myRole = $('myRole');
  if (seated) {
    myRole.textContent = room.myColor ? COLOR_NAMES[room.myColor] : '在席（阵营待定）';
  } else {
    myRole.textContent = '观战者';
  }

  // 按钮
  $('resignBtn').disabled = !(seated && room.status === 'playing');
  $('rematchBtn').classList.toggle('hidden', !(seated && room.status === 'over'));
  const myRematch = room.rematch && (room.mySlot === 'a' ? room.rematch.a : room.mySlot === 'b' ? room.rematch.b : false);
  $('rematchBtn').textContent = myRematch ? '等待对手确认…' : '再来一局';
  $('rematchBtn').disabled = !!myRematch;
  $('deleteBtn').classList.toggle('hidden', !room.canDelete);

  // 回合提示
  $('turnHint').textContent = turnHintText(room);
  tickClock();

  // 观战区
  $('specCount').textContent = room.spectatorsCount;
  $('specList').textContent = room.spectatorsCount
    ? (room.spectators || []).join('、')
    : '还没有人观战';

  renderBoard(room);
  renderChat(room);
  renderBanner(room);
}

/** 回合倒计时：超时后服务端会自动替该玩家行动 */
function tickClock() {
  const room = S.room;
  const el = $('turnClock');
  const box = $('turnClockBox');
  if (!el || !box) return;
  if (!room || room.status !== 'playing') {
    el.textContent = '--';
    box.classList.remove('hot');
    box.title = '';
    return;
  }
  const left = Math.max(0, room.timeLeft - (performance.now() - S.recvAt));
  el.textContent = left > 0 ? fmtClock(left) : '超时';
  box.classList.toggle('hot', left <= 10000);
  box.title = left > 0 ? '超时后系统会自动替当前玩家行动' : '已超时，系统即将自动行动';
}

function turnHintText(room) {
  if (room.status === 'waiting') return '等待对手加入，加入后自动开局…';
  if (room.status === 'over') return '本局已结束，可发起再来一局。';

  const turnName = playerLabel(room, room.turn) || '对手';
  const isMyTurn = room.mySlot === room.turn;

  if (!room.colorAssigned) {
    return isMyTurn
      ? '你执先手：请翻开任意一张暗棋，翻到什么颜色就执什么颜色。'
      : `等待 ${turnName} 翻牌定阵营…`;
  }
  if (isMyTurn) {
    return room.canFlip ? '轮到你：翻开一张暗棋，或移动己方明棋。' : '轮到你：只能移动己方明棋。';
  }
  return `等待 ${turnName} 行动…`;
}

/* ---------- 棋盘 ---------- */

function boardKeyOf(room) {
  return room.board.map((c) => (!c ? '-' : c.h ? 'H' : c.c + c.a)).join(',');
}

function renderBoard(room) {
  const key = boardKeyOf(room);
  const boardEl = $('board');

  if (S.boardKey !== key || boardEl.children.length !== 16) {
    rebuildBoard(room);
    S.boardKey = key;
  }

  updateBoardHints(room);
}

function rebuildBoard(room) {
  const boardEl = $('board');
  const frag = document.createDocumentFragment();

  for (let i = 0; i < 16; i++) {
    const cell = room.board[i];
    const el = document.createElement('div');
    el.className = 'bq-cell';
    el.dataset.i = String(i);
    el.setAttribute('role', 'gridcell');

    if (!cell) {
      el.classList.add('empty');
      frag.appendChild(el);
      continue;
    }

    const card = document.createElement('div');
    card.className = 'bq-card';

    if (cell.h) {
      const back = document.createElement('div');
      back.className = 'bq-back';
      card.appendChild(back);
      el.setAttribute('aria-label', `第 ${Math.floor(i / 4) + 1} 行第 ${(i % 4) + 1} 列，暗棋`);
    } else {
      const animal = ANIMALS[cell.a];
      const face = document.createElement('div');
      face.className = 'bq-face ' + (cell.c === 'r' ? 'red' : 'blue');

      const img = document.createElement('img');
      img.src = 'assets/banqi/' + animal.key + '.jpg';
      img.alt = animal.name;
      img.draggable = false;
      face.appendChild(img);

      const corner = document.createElement('span');
      corner.className = 'bq-corner';
      corner.textContent = animal.name;
      face.appendChild(corner);

      const rank = document.createElement('span');
      rank.className = 'bq-rank';
      rank.textContent = 'Lv.' + animal.rank;
      face.appendChild(rank);

      card.appendChild(face);
      el.setAttribute('aria-label', `第 ${Math.floor(i / 4) + 1} 行第 ${(i % 4) + 1} 列，${COLOR_NAMES[cell.c]}${animal.name}`);
    }

    el.appendChild(card);
    frag.appendChild(el);
  }

  boardEl.innerHTML = '';
  boardEl.appendChild(frag);
}

function updateBoardHints(room) {
  const boardEl = $('board');
  const myTurn = room.status === 'playing'
    && (room.mySlot === 'a' || room.mySlot === 'b')
    && room.mySlot === room.turn;

  // 选择失效时清空
  if (S.selected != null) {
    const cell = room.board[S.selected];
    if (!myTurn || !room.canMove || !cell || cell.h || cell.c !== room.myColor) {
      S.selected = null;
    }
  }

  const targets = new Set();
  if (S.selected != null && room.legal && room.legal[S.selected]) {
    for (const to of room.legal[S.selected]) targets.add(to);
  }

  const last = room.lastAction;
  const lastCells = new Set();
  if (last) {
    if (last.type === 'flip') lastCells.add(last.i);
    else { lastCells.add(last.from); lastCells.add(last.to); }
  }

  for (const el of boardEl.children) {
    const i = Number(el.dataset.i);
    const cell = room.board[i];
    el.classList.remove('selectable', 'selected', 'target', 'target-enemy', 'flippable', 'bq-last');

    if (cell && !cell.h && myTurn && room.canMove && cell.c === room.myColor) {
      el.classList.add('selectable');
    }
    if (cell && cell.h && myTurn && room.canFlip) {
      el.classList.add('flippable');
    }
    if (targets.has(i)) {
      el.classList.add('target');
      if (cell && !cell.h) el.classList.add('target-enemy');
    }
    if (lastCells.has(i)) el.classList.add('bq-last');

    if (i === S.selected) el.classList.add('selected');
  }

  // 最后一步的吃子闪光：只有真正吃子 / 同归于尽才闪
  const actionKey = last ? JSON.stringify(last) : '';
  if (actionKey && actionKey !== S.lastActionKey && last.type === 'move' && (last.captured || last.mutual)) {
    const el = boardEl.children[last.to];
    if (el) {
      el.classList.remove('bq-capture');
      void el.offsetWidth;
      el.classList.add('bq-capture');
    }
  }
  S.lastActionKey = actionKey;
}

function onBoardClick(e) {
  const cellEl = e.target.closest('.bq-cell');
  if (!cellEl) return;
  const room = S.room;
  if (!room || room.status !== 'playing') return;
  if (room.mySlot !== room.turn) {
    if (room.mySlot === 'spec') toast('观战者不能操作');
    return;
  }

  const i = Number(cellEl.dataset.i);
  const cell = room.board[i];

  // 已选中己方棋子：只接受合法目标，其余点击一律不翻牌、不消耗回合
  if (S.selected != null) {
    const targets = (room.legal && room.legal[S.selected]) || [];
    if (targets.includes(i)) { doMove(S.selected, i); return; }

    if (cell && !cell.h && cell.c === room.myColor) {
      // 换成另一枚己方棋子 / 再点一次取消
      S.selected = S.selected === i ? null : i;
      updateBoardHints(room);
      return;
    }
    if (cell && cell.h) {
      toast('暗棋不能直接踩，请先翻开（已取消选中）');
      S.selected = null;
      updateBoardHints(room);
      return;
    }
    if (cell) {
      toast('等级不够，不能吃掉对方');
      return;
    }
    toast('只能移动到相邻的格子（已取消选中）');
    S.selected = null;
    updateBoardHints(room);
    return;
  }

  // 未选中任何棋子
  if (cell && cell.h) {
    if (room.canFlip) doFlip(i);
    else toast('现在不能翻牌');
    return;
  }

  if (cell && !cell.h) {
    if (!room.canMove) { toast('请先翻开一张牌确定阵营'); return; }
    if (cell.c !== room.myColor) { toast('只能移动己方棋子'); return; }
    S.selected = i;
    updateBoardHints(room);
  }
}

/* ---------- 操作 ---------- */

async function doFlip(index) {
  try {
    const d = await post(`api/banqi/rooms/${S.roomId}/flip`, { token: S.token, index });
    S.selected = null;
    applyState(d.state);
  } catch (e) {
    toast(e.message);
  }
}

async function doMove(from, to) {
  try {
    const d = await post(`api/banqi/rooms/${S.roomId}/move`, { token: S.token, from, to });
    S.selected = null;
    applyState(d.state);
  } catch (e) {
    toast(e.message);
  }
}

async function doResign() {
  if (!S.room || S.room.status !== 'playing') return;
  const ok = await confirmDialog('认输', '确定认输吗？本局将判负。', '确定认输');
  if (!ok) return;
  try {
    const d = await post(`api/banqi/rooms/${S.roomId}/resign`, { token: S.token });
    applyState(d.state);
  } catch (e) {
    toast(e.message);
  }
}

async function doRematch() {
  try {
    const d = await post(`api/banqi/rooms/${S.roomId}/rematch`, { token: S.token });
    applyState(d.state);
    toast(d.restarted ? '新的一局开始了' : '已申请，等待对手确认');
  } catch (e) {
    toast(e.message);
  }
}

async function doDelete() {
  const ok = await confirmDialog('解散棋室', '确定解散这个棋室吗？', '确定解散');
  if (!ok) return;
  try {
    await post(`api/banqi/rooms/${S.roomId}/delete`, { token: S.token });
    leaveRoom();
  } catch (e) {
    toast(e.message);
  }
}

async function doChat(text) {
  try {
    await post(`api/banqi/rooms/${S.roomId}/chat`, { token: S.token, text });
  } catch (e) {
    toast(e.message);
  }
}

/** 接替离线超过 60 秒的座位（或坐进空位） */
async function takeSeat(slot) {
  if (!S.roomId) return;
  try {
    const d = await post(`api/banqi/rooms/${S.roomId}/join`, {
      token: S.token,
      name: nick(),
      seat: slot,
    });
    if (d.token) {
      S.token = d.token;
      lsSet(tokenKey(S.roomId), d.token);
    }
    applyState(d.state);
    toast(d.slot === 'spec' ? '座位已被占用，你正在观战' : '已入座');
  } catch (e) {
    toast('入座失败：' + e.message);
  }
}

function inviteLink() {
  if (!S.roomId) return;
  const link = new URL('banqi.html#r=' + S.roomId, location.href).href;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(() => toast('邀请链接已复制'), () => toast(link));
  } else {
    toast(link);
  }
}

/* ---------- 聊天 / 横幅 ---------- */

function chatClass(c) {
  if (c.role === 'sys') return 'sys';
  if (c.role === 'spec') return 'spec';
  // 颜色取自消息产生时的阵营，重开后旧消息不会变色
  if (c.color === 'r') return 'r';
  if (c.color === 'b') return 'b';
  return '';
}

function renderChat(room) {
  const list = $('chatList');
  const chats = room.chat || [];
  const key = chats.map((c) => c.id + ':' + (c.color || '') + ':' + c.text).join('|');
  if (key === S.chatKey) return;
  S.chatKey = key;

  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const prevTop = list.scrollTop;
  const prevHeight = list.scrollHeight;

  list.innerHTML = chats.map((c) => (
    `<div class="msg ${chatClass(c)}"><span class="who">${esc(c.name)}:</span>${esc(c.text)}</div>`
  )).join('');

  // 用户在翻看历史时保持阅读位置，否则贴底
  const prevBehavior = list.style.scrollBehavior;
  list.style.scrollBehavior = 'auto';
  if (nearBottom) list.scrollTop = list.scrollHeight;
  else list.scrollTop = Math.max(0, prevTop + (list.scrollHeight - prevHeight));
  list.style.scrollBehavior = prevBehavior;
}

function endReasonText(reason) {
  const map = {
    wipeout: '吃光对方棋子',
    stalemate: '对手无棋可走',
    resign: '对方认输',
    idle: '长时间无吃子',
  };
  return map[reason] || '';
}

function renderBanner(room) {
  const banner = $('banner');
  if (room.status !== 'over') {
    banner.classList.add('hidden');
    banner.innerHTML = '';
    return;
  }
  let title;
  if (room.winner === 'draw') {
    title = '本局和棋';
  } else if (room.winner) {
    title = `${COLOR_NAMES[room.winner] || ''}获胜`;
  } else if (room.winnerSlot && room.players && room.players[room.winnerSlot]) {
    // 阵营未定就结束（如首翻前认输）：按座位宣布，不虚构颜色
    title = `${room.players[room.winnerSlot].name} 获胜`;
  } else {
    title = '本局结束';
  }
  const sub = endReasonText(room.endReason);
  banner.innerHTML = `${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}`;
  banner.classList.remove('hidden');
}

/* ============================================================
 * 启动
 * ============================================================ */

function init() {
  const n = nick();
  $('nickInput').value = n;

  $('createBtn').addEventListener('click', createRoom);
  $('refreshBtn').addEventListener('click', loadLobby);
  $('backBtn').addEventListener('click', leaveRoom);
  $('inviteBtn').addEventListener('click', inviteLink);
  $('deleteBtn').addEventListener('click', doDelete);
  $('resignBtn').addEventListener('click', doResign);
  $('rematchBtn').addEventListener('click', doRematch);
  $('board').addEventListener('click', onBoardClick);
  document.querySelectorAll('.bq-takeover').forEach((btn) => {
    btn.addEventListener('click', () => takeSeat(btn.dataset.slot));
  });

  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chatInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    doChat(text);
  });

  const hashId = (location.hash.match(/^#r=([a-f0-9]{8})$/) || [])[1];
  if (hashId) joinRoom(hashId);
  else loadLobby();

  setInterval(() => { if (S.view === 'lobby') loadLobby(); }, 5000);
}

document.addEventListener('DOMContentLoaded', init);

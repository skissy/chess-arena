'use strict';

/* ============================================================
 * 楚河汉界 · 在线象棋擂台  前端
 * ============================================================ */

const CHARS = {
  rK: '帥', rA: '仕', rB: '相', rN: '馬', rR: '車', rC: '炮', rP: '兵',
  bK: '將', bA: '士', bB: '象', bN: '馬', bR: '車', bC: '砲', bP: '卒',
};

const PIECE_TYPES = ['K', 'A', 'B', 'N', 'R', 'C', 'P'];

const SKINS = {
  wood: {
    id: 'wood',
    name: '古木',
    swatch: 'linear-gradient(140deg,#f4e3c0,#b3382c)',
    board: {
      bg: ['#f7e7c5', '#efd9ac', '#e5c994'],
      grain: 'rgba(122, 74, 28, 0.055)',
      border: 'rgba(112, 66, 22, 0.85)',
      border2: 'rgba(112, 66, 22, 0.45)',
      line: 'rgba(112, 66, 22, 0.72)',
      river: 'rgba(120, 70, 24, 0.42)',
      mark: 'rgba(112, 66, 22, 0.5)',
      accent: 'rgba(46, 134, 222, 0.85)',
      select: '#e3b06a',
      dot: 'rgba(60, 120, 90, 0.34)',
      capture: 'rgba(226, 87, 76, 0.85)',
      check: '226, 57, 46',
    },
    pieces: {
      r: {
        body: ['#fffef8', '#f9edd4', '#efdcb6', '#d9c08e'],
        ring: 'rgba(154, 42, 32, 0.55)', ring2: 'rgba(154, 42, 32, 0.30)',
        text: '#a82e22', emboss: 'rgba(255, 255, 255, 0.70)', glow: 'rgba(52, 26, 0, 0.45)', glossA: 0.7,
      },
      b: {
        body: ['#fffef8', '#f9edd4', '#efdcb6', '#d9c08e'],
        ring: 'rgba(28, 42, 58, 0.55)', ring2: 'rgba(28, 42, 58, 0.28)',
        text: '#1b2836', emboss: 'rgba(255, 255, 255, 0.70)', glow: 'rgba(52, 26, 0, 0.45)', glossA: 0.7,
      },
    },
  },
  ink: {
    id: 'ink',
    name: '墨玉',
    swatch: 'linear-gradient(140deg,#39434c,#c9a96a)',
    board: {
      bg: ['#39424b', '#2b323a', '#1d2329'],
      grain: 'rgba(255, 255, 255, 0.035)',
      border: 'rgba(214, 190, 140, 0.62)',
      border2: 'rgba(214, 190, 140, 0.26)',
      line: 'rgba(214, 190, 140, 0.42)',
      river: 'rgba(214, 190, 140, 0.38)',
      mark: 'rgba(214, 190, 140, 0.35)',
      accent: 'rgba(227, 176, 106, 0.95)',
      select: '#f0c987',
      dot: 'rgba(126, 205, 173, 0.42)',
      capture: 'rgba(240, 120, 110, 0.9)',
      check: '240, 110, 100',
    },
    pieces: {
      r: {
        body: ['#f8ddd3', '#e9ad9e', '#c96b5d', '#9d4a3f'],
        ring: 'rgba(255, 232, 218, 0.55)', ring2: 'rgba(255, 232, 218, 0.26)',
        text: '#fff6ec', emboss: 'rgba(70, 12, 6, 0.45)', glow: 'rgba(0, 0, 0, 0.55)', glossA: 0.32,
      },
      b: {
        body: ['#9fb2b8', '#77909a', '#425962', '#2a3a42'],
        ring: 'rgba(232, 214, 170, 0.5)', ring2: 'rgba(232, 214, 170, 0.22)',
        text: '#f4e8ca', emboss: 'rgba(0, 0, 0, 0.40)', glow: 'rgba(0, 0, 0, 0.55)', glossA: 0.3,
      },
    },
  },
  celadon: {
    id: 'celadon',
    name: '青瓷',
    swatch: 'linear-gradient(140deg,#e6f1e8,#3f7f6a)',
    board: {
      bg: ['#f0f7f1', '#e4f0e7', '#d5e5da'],
      grain: 'rgba(60, 96, 82, 0.05)',
      border: 'rgba(58, 96, 82, 0.7)',
      border2: 'rgba(58, 96, 82, 0.32)',
      line: 'rgba(58, 96, 82, 0.52)',
      river: 'rgba(58, 96, 82, 0.45)',
      mark: 'rgba(58, 96, 82, 0.45)',
      accent: 'rgba(190, 118, 58, 0.9)',
      select: '#3f7f6a',
      dot: 'rgba(70, 140, 110, 0.34)',
      capture: 'rgba(200, 86, 72, 0.85)',
      check: '198, 70, 56',
    },
    pieces: {
      r: {
        body: ['#ffffff', '#f5faf6', '#e6efe9', '#cfddd5'],
        ring: 'rgba(170, 60, 45, 0.42)', ring2: 'rgba(170, 60, 45, 0.2)',
        text: '#b03a2b', emboss: 'rgba(255, 255, 255, 0.85)', glow: 'rgba(40, 80, 65, 0.3)', glossA: 0.6,
      },
      b: {
        body: ['#ffffff', '#f5faf6', '#e6efe9', '#cfddd5'],
        ring: 'rgba(58, 96, 82, 0.45)', ring2: 'rgba(58, 96, 82, 0.22)',
        text: '#274b45', emboss: 'rgba(255, 255, 255, 0.85)', glow: 'rgba(40, 80, 65, 0.3)', glossA: 0.6,
      },
    },
  },
};

function skin() {
  return SKINS[S.skin] || SKINS.wood;
}

const REASON = {
  checkmate: '将死',
  stalemate: '困毙',
  resign: '认输',
  timeout: '超时',
  capture: '擒王',
  repetition: '重复局面',
  'repetition-check': '长将判负',
};

const $ = (id) => document.getElementById(id);

/* ---------------- 本地存储（可能在隐私模式/沙箱 iframe 下不可用） ---------------- */
const memStore = new Map();
function lsGet(key) {
  try {
    const v = window.localStorage.getItem(key);
    if (v != null) return v;
  } catch (e) { /* 存储不可用：退回内存副本 */ }
  return memStore.has(key) ? memStore.get(key) : null;
}
function lsSet(key, value) {
  memStore.set(key, String(value));
  try {
    window.localStorage.setItem(key, String(value));
  } catch (e) { /* 存储不可用：仅保留内存副本 */ }
}

const savedSkin = lsGet('chess.skin');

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
  histLen: 0,
  histSeq: 0,
  histSig: '',
  sel: null,
  busy: false,
  polling: false,
  choseSpec: false,
  danmakuOn: true,
  skin: SKINS[savedSkin] ? savedSkin : 'wood',
  recvAt: 0,
  failures: 0,
  joined: false,
  clockTimer: null,
  lastRoomsAt: 0,
  undoPromptAt: 0,
};

/* ---------------- 基础工具 ---------------- */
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

/**
 * 确认框单例：同一时刻只允许一个对话框存在。
 * 打开新对话框会先以「取消」结束旧对话框并摘掉其监听器，
 * 因此一次点击绝不可能同时触发两个动作。
 * closeConfirmDialog(result) 可编程关闭；result 传 null（默认）表示"作废"，调用方不应再发请求。
 */
let confirmState = null;

function closeConfirmDialog(result = null, tag) {
  if (!confirmState) return false;
  if (tag && confirmState.tag !== tag) return false;
  const state = confirmState;
  confirmState = null;
  state.teardown();
  state.resolve(result);
  return true;
}

function confirmDialog(title, message, confirmText = '确定', cancelText = '取消', tag = '') {
  closeConfirmDialog(null); // 先作废任何已打开的对话框，避免监听器叠加
  return new Promise((resolve) => {
    const modal = $('confirmModal');
    const okBtn = $('confirmOk');
    const cancelBtn = $('confirmCancel');
    const prevFocus = document.activeElement;
    $('confirmTitle').textContent = title;
    $('confirmMessage').textContent = message;
    okBtn.textContent = confirmText;
    cancelBtn.textContent = cancelText;
    modal.classList.remove('hidden');

    let done = false;
    const teardown = () => {
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      modal.classList.add('hidden');
      if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
        prevFocus.focus();
      }
    };
    const finish = (result) => {
      if (done) return;
      done = true;
      if (confirmState === state) confirmState = null;
      teardown();
      resolve(result);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    const onBackdrop = (e) => { if (e.target === modal) finish(false); };
    const onKey = (e) => { if (e.key === 'Escape') finish(false); };
    const state = { tag, teardown, resolve };
    confirmState = state;
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
    okBtn.focus(); // 焦点移入对话框
  });
}

const NICK_POOL = [
  '公园棋王', '街边老炮', '过河小卒', '卧槽马', '马后炮本炮', '当头炮选手',
  '飞象过河', '铁门栓门主', '仙人指路', '闷宫制造者', '悔棋大师', '落子无悔',
  '摸子走子', '观棋不语', '长考型选手', '随手一步', '野路子棋手', '只爱拱卒',
  '不服再来', '让先不让子', '楚河汉界', '一子定乾坤', '半夜下棋人', '佛系棋手',
  '硬核老棋迷', '菜鸟求轻虐', '专治各种不服', '输棋不输嘴', '赢棋靠运气',
  '想三步再说', '棋盘扫地僧', '隔壁棋摊王', '冷门开局爱好者', '残局收尸人',
];

function nick() {
  let n = lsGet('chess.nick');
  if (!n || /^棋友\d{3}$/.test(n)) {
    n = NICK_POOL[Math.floor(Math.random() * NICK_POOL.length)];
    lsSet('chess.nick', n);
  }
  return n;
}

function setNick(n) {
  n = (n || '').trim().slice(0, 12);
  if (n) lsSet('chess.nick', n);
}

function tokenKey(roomId) { return 'chess.token.' + roomId; }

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
    const res = await fetch('api/rooms', { cache: 'no-store' });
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

  // 自动刷新会重建 DOM：记住当前聚焦的棋室卡片，重建后把焦点还回去
  const focused = document.activeElement && document.activeElement.closest
    ? document.activeElement.closest('.room-card')
    : null;
  const focusedId = focused ? focused.dataset.id : null;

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
    const redName = r.red ? esc(r.red) : '虚位以待';
    const blackName = r.black ? esc(r.black) : '虚位以待';
    return `
      <div class="room-card" role="button" tabindex="0" data-id="${esc(r.id)}" aria-label="进入棋室 ${esc(r.name)}">
        <div class="room-card-head">
          <div class="room-card-name">${esc(r.name)}</div>
          ${chip}
        </div>
        <div class="room-card-row"><span class="dot ${r.red ? (r.redOnline ? 'red' : 'off') : 'off'}"></span>红 · ${redName}</div>
        <div class="room-card-row"><span class="dot ${r.black ? (r.blackOnline ? 'black' : 'off') : 'off'}"></span>黑 · ${blackName}</div>
        <div class="room-card-foot">
          <span>观战 ${r.spectators}</span>
          <span>${r.moveCount} 手</span>
        </div>
      </div>`;
  }).join('');

  grid.querySelectorAll('.room-card').forEach((el) => {
    const open = () => enterRoom(el.dataset.id);
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
    if (focusedId && el.dataset.id === focusedId) el.focus();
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
    const humanColor = $('colorSelect')?.value || 'r';
    const body = { name, roomName: $('roomNameInput').value.trim() };
    if (mode === 'ai') { body.mode = 'ai'; body.aiLevel = aiLevel; body.humanColor = humanColor; }
    const res = await fetch('api/rooms', {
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
  S.token = lsGet(tokenKey(roomId)) || '';
  S.room = null;
  S.seq = 0;
  S.sel = null;
  S.choseSpec = false;
  S.joined = false;
  S.lastChatId = 0;
  S.lastDanmakuId = 0;
  S.histLen = 0;
  S.histSeq = 0;
  S.histSig = '';
  S.view = 'room';

  if (location.hash !== '#r=' + roomId) location.hash = '#r=' + roomId;

  $('lobby').classList.add('hidden');
  $('roomView').classList.remove('hidden');
  $('chatList').innerHTML = '';
  $('joinOverlay').classList.add('hidden');
  $('banner').classList.add('hidden');
  applySkin();

  pollLoop(roomId);

  clearInterval(S.clockTimer);
  S.clockTimer = setInterval(tickClock, 250);

  requestAnimationFrame(() => {
    resizeCanvas();
  });
}

function leaveRoom(silent) {
  stopPolling();
  closeConfirmDialog(null);
  clearInterval(S.clockTimer);
  S.clockTimer = null;
  S.roomId = null;
  S.room = null;
  S.seq = 0;
  S.sel = null;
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
/* 每次进入棋室都会换一代：旧循环在任意 await 之后发现代号变了就自行退出，
 * 因此同一棋室短时间内重复进入也不会出现两条并行的长轮询。 */
let pollGen = 0;
let pollAbort = null;

function stopPolling() {
  pollGen += 1;
  S.polling = false;
  if (pollAbort) {
    pollAbort.abort();
    pollAbort = null;
  }
}

async function pollLoop(roomId) {
  stopPolling(); // 结束任何仍在跑的旧循环（含同一棋室的重复进入）
  const gen = pollGen;
  const controller = new AbortController();
  pollAbort = controller;
  S.polling = true;
  const stale = () => gen !== pollGen || S.roomId !== roomId;

  while (!stale()) {
    const started = Date.now();
    try {
      const url = `api/rooms/${roomId}/sync?token=${encodeURIComponent(S.token)}&since=${S.seq}`;
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (stale()) return;
      if (res.status === 404) {
        toast('棋室不存在或已过期');
        if (S.roomId === roomId) leaveRoom(false);
        return;
      }
      const data = await res.json();
      if (stale()) return;
      if (data.ok && data.state) applyState(data.state);
      S.failures = 0;
    } catch (e) {
      if (stale()) return;
      S.failures += 1;
      await sleep(Math.min(5000, 600 * S.failures));
      if (stale()) return;
    }
    // 若服务端立即返回（有更新），避免过度空转
    const cost = Date.now() - started;
    if (cost < 300) {
      await sleep(300 - cost);
      if (stale()) return;
    }
  }
}

function applyState(st) {
  if (S.room && st.seq < S.seq) return;
  const firstState = !S.room;
  const prevMy = S.role;
  S.room = st;
  S.seq = st.seq;
  S.role = st.myColor;
  S.recvAt = performance.now();

  // myRole 为 null 说明观看者既不是棋手也不在观战名单（座位被接替 / 观战资格被清理）：
  // 重置本地身份，让加入面板重新出现，否则会卡在"既不能下棋也不能聊天"的状态。
  const holdsSeat = st.myRole === 'r' || st.myRole === 'b' || st.myRole === 'spec';
  if (!holdsSeat) {
    S.joined = false;
    S.choseSpec = false;
    S.sel = null;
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

  if (prevMy !== st.myColor) {
    S.sel = null;
    // 视角可能翻转（红/黑），底图缓存需重建
    bgCache = null;
    bgCacheKey = '';
  }
}

/** 对手发起悔棋时自动弹出确认框，同一请求只弹一次 */
function maybeAskUndo(st) {
  const pending = st.undo && st.undo.pending;
  if (!pending) {
    // 请求已超时/被撤回/被落子作废：关掉可能还开着的悔棋确认框，避免残留
    S.undoPromptAt = 0;
    closeConfirmDialog(null, 'undo-ask');
    return;
  }
  if (!pending.canRespond || S.undoPromptAt === pending.at) return;
  S.undoPromptAt = pending.at;
  const name = (st.players[pending.by] && st.players[pending.by].name) || '对方';
  const at = pending.at;
  confirmDialog('悔棋请求', `${name} 想悔棋，是否同意回退到对方走棋前？`, '同意', '拒绝', 'undo-ask')
    .then((ok) => {
      if (ok === null) return; // 对话框被作废（已被新对话框顶掉或请求已失效），不做任何操作
      const cur = S.room && S.room.undo && S.room.undo.pending;
      if (!cur || cur.at !== at || !cur.canRespond) return; // 请求已失效，不再回应
      postAction('undo', { action: ok ? 'accept' : 'reject' });
    });
}

function renderSeats(st) {
  const red = st.players.r;
  const black = st.players.b;
  paintSeat('seatRed', red, 'r', st);
  paintSeat('seatBlack', black, 'b', st);
}

function paintSeat(id, p, color, st) {
  const el = $(id);
  const nameEl = el.querySelector('.seat-name');
  if (p) {
    nameEl.innerHTML = `<span class="presence ${p.online || p.isAI ? '' : 'off'}"></span>${esc(p.name)}`;
    const tag = p.isAI ? ' · AI' : (p.online ? ' · 在线' : ' · 离线');
    el.querySelector('.seat-meta').textContent = (color === 'r' ? '红方 · 先手' : '黑方 · 后手') + tag;
  } else {
    nameEl.textContent = '虚位以待';
    el.querySelector('.seat-meta').textContent = color === 'r' ? '红方 · 先手' : '黑方 · 后手';
  }
  el.classList.toggle('active', st.status === 'playing' && st.turn === color);
}

function renderMyRole(st) {
  const el = $('myRole');
  if (st.myColor === 'r') { el.textContent = '红方棋手'; el.style.color = '#ff9d92'; }
  else if (st.myColor === 'b') { el.textContent = '黑方棋手'; el.style.color = '#a9c8ff'; }
  else if (st.myRole == null) { el.textContent = '未入座'; el.style.color = ''; }
  else { el.textContent = '观战者'; el.style.color = ''; }
}

function renderHint(st) {
  const el = $('turnHint');
  if (st.status === 'waiting') {
    el.innerHTML = '等待另一位棋手入座<br>把邀请链接发给朋友，或等观战者上座';
  } else if (st.status === 'over') {
    const reason = REASON[st.endReason] || '结束';
    if (st.winner == null) {
      el.innerHTML = `本局结束 · <strong>和棋</strong>（${reason}）`;
    } else {
      const winner = st.winner === 'r' ? '红方' : '黑方';
      el.innerHTML = `本局结束 · <strong>${winner}获胜</strong>（${reason}）`;
    }
  } else if (st.myColor === st.turn) {
    el.innerHTML = '<strong>轮到你走棋</strong> · 每步限时 90 秒';
  } else if (st.myColor === 'spec') {
    el.innerHTML = (st.turn === 'r' ? '红方' : '黑方') + '正在思考… · 你正在观战';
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
  } else if (st.winner == null) {
    b.innerHTML = `和棋 · ${REASON[st.endReason] || '结束'}<small>点击「重新开始」再来一局</small>`;
  } else {
    const winner = st.winner === 'r' ? '红方' : '黑方';
    b.innerHTML = `${winner}胜 · ${REASON[st.endReason] || ''}<small>点击「重新开始」再来一局</small>`;
  }
}

function renderButtons(st) {
  const resign = $('resignBtn');
  const rematch = $('rematchBtn');
  const undo = $('undoBtn');
  const isPlayer = st.myColor === 'r' || st.myColor === 'b';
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
  if (st.status === 'over' && isPlayer && (st.players.r && st.players.b) && voted) {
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
  const sig = (st.histStart || 0) + ':' + hist.length + ':' + (tail ? tail.n + tail.text : '');
  if (sig === S.histSig) return;
  S.histSig = sig;

  const el = $('moveLog');
  if (!hist.length) {
    el.innerHTML = '<div class="move-empty">开局后此处生成中式记谱</div>';
    renderLastMove(null);
    return;
  }

  // 按绝对手数配对：红方走奇数手、黑方走偶数手，窗口从奇数手开始时也不会错列
  const rows = [];
  const byRound = new Map();
  for (const mv of hist) {
    const round = Math.floor((mv.n - 1) / 2);
    let row = byRound.get(round);
    if (!row) {
      row = { n: mv.n, r: '', b: '' };
      byRound.set(round, row);
      rows.push(row);
    }
    if (mv.n < row.n) row.n = mv.n;
    if (mv.color === 'b') row.b = mv.text;
    else row.r = mv.text;
  }

  let html = '';
  rows.forEach((row, i) => {
    const isLast = i === rows.length - 1;
    html += `<div class="mv-row${isLast ? ' last' : ''}">`
      + `<span class="mv-n">${row.n}</span>`
      + `<span class="mv-r">${esc(row.r)}</span>`
      + `<span class="mv-b">${esc(row.b)}</span>`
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
  el.textContent = (mv.color === 'r' ? '紅 ' : '黑 ') + mv.text;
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
function showJoinOverlay(st) {
  const overlay = $('joinOverlay');
  overlay.classList.remove('hidden');
  const rTaken = !!st.players.r;
  const bTaken = !!st.players.b;
  overlay.querySelectorAll('.join-actions .btn').forEach((btn) => {
    const seat = btn.dataset.seat;
    if (seat === 'r') {
      btn.disabled = rTaken;
      btn.innerHTML = rTaken ? '执红 · 已占' : '执红 <small>先手</small>';
    } else if (seat === 'b') {
      btn.disabled = bTaken;
      btn.innerHTML = bTaken ? '执黑 · 已占' : '执黑 <small>后手</small>';
    }
  });
  $('joinDesc').textContent = rTaken && bTaken ? '两个座位都已坐满，你可以观战' : '先到先得，空位可入座';
}

async function joinRoom(seat) {
  const roomId = S.roomId;
  if (!roomId) return;
  const name = nick();
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`api/rooms/${roomId}/join`, {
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
        if (attempt < 3) { await sleep(200 + attempt * 200); continue; }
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
      if (S.roomId !== roomId) return; // 期间已离开或切换棋室：丢弃过期响应
      S.token = data.token;
      lsSet(tokenKey(roomId), data.token);
      if (seat === 'spec') S.choseSpec = true;
      S.joined = true;
      $('joinOverlay').classList.add('hidden');
      if (data.state) applyState(data.state);
      return;
    } catch (e) {
      if (attempt === 0) { await sleep(300); continue; }
      toast('网络异常，请检查网络后重试');
      return;
    }
  }
}

/* ============================================================
 * 走棋 / 聊天
 * ============================================================ */
async function postAction(action, body) {
  const roomId = S.roomId;
  if (!roomId) return null;
  // move / undo / resign / rematch / chat 都不是幂等操作：响应解析失败时绝不能重发，
  // 否则服务端已接受的操作会被重复提交（落子被判"不是你的回合"、悔棋被扣两次）。
  try {
    const res = await fetch(`api/rooms/${roomId}/${action}`, {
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
    if (S.roomId !== roomId) return null; // 期间已离开或切换棋室：丢弃过期响应
    if (data.state) applyState(data.state);
    return data;
  } catch (e) {
    toast('网络异常，请检查网络后重试');
    return null;
  }
}

async function sendMove(from, to) {
  if (S.busy) return;
  const st = S.room;
  if (!st) return;
  // 乐观更新：本地立即落子，服务端 state 回来校正
  const piece = st.board[from[0]][from[1]];
  if (!piece) return;
  S.busy = true;
  S.sel = null;
  const prevTo = st.board[to[0]][to[1]];
  const prevTimeLeft = st.timeLeft;
  const prevRecvAt = S.recvAt;
  st.board[to[0]][to[1]] = piece;
  st.board[from[0]][from[1]] = null;
  st.lastMove = { from, to, text: '' };
  st.moveCount += 1;
  st.turn = st.turn === 'r' ? 'b' : 'r';
  // 轮到对方：对方的时钟应从满值重新倒数，否则慢网络下会看到自己的钟还在走
  st.timeLeft = st.limit;
  S.recvAt = performance.now();
  scheduleDraw();

  const ok = await postAction('move', { from, to });
  // 若服务端拒绝，回滚本地
  if (!ok) {
    st.board[from[0]][from[1]] = piece;
    st.board[to[0]][to[1]] = prevTo;
    st.lastMove = null;
    st.moveCount -= 1;
    st.turn = st.turn === 'r' ? 'b' : 'r';
    st.timeLeft = prevTimeLeft;
    S.recvAt = prevRecvAt;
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
  const duration = Math.max(5200, (dist / 0.13)); // ~130px/s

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
  const redEl = $('clockRed');
  const blackEl = $('clockBlack');

  if (st.status === 'playing' && st.turn === 'b') {
    blackEl.textContent = fmtClock(left);
    redEl.textContent = fmtClock(st.limit);
  } else if (st.status === 'playing') {
    redEl.textContent = fmtClock(left);
    blackEl.textContent = fmtClock(st.limit);
  } else {
    redEl.textContent = fmtClock(st.limit);
    blackEl.textContent = fmtClock(st.limit);
  }
  blackEl.classList.toggle('hot', st.status === 'playing' && st.turn === 'b' && left < 15000);
  redEl.classList.toggle('hot', st.status === 'playing' && st.turn === 'r' && left < 15000);
}

/* ============================================================
 * 棋盘绘制
 * ============================================================ */
const canvas = $('boardCanvas');
const ctx = canvas.getContext('2d');
const geo = { w: 0, h: 0, cell: 0, ox: 0, oy: 0 };

/* ---------- 离屏缓存 ---------- */
let bgCache = null;        // 棋盘底图（底色/木纹/格线/河界/兵炮位）
let bgCacheKey = '';       // 缓存命中 key: skin+flip+w+h+cell
let pieceCache = null;     // 棋子 sprite 映射：{ rK: canvas, bK: canvas, ... }
let pieceCacheKey = '';    // 缓存命中 key: skin+cell
let needDraw = false;      // 脏标记
let drawRAF = 0;           // 唯一的 rAF 句柄：重绘与将军脉冲共用一个循环

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  geo.w = rect.width;
  geo.h = rect.height;
  const cell = Math.min(rect.width / (8 + 1.3), rect.height / (9 + 1.3));
  geo.cell = cell;
  geo.ox = (rect.width - cell * 8) / 2;
  geo.oy = (rect.height - cell * 9) / 2;

  bgCache = null;
  pieceCache = null;
  bgCacheKey = '';
  pieceCacheKey = '';
  scheduleDraw();
}

function roundRectOn(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function roundRect(x, y, w, h, r) { roundRectOn(ctx, x, y, w, h, r); }

/** 黑方视角：棋盘整体旋转 180°，自己的棋子在下 */
function boardFlipped() {
  return !!(S.room && S.room.myColor === 'b');
}

function px(c) { return geo.ox + (boardFlipped() ? 8 - c : c) * geo.cell; }
function py(r) { return geo.oy + (boardFlipped() ? 9 - r : r) * geo.cell; }

function scheduleDraw() {
  needDraw = true;
  if (drawRAF) return;
  drawRAF = requestAnimationFrame(drawTick);
}

/** 单一 rAF 循环：需要重绘或正在播放将军脉冲时继续，否则自行停止 */
function drawTick() {
  drawRAF = 0;
  const st = S.room;
  // 棋盘尚未布局时不做无意义的空转
  const pulsing = !!(st && st.check && st.status === 'playing') && !!geo.cell;
  if (needDraw || pulsing) {
    needDraw = false;
    drawBoard();
  }
  if (pulsing) drawRAF = requestAnimationFrame(drawTick);
}

function drawBoard() {
  const { w, h, cell } = geo;
  if (!w || !h || !cell) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // 1. 棋盘底图（离屏缓存）
  const key = S.skin + '|' + (boardFlipped() ? 'f' : 'n') + '|' + w + '|' + h + '|' + cell.toFixed(1);
  if (!bgCache || bgCacheKey !== key) buildBgCache(key);
  CanvasUtils.drawBackground(ctx, bgCache, w, h);

  const st = S.room;
  if (!st) return;

  // 2. 上一步标记
  const pal = skin().board;
  if (st.lastMove) {
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = Math.max(1.5, cell * 0.03);
    for (const [r, c] of [st.lastMove.from, st.lastMove.to]) {
      const x = px(c);
      const y = py(r);
      const s = cell * 0.42;
      const k = cell * 0.16;
      ctx.beginPath();
      ctx.moveTo(x - s, y - s + k); ctx.lineTo(x - s, y - s); ctx.lineTo(x - s + k, y - s);
      ctx.moveTo(x + s - k, y - s); ctx.lineTo(x + s, y - s); ctx.lineTo(x + s, y - s + k);
      ctx.moveTo(x + s, y + s - k); ctx.lineTo(x + s, y + s); ctx.lineTo(x + s - k, y + s);
      ctx.moveTo(x - s + k, y + s); ctx.lineTo(x - s, y + s); ctx.lineTo(x - s, y + s - k);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. 棋子（离屏 sprite）
  const pKey = S.skin + '|' + cell.toFixed(1);
  if (!pieceCache || pieceCacheKey !== pKey) buildPieceCache(pKey);
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = st.board[r][c];
      if (p) {
        const sp = pieceCache[p];
        if (sp) CanvasUtils.drawCenteredSprite(ctx, sp, px(c), py(r), dpr);
      }
    }
  }

  // 4. 可走位置提示 + 选中环
  if (S.sel) {
    const key2 = S.sel[0] + ',' + S.sel[1];
    const targets = (st.legal && st.legal[key2]) || [];
    for (const [r, c] of targets) {
      const x = px(c);
      const y = py(r);
      const occupied = !!st.board[r][c];
      ctx.beginPath();
      if (occupied) {
        ctx.strokeStyle = pal.capture;
        ctx.lineWidth = Math.max(2, cell * 0.045);
        ctx.arc(x, y, cell * 0.46, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = pal.dot;
        ctx.arc(x, y, cell * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const x = px(S.sel[1]);
    const y = py(S.sel[0]);
    ctx.strokeStyle = pal.select;
    ctx.lineWidth = Math.max(2, cell * 0.05);
    ctx.beginPath();
    ctx.arc(x, y, cell * 0.47, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 5. 将军提示
  if (st.check && st.status === 'playing') {
    const kingChar = st.turn === 'r' ? 'rK' : 'bK';
    outer:
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 9; c++) {
        if (st.board[r][c] === kingChar) {
          const x = px(c);
          const y = py(r);
          const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 220);
          ctx.save();
          ctx.strokeStyle = `rgba(${pal.check}, ${0.45 + 0.4 * pulse})`;
          ctx.lineWidth = Math.max(2, cell * 0.06);
          ctx.beginPath();
          ctx.arc(x, y, cell * (0.5 + 0.05 * pulse), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          break outer;
        }
      }
    }
  }
}

/* ---------- 棋盘底图缓存（静态元素） ---------- */
function buildBgCache(key) {
  const { w, h, cell } = geo;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const off = document.createElement('canvas');
  off.width = Math.round(w * dpr);
  off.height = Math.round(h * dpr);
  const g = off.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pal = skin().board;

  // 底色渐变
  const bg = g.createLinearGradient(0, 0, w * 0.6, h);
  bg.addColorStop(0, pal.bg[0]);
  bg.addColorStop(0.5, pal.bg[1]);
  bg.addColorStop(1, pal.bg[2]);
  g.save();
  g.beginPath();
  roundRectOn(g, 0, 0, w, h, 16);
  g.fillStyle = bg;
  g.fill();
  g.restore();

  // 木纹
  g.save();
  g.strokeStyle = pal.grain;
  g.lineWidth = 1;
  for (let i = 0; i < 22; i++) {
    const y = (i / 22) * h + ((i * 37) % 13);
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(w * 0.32, y + 7, w * 0.62, y - 8, w, y + 3);
    g.stroke();
  }
  g.restore();

  // 外框
  const m = cell * 0.6;
  g.strokeStyle = pal.border;
  g.lineWidth = Math.max(2, cell * 0.045);
  g.strokeRect(geo.ox - m, geo.oy - m, cell * 8 + m * 2, cell * 9 + m * 2);
  g.strokeStyle = pal.border2;
  g.lineWidth = Math.max(1, cell * 0.02);
  g.strokeRect(geo.ox - m * 0.62, geo.oy - m * 0.62, cell * 8 + m * 1.24, cell * 9 + m * 1.24);

  // 格线
  g.strokeStyle = pal.line;
  g.lineWidth = Math.max(1, cell * 0.018);
  g.beginPath();
  for (let r = 0; r < 10; r++) {
    g.moveTo(px(0), py(r));
    g.lineTo(px(8), py(r));
  }
  for (let c = 0; c < 9; c++) {
    if (c === 0 || c === 8) {
      g.moveTo(px(c), py(0));
      g.lineTo(px(c), py(9));
    } else {
      g.moveTo(px(c), py(0));
      g.lineTo(px(c), py(4));
      g.moveTo(px(c), py(5));
      g.lineTo(px(c), py(9));
    }
  }
  g.stroke();

  // 九宫格斜线
  g.beginPath();
  g.moveTo(px(3), py(0)); g.lineTo(px(5), py(2));
  g.moveTo(px(5), py(0)); g.lineTo(px(3), py(2));
  g.moveTo(px(3), py(7)); g.lineTo(px(5), py(9));
  g.moveTo(px(5), py(7)); g.lineTo(px(3), py(9));
  g.stroke();

  // 楚河漢界（黑方视角下整体旋转 180°，保证从自己这一侧看是正的）
  g.save();
  g.fillStyle = pal.river;
  g.font = `600 ${Math.round(cell * 0.52)}px "Kaiti SC", "STKaiti", "KaiTi", "Songti SC", "Noto Serif CJK TC", serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const flip = boardFlipped();
  const riverText = (text, x) => {
    g.save();
    g.translate(x, py(4.5));
    if (flip) g.rotate(Math.PI);
    g.fillText(text, 0, 0);
    g.restore();
  };
  riverText('楚  河', flip ? px(6) : px(2));
  riverText('漢  界', flip ? px(2) : px(6));
  g.restore();

  // 兵炮位标记
  const marks = [[1, 2], [7, 2], [1, 7], [7, 7]];
  g.save();
  g.strokeStyle = pal.mark;
  g.lineWidth = Math.max(1, cell * 0.016);
  for (const [c, r] of marks) {
    const x = px(c);
    const y = py(r);
    const s = cell * 0.09;
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      g.beginPath();
      g.moveTo(x + dx * s * 2.6, y + dy * s * 1.4);
      g.lineTo(x + dx * s * 1.4, y + dy * s * 1.4);
      g.lineTo(x + dx * s * 1.4, y + dy * s * 2.6);
      g.stroke();
    }
  }
  g.restore();

  bgCache = off;
  bgCacheKey = key;
}

/* ---------- 棋子 sprite 缓存 ---------- */
function buildPieceCache(key) {
  const cell = geo.cell;
  const rad = cell * 0.44;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pieces = {};

  for (const color of ['r', 'b']) {
    const sk = skin().pieces[color];
    for (const t of PIECE_TYPES) {
      const pieceKey = color + t;
      const size = Math.ceil(rad * 2.12 + 4);
      const off = document.createElement('canvas');
      off.width = size * dpr;
      off.height = size * dpr;
      const g = off.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cx = size / 2;
      const cy = size / 2;

      // 阴影 + 本体
      g.save();
      g.shadowColor = sk.glow;
      g.shadowBlur = rad * 0.5;
      g.shadowOffsetY = rad * 0.16;
      const body = g.createRadialGradient(
        cx - rad * 0.34, cy - rad * 0.42, rad * 0.08,
        cx + rad * 0.12, cy + rad * 0.18, rad * 1.1
      );
      body.addColorStop(0, sk.body[0]);
      body.addColorStop(0.45, sk.body[1]);
      body.addColorStop(0.78, sk.body[2]);
      body.addColorStop(1, sk.body[3]);
      g.fillStyle = body;
      g.beginPath();
      g.arc(cx, cy, rad, 0, Math.PI * 2);
      g.fill();
      g.restore();

      // 高光
      g.save();
      const gloss = g.createRadialGradient(
        cx - rad * 0.3, cy - rad * 0.46, rad * 0.02,
        cx - rad * 0.3, cy - rad * 0.46, rad * 0.92
      );
      const ga = sk.glossA == null ? 0.62 : sk.glossA;
      gloss.addColorStop(0, `rgba(255, 255, 255, ${ga})`);
      gloss.addColorStop(0.55, `rgba(255, 255, 255, ${ga * 0.16})`);
      gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
      g.fillStyle = gloss;
      g.beginPath();
      g.arc(cx, cy, rad * 0.98, 0, Math.PI * 2);
      g.fill();
      g.restore();

      // 双圈刻线
      g.strokeStyle = sk.ring;
      g.lineWidth = Math.max(1, rad * 0.07);
      g.beginPath();
      g.arc(cx, cy, rad * 0.9, 0, Math.PI * 2);
      g.stroke();

      g.strokeStyle = sk.ring2;
      g.lineWidth = Math.max(0.8, rad * 0.032);
      g.beginPath();
      g.arc(cx, cy, rad * 0.78, 0, Math.PI * 2);
      g.stroke();

      // 文字
      const ch = color + t in CHARS ? CHARS[color + t] : CHARS[pieceKey] || '?';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `700 ${Math.round(rad)}px "Kaiti SC", "STKaiti", "KaiTi", "BiauKai", "Songti SC", "Noto Serif CJK TC", serif`;

      g.fillStyle = sk.emboss;
      g.fillText(ch, cx + rad * 0.04, cy + rad * 0.085);

      g.fillStyle = sk.text;
      g.fillText(ch, cx, cy + rad * 0.045);

      pieces[pieceKey] = off;
    }
  }

  pieceCache = pieces;
  pieceCacheKey = key;
}

function hitTest(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  // 先求视觉格坐标，再按视角换算回棋盘坐标（NaN/Infinity 会被下面的范围判断挡掉）
  const vc = Math.round((x - geo.ox) / geo.cell);
  const vr = Math.round((y - geo.oy) / geo.cell);
  if (!(vr >= 0 && vr <= 9 && vc >= 0 && vc <= 8)) return null;
  const flip = boardFlipped();
  const c = (flip ? 8 - vc : vc) || 0; // || 0 归一化 Math.round 可能产生的 -0
  const r = (flip ? 9 - vr : vr) || 0;
  const dx = x - px(c);
  const dy = y - py(r);
  if (Math.hypot(dx, dy) > geo.cell * 0.55) return null;
  return [r, c];
}

canvas.addEventListener('click', (e) => {
  const st = S.room;
  if (!st || S.busy) return;
  const hit = hitTest(e.clientX, e.clientY);
  if (!hit) { S.sel = null; scheduleDraw(); return; }
  const [r, c] = hit;
  const my = st.myColor;

  if (my !== 'r' && my !== 'b') {
    toast('观战模式不能走棋');
    return;
  }
  if (st.status !== 'playing') return;
  if (st.turn !== my) {
    toast('还没轮到你走棋');
    return;
  }

  const target = st.board[r][c];
  if (S.sel) {
    const key = S.sel[0] + ',' + S.sel[1];
    const targets = (st.legal && st.legal[key]) || [];
    if (targets.some(([tr, tc]) => tr === r && tc === c)) {
      sendMove(S.sel, [r, c]);
      return;
    }
  }
  if (target && target[0] === my) {
    S.sel = [r, c];
    scheduleDraw();
    return;
  }
  S.sel = null;
  scheduleDraw();
});

/* ============================================================
 * 事件绑定与启动
 * ============================================================ */
function setSkin(id) {
  if (!SKINS[id]) return;
  S.skin = id;
  lsSet('chess.skin', id);
  bgCache = null;
  pieceCache = null;
  bgCacheKey = '';
  pieceCacheKey = '';
  applySkin();
}

function applySkin() {
  const frame = document.querySelector('.board-frame');
  if (frame) frame.dataset.skin = S.skin;
  const picker = $('skinPicker');
  if (picker) {
    picker.querySelectorAll('.skin-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.skin === S.skin);
    });
  }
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
    if (ok !== true) return;
    await postAction('resign');
  });
  $('rematchBtn').addEventListener('click', () => postAction('rematch'));
  $('undoBtn').addEventListener('click', async () => {
    const u = S.room && S.room.undo;
    if (!u || !u.canRequest) return;
    const ok = await confirmDialog('悔棋', '悔棋会撤销你最近一手；若对方已经应手，也会一并撤销。每人每局限 3 次。', '确认悔棋');
    if (ok !== true) return;
    await postAction('undo', { action: 'request' });
  });

  $('inviteBtn').addEventListener('click', async () => {
    const url = location.href.split('#')[0] + '#r=' + (S.roomId || '');
    try {
      await navigator.clipboard.writeText(url);
      toast('邀请链接已复制');
    } catch (e) {
      prompt('复制下面的邀请链接：', url);
    }
  });

  $('deleteBtn').addEventListener('click', async () => {
    const ok = await confirmDialog('解散棋室', '确认解散棋室？所有玩家和观战者都会被清退。此操作不可撤销。', '确定解散');
    if (ok !== true) return;
    const roomId = S.roomId;
    if (!roomId) return;
    try {
      const r = await fetch(`api/rooms/${roomId}/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: S.token }),
      });
      const j = await r.json();
      if (S.roomId !== roomId) return; // 期间已离开或切换棋室：丢弃过期响应
      if (j.ok) {
        leaveRoom(false);
        toast('棋室已解散');
      } else {
        toast(j.error || '删除失败');
      }
    } catch (e) { toast('网络异常'); }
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
    new ResizeObserver(() => resizeCanvas()).observe(document.querySelector('.board-frame'));
  }

  setInterval(() => {
    if (S.view === 'lobby') loadRooms();
  }, 3500);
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

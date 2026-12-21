'use strict';

/**
 * 盲盒暗兽棋（翻翻棋）—— 双人实时对战 / 观战 / 弹幕
 * 独立模块，仅共享 room-common.js 的工具函数。
 *
 * 规则要点：
 *  - 16 张暗棋（红蓝各 8 张，象狮虎豹狼狗猫鼠各一）随机铺满 4×4
 *  - 先手第一步必须翻牌，翻到什么颜色就执什么颜色
 *  - 每回合只能「翻一张暗棋」或「移动一枚己方明棋一格」
 *  - 大吃小；鼠吃象；象不能吃鼠；同级同归于尽
 *  - 吃光对方棋子，或对方无子可动且无暗棋可翻，即获胜
 */

const {
  rid,
  token,
  json,
  readBody,
  clientIp,
  createRateLimiter,
  createLongPollManager,
} = require('./room-common');

const SLOTS = ['a', 'b'];
const COLORS = ['r', 'b'];
const COLOR_NAMES = { r: '红方', b: '蓝方' };
const OTHER_SLOT = { a: 'b', b: 'a' };
const OTHER_COLOR = { r: 'b', b: 'r' };

// 等级从低到高：0=鼠 ... 7=象
const ANIMALS = [
  { key: 'mouse', name: '鼠' },
  { key: 'cat', name: '猫' },
  { key: 'dog', name: '狗' },
  { key: 'wolf', name: '狼' },
  { key: 'leopard', name: '豹' },
  { key: 'tiger', name: '虎' },
  { key: 'lion', name: '狮' },
  { key: 'elephant', name: '象' },
];
const ELEPHANT = 7;
const MOUSE = 0;
const BOARD_SIZE = 16;
const IDLE_LIMIT = 50;                        // 连续 50 手无吃子判和
const TURN_LIMIT_MS = 60 * 1000;              // 每回合 60 秒
const OFFLINE_SEAT_MS = 60 * 1000;            // 离线超过 60 秒的座位可被接替
const LONGPOLL_MS = 8000;
const PRESENCE_MS = 25 * 1000;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_ROOMS = 300;
const MAX_CHAT = 60;
const MAX_SPECTATORS = 50;

/* ------------------------------------------------------------------ */
/* 房间状态                                                            */
/* ------------------------------------------------------------------ */

/** @type {Map<string, any>} */
const rooms = new Map();
const longPoll = createLongPollManager({ maxTotal: 2000, maxPerRoom: 100, maxPerIp: 25 });
const { bump, waitForChange } = longPoll;
const roomCreateRate = createRateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });
const joinRate = createRateLimiter({ limit: 120, windowMs: 10 * 60 * 1000 });
const chatIpRate = createRateLimiter({ limit: 30, windowMs: 10 * 1000 });

function cleanName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const s = raw.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
  return s || fallback;
}

const activeNames = new Map();
function uniqueName(base) {
  if (!activeNames.has(base)) { activeNames.set(base, 1); return base; }
  for (let n = 2; n < 100; n++) {
    const c = `${base}(${n})`;
    if (!activeNames.has(c)) { activeNames.set(c, 1); return c; }
  }
  return `${base}(${Date.now().toString().slice(-4)})`;
}
function releaseName(used) {
  if (!used) return;
  const n = (activeNames.get(used) || 0) - 1;
  if (n <= 0) activeNames.delete(used);
  else activeNames.set(used, n);
}
function releaseRoomNames(room) {
  for (const s of SLOTS) {
    if (room.players[s]) releaseName(room.players[s].name);
  }
  for (const s of room.spectators.values()) releaseName(s.name);
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** 生成 16 张暗棋：红蓝各 8 张，动物等级各一 */
function newBoard() {
  const deck = [];
  for (const c of COLORS) {
    for (let a = 0; a < ANIMALS.length; a++) deck.push({ a, c, up: false });
  }
  return shuffle(deck);
}

function createRoom(name, hostName, opts = {}) {
  const id = rid();
  const host = uniqueName(hostName);
  const mode = opts.mode === 'ai' ? 'ai' : 'multi';
  const room = {
    id,
    name: cleanName(name, '无名棋室'),
    createdAt: Date.now(),
    lastActive: Date.now(),
    status: 'waiting', // waiting | playing | over
    mode,              // 'multi' | 'ai'

    players: {
      a: { token: token(), name: host, lastSeen: Date.now(), color: null, rematch: false, isAI: false },
      b: mode === 'ai'
        ? { token: null, name: '电脑', lastSeen: Date.now(), color: null, rematch: false, isAI: true }
        : null,
    },
    spectators: new Map(),
    chat: [],
    chatSeq: 0,
    chatRate: new Map(),
    seq: 1,
    hostToken: null,
    turnStartedAt: Date.now(),

    turn: 'a',
    colorAssigned: false,
    board: newBoard(),
    winner: null,
    winnerSlot: null,
    endReason: '',
    idlePlies: 0,
    moveCount: 0,
    lastAction: null,
    aiTimer: null,
  };
  room.hostToken = room.players.a.token;
  rooms.set(id, room);
  if (mode === 'ai') {
    resetGame(room);
    pushChat(room, 'sys', '系统', `🎮 ${room.players.a.name} 对阵 ${room.players.b.name}，对局开始！房主先翻牌定阵营。`);
  }
  return room;
}

function seatedSlots(room) {
  return SLOTS.filter((s) => !!room.players[s]);
}

function numPlayers(room) {
  return seatedSlots(room).length;
}

function touch(room, viewerToken) {
  const now = Date.now();
  for (const s of SLOTS) {
    if (room.players[s] && room.players[s].token === viewerToken) {
      room.players[s].lastSeen = now;
    }
  }
  const spec = room.spectators.get(viewerToken);
  if (spec) spec.lastSeen = now;
}

function isOnline(member) {
  if (!member) return false;
  if (member.isAI) return true;
  return Date.now() - member.lastSeen < PRESENCE_MS;
}

/** 座位是否可入座：空位，或持有者离线超过 OFFLINE_SEAT_MS；电脑座位永不可入座 */
function seatFree(room, slot) {
  const p = room.players[slot];
  if (!p) return true;
  if (p.isAI) return false;
  return Date.now() - p.lastSeen > OFFLINE_SEAT_MS;
}

/** 仅统计在线观战者（与棋室视图保持一致） */
function onlineSpectators(room) {
  const out = [];
  for (const s of room.spectators.values()) if (isOnline(s)) out.push(s);
  return out;
}

function roleOf(room, viewerToken) {
  for (const s of SLOTS) {
    const p = room.players[s];
    if (p && !p.isAI && p.token === viewerToken) return s;
  }
  if (room.spectators.has(viewerToken)) return 'spec';
  return null;
}

function isAISlot(room, slot) {
  return !!(room.players[slot] && room.players[slot].isAI);
}

function colorOfSlot(room, slot) {
  return room.players[slot] ? room.players[slot].color : null;
}

function slotOfColor(room, color) {
  for (const s of SLOTS) {
    if (room.players[s] && room.players[s].color === color) return s;
  }
  return null;
}

function timeLeft(room) {
  if (room.status !== 'playing') return TURN_LIMIT_MS;
  return Math.max(0, TURN_LIMIT_MS - (Date.now() - room.turnStartedAt));
}

function pushChat(room, role, name, text) {
  room.chatSeq = (room.chatSeq || 0) + 1;
  room.chat.push({
    id: room.chatSeq,
    role,
    slot: SLOTS.includes(role) ? role : null,
    color: SLOTS.includes(role) ? colorOfSlot(room, role) : null,
    name,
    text,
    at: Date.now(),
  });
  if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT);
}

function resetGame(room) {
  cancelAITimer(room);
  room.board = newBoard();
  room.status = 'playing';
  room.turn = 'a';
  room.colorAssigned = false;
  room.winner = null;
  room.winnerSlot = null;
  room.endReason = '';
  room.idlePlies = 0;
  room.moveCount = 0;
  room.lastAction = null;
  room.turnStartedAt = Date.now();
  for (const s of SLOTS) {
    if (room.players[s]) {
      room.players[s].color = null;
      room.players[s].rematch = false;
    }
  }
}

/* ------------------------------------------------------------------ */
/* 棋规引擎                                                            */
/* ------------------------------------------------------------------ */

/** 0..15 的上下左右相邻格 */
function neighbors(index) {
  const x = index % 4;
  const y = Math.floor(index / 4);
  const out = [];
  if (x > 0) out.push(index - 1);
  if (x < 3) out.push(index + 1);
  if (y > 0) out.push(index - 4);
  if (y < 3) out.push(index + 4);
  return out;
}

/**
 * 吃子判定。
 * @returns {'mutual'|true|false} mutual=同归于尽，true=可吃，false=不可吃
 */
function canCapture(attacker, defender) {
  if (attacker === defender) return 'mutual';
  if (attacker === ELEPHANT) return defender === MOUSE ? false : true;
  if (attacker === MOUSE) return defender === ELEPHANT;
  return attacker > defender;
}

function hiddenIndexes(room) {
  const out = [];
  for (let i = 0; i < BOARD_SIZE; i++) {
    const cell = room.board[i];
    if (cell && !cell.up) out.push(i);
  }
  return out;
}

function countColor(room, color) {
  let n = 0;
  for (const cell of room.board) {
    if (cell && cell.c === color) n++;
  }
  return n;
}

/** 某一方所有合法走法：{ from, to } */
function legalMoves(room, color) {
  const out = [];
  for (let i = 0; i < BOARD_SIZE; i++) {
    const cell = room.board[i];
    if (!cell || !cell.up || cell.c !== color) continue;
    for (const to of neighbors(i)) {
      const target = room.board[to];
      if (!target) {
        out.push({ from: i, to });
      } else if (target.up && target.c !== color && canCapture(cell.a, target.a) !== false) {
        out.push({ from: i, to });
      }
    }
  }
  return out;
}

function hasLegalMove(room, color) {
  return legalMoves(room, color).length > 0;
}

/** 当前轮到的一方是否可以行动（翻牌或走子） */
function hasAction(room, slot) {
  if (hiddenIndexes(room).length > 0) return true;
  const color = colorOfSlot(room, slot);
  return !!color && hasLegalMove(room, color);
}

function finish(room, winner, reason, text, winnerSlot) {
  cancelAITimer(room);
  room.status = 'over';
  room.winner = winner;
  room.winnerSlot = winnerSlot || null;
  room.endReason = reason;
  room.turnStartedAt = Date.now();
  pushChat(room, 'sys', '系统', text);
}

/**
 * 行动后的胜负检查。
 * @param {string} moverSlot 刚行动的一方
 * @param {boolean} movedByCapture 是否发生了吃子
 */
function settle(room, moverSlot) {
  const rc = countColor(room, 'r');
  const bc = countColor(room, 'b');

  if (rc === 0 && bc === 0) {
    finish(room, 'draw', 'wipeout', '双方棋子同归于尽，本局判和');
    return true;
  }
  if (rc === 0 || bc === 0) {
    const winner = rc === 0 ? 'b' : 'r';
    finish(room, winner, 'wipeout', `${COLOR_NAMES[winner]} 吃光对方棋子，获胜！`, slotOfColor(room, winner));
    return true;
  }

  if (room.idlePlies >= IDLE_LIMIT) {
    finish(room, 'draw', 'idle', `连续 ${IDLE_LIMIT} 手无吃子，本局判和`);
    return true;
  }

  const nextSlot = OTHER_SLOT[moverSlot];
  if (hiddenIndexes(room).length === 0 && !hasAction(room, nextSlot)) {
    const nextColor = colorOfSlot(room, nextSlot);
    const winner = nextColor ? OTHER_COLOR[nextColor] : null;
    if (winner) {
      finish(room, winner, 'stalemate', `${COLOR_NAMES[nextColor]} 无棋可走，${COLOR_NAMES[winner]} 获胜！`, slotOfColor(room, winner));
      return true;
    }
  }
  return false;
}

function advance(room, moverSlot) {
  const over = settle(room, moverSlot);
  if (over) {
    bump(room);
    return;
  }
  room.turn = OTHER_SLOT[moverSlot];
  room.turnStartedAt = Date.now();
  bump(room);
  scheduleAI(room);
}

/* ------------------------------------------------------------------ */
/* 人机对战 AI                                                         */
/* ------------------------------------------------------------------ */

const AI_THINK_MIN_MS = 600;
const AI_THINK_JITTER_MS = 500;

function cancelAITimer(room) {
  if (room.aiTimer) {
    clearTimeout(room.aiTimer);
    room.aiTimer = null;
  }
}

function isAITurn(room) {
  return room.mode === 'ai' && room.status === 'playing' && isAISlot(room, room.turn);
}

function scheduleAI(room) {
  if (!isAITurn(room)) return;
  cancelAITimer(room);
  const delay = AI_THINK_MIN_MS + Math.floor(Math.random() * AI_THINK_JITTER_MS);
  room.aiTimer = setTimeout(() => {
    room.aiTimer = null;
    if (!isAITurn(room)) return;
    runAITurn(room);
  }, delay);
  if (typeof room.aiTimer.unref === 'function') room.aiTimer.unref();
}

function pieceValue(animal) {
  return animal + 1; // 鼠 1 ... 象 8
}

/** 评估一步走子：吃子收益 + 落点安全性 + 逃离威胁的收益 */
function evaluateAIMove(room, color, from, to) {
  const board = room.board;
  const piece = board[from];
  const target = board[to];
  let score = 0;

  if (target && target.up && target.c !== color) {
    const res = canCapture(piece.a, target.a);
    if (res === true) {
      score += pieceValue(target.a) * 2;
      if (countColor(room, target.c) === 1) score += 100;
    } else if (res === 'mutual') {
      score += pieceValue(piece.a) * 0.2;
    }
  }

  let threats = 0;
  for (const n of neighbors(to)) {
    const c = board[n];
    if (!c || !c.up || c.c === color) continue;
    if (canCapture(c.a, piece.a) === true) threats++;
  }
  score -= threats * pieceValue(piece.a) * 1.5;

  for (const n of neighbors(from)) {
    const c = board[n];
    if (!c || !c.up || c.c === color || c === target) continue;
    if (canCapture(c.a, piece.a) === true) {
      score += pieceValue(piece.a) * 0.8;
      break;
    }
  }

  const cx = to % 4;
  const cy = Math.floor(to / 4);
  score += (1.5 - (Math.abs(cx - 1.5) + Math.abs(cy - 1.5)) / 2) * 0.1;
  return score;
}

/** 电脑决策：能吃到好子就吃，被威胁就逃，否则翻暗棋探路 */
function chooseAIAction(room, slot) {
  const hidden = hiddenIndexes(room);
  const color = colorOfSlot(room, slot);

  if (!room.colorAssigned || !color) {
    if (hidden.length === 0) return null;
    return { type: 'flip', index: hidden[Math.floor(Math.random() * hidden.length)] };
  }

  const moves = legalMoves(room, color);
  let best = null;
  let bestScore = -Infinity;
  for (const m of moves) {
    const score = evaluateAIMove(room, color, m.from, m.to) + Math.random() * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }

  const bestTarget = best ? room.board[best.to] : null;
  const bestIsCapture = !!(bestTarget && bestTarget.up && bestTarget.c !== color);

  if (best && (bestIsCapture || bestScore > 0 || hidden.length === 0)) {
    return { type: 'move', from: best.from, to: best.to };
  }
  if (hidden.length > 0) {
    return { type: 'flip', index: hidden[Math.floor(Math.random() * hidden.length)] };
  }
  return best ? { type: 'move', from: best.from, to: best.to } : null;
}

function runAITurn(room) {
  const slot = room.turn;
  const action = chooseAIAction(room, slot);
  if (!action) return;
  if (action.type === 'flip') applyFlip(room, slot, action.index);
  else applyMove(room, slot, action.from, action.to);
}

/** 翻牌（内部版，不做 token 校验） */
function applyFlip(room, slot, index) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  if (room.turn !== slot) return '还没轮到你';
  if (!Number.isInteger(index) || index < 0 || index >= BOARD_SIZE) return '格子编号不合法';
  const cell = room.board[index];
  if (!cell) return '该格子是空的';
  if (cell.up) return '这张牌已经翻开了';

  cell.up = true;

  let assignedText = '';
  if (!room.colorAssigned) {
    room.players[slot].color = cell.c;
    const otherSlot = OTHER_SLOT[slot];
    if (room.players[otherSlot]) room.players[otherSlot].color = OTHER_COLOR[cell.c];
    room.colorAssigned = true;
    assignedText = `，${room.players[slot].name} 执${COLOR_NAMES[cell.c]}`;
  }

  room.moveCount += 1;
  room.lastAction = {
    type: 'flip',
    i: index,
    a: cell.a,
    c: cell.c,
    at: Date.now(),
  };

  pushChat(
    room,
    slot,
    room.players[slot].name,
    `翻开 ${ANIMALS[cell.a].name}（${COLOR_NAMES[cell.c]}）${assignedText}`
  );

  advance(room, slot);
  return null;
}

/** 移动（内部版，不做 token 校验） */
function applyMove(room, slot, from, to) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  if (room.turn !== slot) return '还没轮到你';
  if (!room.colorAssigned) return '请先翻开一张牌确定阵营';
  if (!Number.isInteger(from) || from < 0 || from >= BOARD_SIZE) return '起点不合法';
  if (!Number.isInteger(to) || to < 0 || to >= BOARD_SIZE) return '终点不合法';
  if (!neighbors(from).includes(to)) return '只能上下左右移动一格';

  const myColor = colorOfSlot(room, slot);
  const piece = room.board[from];
  if (!piece || !piece.up) return '只能移动自己已经翻开的棋子';
  if (piece.c !== myColor) return '只能移动己方棋子';

  const target = room.board[to];
  if (target && !target.up) return '暗棋不能直接踩，请先翻开';
  if (target && target.c === myColor) return '不能移动到己方棋子上';

  let captured = null;
  let mutual = false;
  if (target) {
    const result = canCapture(piece.a, target.a);
    if (result === false) return '等级不够，不能吃掉对方';
    if (result === 'mutual') {
      mutual = true;
      room.board[from] = null;
      room.board[to] = null;
    } else {
      captured = target;
      room.board[to] = piece;
      room.board[from] = null;
    }
  } else {
    room.board[to] = piece;
    room.board[from] = null;
  }

  room.moveCount += 1;
  if (target) room.idlePlies = 0;
  else room.idlePlies += 1;

  room.lastAction = {
    type: 'move',
    from,
    to,
    a: piece.a,
    c: piece.c,
    captured: captured ? { a: captured.a, c: captured.c } : null,
    mutual,
    at: Date.now(),
  };

  let text;
  if (mutual) {
    text = `${ANIMALS[piece.a].name} 相撞，同归于尽`;
  } else if (captured) {
    text = `${ANIMALS[piece.a].name} 吃掉 ${ANIMALS[captured.a].name}（${COLOR_NAMES[captured.c]}）`;
  } else {
    text = `移动 ${ANIMALS[piece.a].name}`;
  }
  pushChat(room, slot, room.players[slot].name, text);

  advance(room, slot);
  return null;
}

/* ------------------------------------------------------------------ */
/* snapshot                                                           */
/* ------------------------------------------------------------------ */

function snapshot(room, viewerToken) {
  const mySlot = roleOf(room, viewerToken);
  const revealAll = room.status === 'over';

  const boardInfo = room.board.map((cell) => {
    if (!cell) return null;
    if (cell.up || revealAll) return { a: cell.a, c: cell.c, up: true };
    return { h: 1 };
  });

  const playersInfo = {};
  for (const s of SLOTS) {
    playersInfo[s] = room.players[s]
      ? {
          name: room.players[s].name,
          online: isOnline(room.players[s]),
          color: room.players[s].color,
          isAI: !!room.players[s].isAI,
        }
      : null;
  }

  const myColor = mySlot && mySlot !== 'spec' ? colorOfSlot(room, mySlot) : null;
  const myTurn = mySlot === room.turn;

  let canFlip = false;
  let canMove = false;
  const legal = {};
  let flippable = [];

  if (room.status === 'playing' && myTurn) {
    flippable = hiddenIndexes(room);
    canFlip = flippable.length > 0;
    if (room.colorAssigned && myColor) {
      canMove = true;
      for (const m of legalMoves(room, myColor)) {
        if (!legal[m.from]) legal[m.from] = [];
        legal[m.from].push(m.to);
      }
    }
  }

  const specNames = onlineSpectators(room).map((s) => s.name);

  return {
    seq: room.seq,
    id: room.id,
    name: room.name,
    status: room.status,
    mode: room.mode,
    numPlayers: numPlayers(room),
    turn: room.turn,
    turnColor: room.colorAssigned ? colorOfSlot(room, room.turn) : null,
    colorAssigned: room.colorAssigned,
    mySlot: mySlot === 'spec' ? 'spec' : mySlot,
    myColor,
    canFlip,
    canMove,
    flippable,
    legal,
    counts: { r: countColor(room, 'r'), b: countColor(room, 'b') },
    winner: room.winner,
    winnerSlot: room.winnerSlot,
    endReason: room.endReason,
    lastAction: room.lastAction,
    idlePlies: room.idlePlies,
    idleLimit: IDLE_LIMIT,
    board: boardInfo,
    players: playersInfo,
    rematch: {
      a: !!(room.players.a && room.players.a.rematch),
      b: !!(room.players.b && room.players.b.rematch),
    },
    spectatorsCount: specNames.length,
    spectators: specNames.slice(0, 8),
    takeover: { a: seatFree(room, 'a'), b: seatFree(room, 'b') },
    timeLeft: timeLeft(room),
    limit: TURN_LIMIT_MS,
    chat: room.chat.slice(-40),
    canDelete: !!viewerToken && viewerToken === room.hostToken && room.status !== 'playing',
    serverNow: Date.now(),
  };
}

/* ------------------------------------------------------------------ */
/* 公开房间列表                                                         */
/* ------------------------------------------------------------------ */

function publicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.mode === 'ai') continue; // 人机房间不进大厅
    if (room.status === 'over' && Date.now() - room.lastActive > 20 * 60 * 1000) continue;
    const seated = seatedSlots(room);
    list.push({
      id: room.id,
      name: room.name,
      status: room.status,
      players: seated.map((s) => ({
        slot: s,
        name: room.players[s].name,
        color: room.players[s].color,
        online: isOnline(room.players[s]),
      })),
      numPlayers: seated.length,
      spectators: onlineSpectators(room).length,
      lastActive: room.lastActive,
    });
  }
  list.sort((a, b) => {
    const rank = (s) => (s === 'playing' ? 0 : s === 'waiting' ? 1 : 2);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    return b.lastActive - a.lastActive;
  });
  return list;
}

/* ------------------------------------------------------------------ */
/* HTTP 路由                                                           */
/* ------------------------------------------------------------------ */

async function handleBanqiApi(req, res, pathname, query) {
  if (pathname === '/api/banqi/rooms' && req.method === 'GET') {
    return json(res, 200, { ok: true, rooms: publicRoomList(), serverNow: Date.now() });
  }

  if (pathname === '/api/banqi/rooms' && req.method === 'POST') {
    if (!roomCreateRate.consume(clientIp(req))) {
      return json(res, 429, { ok: false, error: '创建棋室过于频繁，请稍后再试' });
    }
    if (rooms.size >= MAX_ROOMS) {
      return json(res, 503, { ok: false, error: '棋室数量已达上限，请稍后再试' });
    }
    const body = await readBody(req);
    const hostName = cleanName(body.name, '红方棋手');
    const room = createRoom(body.roomName, hostName, { mode: body.mode });
    return json(res, 200, {
      ok: true,
      roomId: room.id,
      token: room.players.a.token,
      slot: 'a',
      state: snapshot(room, room.players.a.token),
    });
  }

  const m = pathname.match(/^\/api\/banqi\/rooms\/([a-f0-9]{8})\/([a-z]+)$/);
  if (!m) return json(res, 404, { ok: false, error: 'not found' });
  const room = rooms.get(m[1]);
  if (!room) return json(res, 404, { ok: false, error: '棋室不存在或已过期' });

  const sub = m[2];
  const body = req.method === 'POST' ? await readBody(req) : {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json(res, 400, { ok: false, error: '参数错误' });
  }

  if (sub === 'sync' && req.method === 'GET') {
    const viewer = String(query.get('token') || '');
    const since = Number(query.get('since') || 0);
    if (viewer) touch(room, viewer);
    if (since && since === room.seq) {
      const result = await waitForChange(room, since, LONGPOLL_MS, { req, res, ip: clientIp(req) });
      if (result === 'limited') return json(res, 429, { ok: false, error: '同步连接过多，请稍后再试' });
      if (result === 'gone') return json(res, 404, { ok: false, error: '棋室不存在或已过期' });
      if (result === 'closed' || res.destroyed) return;
      if (viewer) touch(room, viewer);
    }
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'join' && req.method === 'POST') {
    if (!joinRate.consume(clientIp(req))) {
      return json(res, 429, { ok: false, error: '加入棋室过于频繁，请稍后再试' });
    }
    const viewer = typeof body.token === 'string' ? body.token : '';
    let name = cleanName(body.name, '匿名棋友');
    const wantSeat = body.seat === 'a' || body.seat === 'b'
      ? body.seat
      : body.seat === 'spec' ? 'spec' : 'auto';

    const existing = viewer ? roleOf(room, viewer) : null;
    if (existing && existing !== 'spec') {
      const prev = room.players[existing].name;
      if (prev !== name) { releaseName(prev); name = uniqueName(name); }
      room.players[existing].name = name;
      room.players[existing].lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, slot: existing, state: snapshot(room, viewer) });
    }

    const wantsSeat = wantSeat === 'a' || wantSeat === 'b';
    if (existing === 'spec' && !wantsSeat) {
      const spec = room.spectators.get(viewer);
      spec.lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, slot: 'spec', state: snapshot(room, viewer) });
    }

    // 决定去向：空位 > 离线超时的座位 > 观战
    let target = 'spec';
    if (wantSeat === 'a' || wantSeat === 'b') {
      if (!seatFree(room, wantSeat)) {
        return json(res, 409, { ok: false, error: '该座位已被占用' });
      }
      target = wantSeat;
    } else if (wantSeat === 'auto') {
      if (!room.players.b || seatFree(room, 'b')) target = 'b';
      else if (seatFree(room, 'a')) target = 'a';
    }

    const newToken = viewer || token();

    if (target === 'spec') {
      if (onlineSpectators(room).length >= MAX_SPECTATORS) {
        return json(res, 503, { ok: false, error: '观战人数已满' });
      }
      const finalName = uniqueName(name);
      room.spectators.set(newToken, { name: finalName, lastSeen: Date.now() });
      pushChat(room, 'sys', '系统', `${finalName} 进入观战`);
      bump(room);
      return json(res, 200, { ok: true, token: newToken, slot: 'spec', state: snapshot(room, newToken) });
    }

    // 入座（空位）或接替离线超过 60 秒的座位
    const prev = room.players[target];
    let finalName;
    if (existing === 'spec') {
      // 观战者入座：沿用自己已登记的昵称
      finalName = room.spectators.get(viewer).name;
      room.spectators.delete(viewer);
    } else {
      finalName = name;
    }
    if (prev) releaseName(prev.name);
    if (existing !== 'spec') finalName = uniqueName(finalName);

    room.players[target] = {
      token: newToken,
      name: finalName,
      lastSeen: Date.now(),
      color: prev ? prev.color : null,   // 接替者继承该座位的阵营
      rematch: false,
    };
    if (target === 'a') room.hostToken = newToken;

    if (prev) {
      pushChat(room, 'sys', '系统', `${prev.name} 离线超时，座位由 ${finalName} 接替`);
    } else {
      pushChat(room, 'sys', '系统', `${finalName} 入座`);
    }

    if (room.players.a && room.players.b && room.status === 'waiting') {
      resetGame(room);
      pushChat(room, 'sys', '系统', `🎮 ${room.players.a.name} 对阵 ${room.players.b.name}，对局开始！房主先翻牌定阵营。`);
    }
    bump(room);
    return json(res, 200, { ok: true, token: newToken, slot: target, state: snapshot(room, newToken) });
  }

  if (sub === 'flip' && req.method === 'POST') {
    const viewer = String(body.token || '');
    touch(room, viewer);
    const slot = roleOf(room, viewer);
    if (!SLOTS.includes(slot)) return json(res, 403, { ok: false, error: '只有在席玩家可以翻牌' });
    const err = applyFlip(room, slot, Number(body.index));
    if (err) return json(res, 400, { ok: false, error: err });
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'move' && req.method === 'POST') {
    const viewer = String(body.token || '');
    touch(room, viewer);
    const slot = roleOf(room, viewer);
    if (!SLOTS.includes(slot)) return json(res, 403, { ok: false, error: '只有在席玩家可以移动' });
    const err = applyMove(room, slot, Number(body.from), Number(body.to));
    if (err) return json(res, 400, { ok: false, error: err });
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'chat' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const role = roleOf(room, viewer);
    if (!role) return json(res, 403, { ok: false, error: '请先加入棋室' });
    const text = typeof body.text === 'string'
      ? body.text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60)
      : '';
    if (!text) return json(res, 400, { ok: false, error: '消息为空' });
    if (!chatIpRate.consume(clientIp(req))) return json(res, 429, { ok: false, error: '消息发送过于频繁' });
    const now = Date.now();
    const last = room.chatRate.get(viewer) || 0;
    if (now - last < 700) return json(res, 429, { ok: false, error: '发送太快啦' });
    room.chatRate.set(viewer, now);
    const name = role !== 'spec' ? room.players[role].name : room.spectators.get(viewer).name;
    pushChat(room, role, name, text);
    bump(room);
    return json(res, 200, { ok: true });
  }

  if (sub === 'resign' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const slot = roleOf(room, viewer);
    if (!SLOTS.includes(slot)) return json(res, 403, { ok: false, error: '观战者不能认输' });
    if (room.status !== 'playing') return json(res, 400, { ok: false, error: '当前没有进行中的对局' });

    const loserColor = colorOfSlot(room, slot);
    const winnerSlot = OTHER_SLOT[slot];
    if (loserColor) {
      const winner = OTHER_COLOR[loserColor];
      finish(room, winner, 'resign', `${room.players[slot].name} 认输，${COLOR_NAMES[winner]} 获胜`, winnerSlot);
    } else {
      // 阵营尚未确定：不能凭空宣布某个颜色获胜，只按座位宣布
      const winnerName = room.players[winnerSlot] ? room.players[winnerSlot].name : '对手';
      finish(room, null, 'resign', `${room.players[slot].name} 认输，${winnerName} 获胜（阵营未定）`, winnerSlot);
    }
    bump(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'rematch' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const slot = roleOf(room, viewer);
    if (!SLOTS.includes(slot)) return json(res, 403, { ok: false, error: '观战者不能发起重开' });
    if (room.status !== 'over') return json(res, 400, { ok: false, error: '对局结束后才能再来一局' });

    if (room.mode === 'ai') {
      resetGame(room);
      pushChat(room, 'sys', '系统', '🎉 新的一局开始！房主先翻牌定阵营。');
      bump(room);
      return json(res, 200, { ok: true, restarted: true, state: snapshot(room, viewer) });
    }

    room.players[slot].rematch = true;
    const seated = seatedSlots(room);
    if (seated.length === 2 && seated.every((s) => room.players[s].rematch)) {
      resetGame(room);
      pushChat(room, 'sys', '系统', '🎉 双方已就绪，新的一局开始！房主先翻牌定阵营。');
      bump(room);
      return json(res, 200, { ok: true, restarted: true, state: snapshot(room, viewer) });
    }

    pushChat(room, 'sys', '系统', `${room.players[slot].name} 期待再战（${seated.filter((s) => room.players[s].rematch).length}/${seated.length}）`);
    bump(room);
    return json(res, 200, { ok: true, restarted: false, state: snapshot(room, viewer) });
  }

  if (sub === 'delete' && req.method === 'POST') {
    const viewer = String(body.token || '');
    if (!room.hostToken || room.hostToken !== viewer) {
      return json(res, 403, { ok: false, error: '只有创建者可以删除棋室' });
    }
    if (room.status === 'playing') {
      return json(res, 409, { ok: false, error: '对局进行中，无法删除' });
    }
    cancelAITimer(room);
    pushChat(room, 'sys', '系统', '创建者已解散棋室');
    bump(room);
    releaseRoomNames(room);
    rooms.delete(room.id);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { ok: false, error: 'not found' });
}

/* ------------------------------------------------------------------ */
/* 超时自动行动                                                        */
/* ------------------------------------------------------------------ */

function autoPlay(room) {
  const slot = room.turn;
  const hidden = hiddenIndexes(room);

  if (hidden.length > 0) {
    const index = hidden[Math.floor(Math.random() * hidden.length)];
    pushChat(room, 'sys', '系统', `${room.players[slot].name} 超时，自动翻牌`);
    applyFlip(room, slot, index);
    return;
  }

  const color = colorOfSlot(room, slot);
  const moves = color ? legalMoves(room, color) : [];
  if (moves.length > 0) {
    const pick = moves[Math.floor(Math.random() * moves.length)];
    pushChat(room, 'sys', '系统', `${room.players[slot].name} 超时，自动走子`);
    applyMove(room, slot, pick.from, pick.to);
    return;
  }

  // 无牌可翻也无子可动 → 判负
  if (color) {
    const winner = OTHER_COLOR[color];
    finish(room, winner, 'stalemate', `${room.players[slot].name} 超时且无棋可走，${COLOR_NAMES[winner]} 获胜！`, slotOfColor(room, winner));
  } else {
    finish(room, 'draw', 'stalemate', '对局无法继续，本局判和');
  }
  bump(room);
}

/* ------------------------------------------------------------------ */
/* 定时任务                                                            */
/* ------------------------------------------------------------------ */

let maintenanceTimer = null;

function startMaintenance() {
  if (maintenanceTimer) return;
  maintenanceTimer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.status === 'playing' && now - room.turnStartedAt > TURN_LIMIT_MS) {
        autoPlay(room);
      }
      if (now - room.lastActive > ROOM_TTL_MS) {
        cancelAITimer(room);
        longPoll.clearRoom(room.id);
        releaseRoomNames(room);
        rooms.delete(room.id);
      }
    }
    for (const room of rooms.values()) {
      for (const [t, s] of room.spectators) {
        if (now - s.lastSeen > 10 * 60 * 1000) {
          room.spectators.delete(t);
          releaseName(s.name);
        }
      }
      for (const [t, ts] of room.chatRate) {
        if (now - ts > 60 * 1000) room.chatRate.delete(t);
      }
    }
  }, 1000);
}

function stopMaintenance() {
  if (maintenanceTimer) { clearInterval(maintenanceTimer); maintenanceTimer = null; }
  for (const room of rooms.values()) cancelAITimer(room);
  longPoll.close();
}

module.exports = {
  handleBanqiApi,
  rooms,
  createRoom,
  resetGame,
  applyFlip,
  applyMove,
  snapshot,
  publicRoomList,
  startMaintenance,
  stopMaintenance,
  // 供测试使用
  SLOTS,
  COLORS,
  COLOR_NAMES,
  ANIMALS,
  BOARD_SIZE,
  IDLE_LIMIT,
  neighbors,
  canCapture,
  hiddenIndexes,
  countColor,
  legalMoves,
};

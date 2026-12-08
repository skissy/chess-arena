'use strict';

/**
 * 象棋擂台 —— 多人实时对弈 / 观战 / 弹幕聊天
 * 零依赖 Node.js 服务：静态资源 + JSON API + 长轮询同步 + 权威棋规引擎
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const {
  handleGomokuApi,
  rooms: gomokuRooms,
  startMaintenance: startGomokuMaintenance,
  stopMaintenance: stopGomokuMaintenance,
} = require('./gomoku');
const {
  handleFlyChessApi,
  rooms: flychessRooms,
  startMaintenance: startFlyChessMaintenance,
  stopMaintenance: stopFlyChessMaintenance,
} = require('./flychess');
const {
  handleBanqiApi,
  rooms: banqiRooms,
  startMaintenance: startBanqiMaintenance,
  stopMaintenance: stopBanqiMaintenance,
} = require('./banqi');
const stats = require('./stats');
const {
  rid,
  token,
  json,
  readBody,
  clientIp,
  createRateLimiter,
  createLongPollManager,
} = require('./room-common');

// 延迟加载，避免循环依赖
let _aiChess = null;
function getAIChess() {
  if (!_aiChess) _aiChess = require('./ai-chess');
  return _aiChess;
}

const PORT = Number(process.env.PORT || 8000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MOVE_LIMIT_MS = 90 * 1000;        // 每步思考时间
const LONGPOLL_MS = 8000;               // 长轮询最长挂起
const PRESENCE_MS = 25 * 1000;          // 在线判定窗口
const ROOM_TTL_MS = 3 * 60 * 60 * 1000; // 活跃房间保留
const MAX_ROOMS = 300;
const MAX_CHAT = 60;
const MAX_MOVES = 400;
const MAX_SPECTATORS = 50;
const UNDO_LIMIT = 3;                   // 每人每局悔棋次数
const MAX_UNDO = 200;                   // 快照上限
const UNDO_WAIT_MS = 30 * 1000;         // 多人悔棋请求有效期

/* ------------------------------------------------------------------ */
/* 棋规引擎                                                            */
/* ------------------------------------------------------------------ */

const BACK_RANK = ['R', 'N', 'B', 'A', 'K', 'A', 'B', 'N', 'R'];

function newBoard() {
  const b = Array.from({ length: 10 }, () => Array(9).fill(null));
  for (let c = 0; c < 9; c++) {
    b[0][c] = { t: BACK_RANK[c], c: 'b' };
    b[9][c] = { t: BACK_RANK[c], c: 'r' };
  }
  b[2][1] = { t: 'C', c: 'b' };
  b[2][7] = { t: 'C', c: 'b' };
  b[7][1] = { t: 'C', c: 'r' };
  b[7][7] = { t: 'C', c: 'r' };
  for (const c of [0, 2, 4, 6, 8]) {
    b[3][c] = { t: 'P', c: 'b' };
    b[6][c] = { t: 'P', c: 'r' };
  }
  return b;
}

function cloneBoard(b) {
  return b.map((row) => row.map((p) => (p ? { t: p.t, c: p.c } : null)));
}

function inPalace(color, r, c) {
  if (c < 3 || c > 5) return false;
  return color === 'r' ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** 生成伪合法走法（未过滤自将） */
function genMoves(b, r, c) {
  const p = b[r][c];
  if (!p) return [];
  const out = [];
  const push = (rr, cc) => {
    if (rr < 0 || rr > 9 || cc < 0 || cc > 8) return;
    const q = b[rr][cc];
    if (q && q.c === p.c) return;
    out.push([rr, cc]);
  };

  switch (p.t) {
    case 'K': {
      for (const [dr, dc] of DIRS) {
        if (inPalace(p.c, r + dr, c + dc)) push(r + dr, c + dc);
      }
      // 白脸将：同列且中间无子，可直接"飞"吃对方将
      const dir = p.c === 'r' ? -1 : 1;
      for (let rr = r + dir; rr >= 0 && rr <= 9; rr += dir) {
        const q = b[rr][c];
        if (q) {
          if (q.t === 'K' && q.c !== p.c) out.push([rr, c]);
          break;
        }
      }
      break;
    }
    case 'A': {
      for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (inPalace(p.c, r + dr, c + dc)) push(r + dr, c + dc);
      }
      break;
    }
    case 'B': {
      for (const [dr, dc] of [[2, 2], [2, -2], [-2, 2], [-2, -2]]) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
        if (p.c === 'r' ? rr < 5 : rr > 4) continue; // 象不过河
        if (b[r + dr / 2][c + dc / 2]) continue;     // 塞象眼
        push(rr, cc);
      }
      break;
    }
    case 'N': {
      for (const [dr, dc] of [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [-1, 2], [1, -2], [-1, -2]]) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
        const lr = r + (Math.abs(dr) === 2 ? dr / 2 : 0);
        const lc = c + (Math.abs(dc) === 2 ? dc / 2 : 0);
        if (b[lr][lc]) continue; // 蹩马腿
        push(rr, cc);
      }
      break;
    }
    case 'R': {
      for (const [dr, dc] of DIRS) {
        let rr = r + dr;
        let cc = c + dc;
        while (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 8) {
          const q = b[rr][cc];
          if (!q) {
            out.push([rr, cc]);
          } else {
            if (q.c !== p.c) out.push([rr, cc]);
            break;
          }
          rr += dr;
          cc += dc;
        }
      }
      break;
    }
    case 'C': {
      for (const [dr, dc] of DIRS) {
        let rr = r + dr;
        let cc = c + dc;
        let screen = false;
        while (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 8) {
          const q = b[rr][cc];
          if (!screen) {
            if (!q) out.push([rr, cc]);
            else screen = true;
          } else if (q) {
            if (q.c !== p.c) out.push([rr, cc]);
            break;
          }
          rr += dr;
          cc += dc;
        }
      }
      break;
    }
    case 'P': {
      const dir = p.c === 'r' ? -1 : 1;
      push(r + dir, c);
      const crossed = p.c === 'r' ? r <= 4 : r >= 5;
      if (crossed) {
        push(r, c - 1);
        push(r, c + 1);
      }
      break;
    }
    default:
      break;
  }
  return out;
}

function findKing(b, color) {
  const back = color === 'r' ? 9 : 0;
  for (let dr = 0; dr < 3; dr++) {
    const r = color === 'r' ? back - dr : back + dr;
    for (let c = 3; c <= 5; c++) {
      const p = b[r][c];
      if (p && p.t === 'K' && p.c === color) return [r, c];
    }
  }
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 9; j++) {
      const p = b[i][j];
      if (p && p.t === 'K' && p.c === color) return [i, j];
    }
  }
  return null;
}

function attacked(b, r, c, byColor) {
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 9; j++) {
      const p = b[i][j];
      if (!p || p.c !== byColor) continue;
      for (const [rr, cc] of genMoves(b, i, j)) {
        if (rr === r && cc === c) return true;
      }
    }
  }
  return false;
}

function kingSafeAfter(b, color, from, to) {
  const nb = cloneBoard(b);
  nb[to[0]][to[1]] = nb[from[0]][from[1]];
  nb[from[0]][from[1]] = null;
  const k = findKing(nb, color);
  if (!k) return null;
  return attacked(nb, k[0], k[1], color === 'r' ? 'b' : 'r') ? null : nb;
}

function legalMovesFrom(b, color, r, c) {
  const p = b[r][c];
  if (!p || p.c !== color) return [];
  const res = [];
  for (const to of genMoves(b, r, c)) {
    if (kingSafeAfter(b, color, [r, c], to)) res.push(to);
  }
  return res;
}

function legalMoveMap(b, color) {
  const map = {};
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 9; j++) {
      const p = b[i][j];
      if (!p || p.c !== color) continue;
      const ms = legalMovesFrom(b, color, i, j);
      if (ms.length) map[i + ',' + j] = ms;
    }
  }
  return map;
}

/* ------------------------------------------------------------------ */
/* 中式记谱（炮二平五 / 马8进7）                                       */
/* ------------------------------------------------------------------ */

const PIECE_NAME = {
  r: { K: '帥', A: '仕', B: '相', N: '馬', R: '車', C: '炮', P: '兵' },
  b: { K: '將', A: '士', B: '象', N: '馬', R: '車', C: '砲', P: '卒' },
};
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 纵线编号：红方由右向左一至九，黑方由右向左 1 至 9 */
function fileOf(color, col) {
  return color === 'r' ? 9 - col : col + 1;
}

function numOf(color, n) {
  return color === 'r' ? CN_NUM[n - 1] || String(n) : String(n);
}

/** 依据走子前的局面生成专业记谱 */
function moveNotation(board, from, to) {
  const [fr, fc] = from;
  const [tr, tc] = to;
  const p = board[fr][fc];
  if (!p) return '';
  const color = p.c;
  const name = PIECE_NAME[color][p.t];

  // 同一纵线上有多个同种棋子时，用前/后（或前中后）代替纵线编号
  const sameFile = [];
  for (let r = 0; r < 10; r++) {
    const q = board[r][fc];
    if (q && q.c === color && q.t === p.t) sameFile.push(r);
  }

  let head;
  if (sameFile.length >= 2) {
    const ordered = sameFile.sort((a, b) => (color === 'r' ? a - b : b - a));
    const idx = ordered.indexOf(fr);
    let pos;
    if (ordered.length === 2) pos = idx === 0 ? '前' : '後';
    else if (ordered.length === 3) pos = ['前', '中', '後'][idx];
    else pos = ['前', '二', '三', '四', '後'][idx] || numOf(color, fileOf(color, fc));
    head = pos + name;
  } else {
    head = name + numOf(color, fileOf(color, fc));
  }

  const isDiagonal = p.t === 'N' || p.t === 'B' || p.t === 'A';
  const forward = color === 'r' ? tr < fr : tr > fr;

  if (fc === tc) {
    return head + (forward ? '進' : '退') + numOf(color, Math.abs(tr - fr));
  }
  if (isDiagonal) {
    return head + (forward ? '進' : '退') + numOf(color, fileOf(color, tc));
  }
  return head + '平' + numOf(color, fileOf(color, tc));
}

/* ------------------------------------------------------------------ */
/* 房间状态                                                            */
/* ------------------------------------------------------------------ */

/** @type {Map<string, any>} */
const rooms = new Map();
const longPoll = createLongPollManager({
  maxTotal: 2000,
  maxPerRoom: 100,
  maxPerIp: 25,
  onBump(room) {
    room.legalCache = null;
  },
});
const { bump, waitForChange } = longPoll;
const roomCreateRate = createRateLimiter({ limit: 20, windowMs: 10 * 60 * 1000 });
const joinRate = createRateLimiter({ limit: 120, windowMs: 10 * 60 * 1000 });
const chatIpRate = createRateLimiter({ limit: 30, windowMs: 10 * 1000 });
const statsIpRate = createRateLimiter({ limit: 90, windowMs: 60 * 1000 });

function cleanName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const s = raw.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
  return s || fallback;
}

/* 全局活跃昵称计数，用于去重（"张三"、"张三(2)"、"张三(3)"） */
const activeNames = new Map();
function uniqueName(base) {
  const trimmed = base;
  if (!activeNames.has(trimmed)) { activeNames.set(trimmed, 1); return trimmed; }
  for (let n = 2; n < 100; n++) {
    const c = `${trimmed}(${n})`;
    if (!activeNames.has(c)) { activeNames.set(c, 1); return c; }
  }
  return `${trimmed}(${Date.now().toString().slice(-4)})`;
}
function releaseName(used) {
  if (!used) return;
  const n = (activeNames.get(used) || 0) - 1;
  if (n <= 0) activeNames.delete(used);
  else activeNames.set(used, n);
}
function releaseRoomNames(room) {
  const names = [];
  if (room.players.r) names.push(room.players.r.name);
  if (room.players.b) names.push(room.players.b.name);
  for (const s of room.spectators.values()) names.push(s.name);
  for (const n of names) releaseName(n);
}

function createRoom(name, hostName, opts = {}) {
  const id = rid();
  const finalHostName = uniqueName(hostName);
  const mode = opts.mode === 'ai' ? 'ai' : 'multi';
  const aiLevel = opts.aiLevel || 'normal';
  const humanColor = opts.humanColor || 'r';
  const aiColor = mode === 'ai' ? other(humanColor) : null;

  const room = {
    id,
    name: cleanName(name, '无名棋室'),
    createdAt: Date.now(),
    lastActive: Date.now(),
    board: newBoard(),
    turn: 'r',
    status: 'waiting', // waiting | playing | over
    winner: null,
    endReason: '',
    check: false,
    players: {
      r: { token: token(), name: finalHostName, lastSeen: Date.now(), isAI: false },
      b: null,
    },
    spectators: new Map(),
    chat: [],
    chatSeq: 0,
    chatRate: new Map(),
    moves: [],
    moveCount: 0,
    lastMove: null,
    turnStartedAt: Date.now(),
    rematch: [],
    seq: 1,
    legalCache: null,
    positions: new Map(),
    checkStreak: { r: 0, b: 0 },
    undoStack: [],
    undoUsed: { r: 0, b: 0 },
    undoRequest: null,
    mode,
    aiLevel,
    aiTimer: null,
  };
  room.positions.set(positionKey(room.board, room.turn), 1);

  if (mode === 'ai') {
    // 人类玩家默认在 r，若 humanColor='b' 则换到 b
    if (humanColor === 'b') {
      room.players.b = room.players.r;
      room.players.r = null;
    }
    const aiNames = { r: '电脑·红方', b: '电脑·黑方' };
    room.players[aiColor] = { token: null, name: aiNames[aiColor], isAI: true, lastSeen: Date.now() };
    room.status = 'playing';
    if (room.turn === aiColor) scheduleAIChessMove(room);
  }

  room.hostToken = mode === 'ai'
    ? (room.players[humanColor] ? room.players[humanColor].token : null)
    : (room.players.r ? room.players.r.token : null);

  rooms.set(id, room);
  return room;
}

/** 象棋 AI 自动走棋调度 */
function scheduleAIChessMove(room) {
  if (room.mode !== 'ai') return;
  if (room.status !== 'playing') return;
  if (!room.players[room.turn]?.isAI) return;
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }

  const thinkMsMap = { easy: 600, normal: 1200, hard: 1800, expert: 2500 };
  const thinkMs = thinkMsMap[room.aiLevel] ?? 1200;
  room.aiTimer = setTimeout(() => {
    room.aiTimer = null;
    if (room.status !== 'playing') return;
    if (!room.players[room.turn]?.isAI) return;
    const aiChess = getAIChess();
    const move = aiChess.chooseMove(room.board, room.turn, room.aiLevel);
    if (!move) return;
    const err = applyMove(room, room.turn, move[0], move[1]);
    if (!err && room.mode === 'ai' && room.status === 'playing') scheduleAIChessMove(room);
  }, thinkMs);
}

function cancelChessAITimer(room) {
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }
}

function other(color) {
  return color === 'r' ? 'b' : 'r';
}

function touch(room, viewerToken) {
  const now = Date.now();
  if (room.players.r && room.players.r.token === viewerToken) room.players.r.lastSeen = now;
  if (room.players.b && room.players.b.token === viewerToken) room.players.b.lastSeen = now;
  const spec = room.spectators.get(viewerToken);
  if (spec) spec.lastSeen = now;
}

function isOnline(member) {
  return !!member && Date.now() - member.lastSeen < PRESENCE_MS;
}

function roleOf(room, viewerToken) {
  if (room.players.r && room.players.r.token === viewerToken) return 'r';
  if (room.players.b && room.players.b.token === viewerToken) return 'b';
  if (room.spectators.has(viewerToken)) return 'spec';
  return null;
}

function timeLeft(room) {
  if (room.status !== 'playing') return MOVE_LIMIT_MS;
  return Math.max(0, MOVE_LIMIT_MS - (Date.now() - room.turnStartedAt));
}

function boardJSON(board) {
  return board.map((row) => row.map((p) => (p ? p.c + p.t : null)));
}

function positionKey(board, turn) {
  return turn + ':' + JSON.stringify(boardJSON(board));
}

function snapshot(room, viewerToken) {
  const myRole = roleOf(room, viewerToken);
  const myColor = myRole || 'spec';
  if (room.undoRequest
    && (room.status !== 'playing' || Date.now() > room.undoRequest.deadline)) room.undoRequest = null;
  let legal = null;
  if ((myColor === 'r' || myColor === 'b') && room.status === 'playing' && room.turn === myColor) {
    if (!room.legalCache || room.legalCache.seq !== room.seq || room.legalCache.color !== myColor) {
      room.legalCache = { seq: room.seq, color: myColor, map: legalMoveMap(room.board, myColor) };
    }
    legal = room.legalCache.map;
  }
  const isPlayer = myColor === 'r' || myColor === 'b';
  const undoRemaining = isPlayer ? Math.max(0, UNDO_LIMIT - (room.undoUsed[myColor] || 0)) : 0;
  const hasMyMove = isPlayer && room.undoStack.some((e) => e.turn === myColor);
  const undoRequest = room.undoRequest;

  const specNames = [];
  for (const s of room.spectators.values()) if (isOnline(s)) specNames.push(s.name);

  // moves 超过 MAX_MOVES 后会 shift，绝对手数需用 moveCount 反推
  const movesBase = Math.max(0, room.moveCount - room.moves.length);
  const keepFrom = Math.max(0, room.moves.length - 200);
  const histStart = movesBase + keepFrom; // history[0] 之前已走的绝对手数
  const history = [];
  for (let i = keepFrom; i < room.moves.length; i++) {
    history.push({ n: movesBase + i + 1, color: room.moves[i].piece[0], text: room.moves[i].not || '' });
  }

  return {
    seq: room.seq,
    id: room.id,
    name: room.name,
    status: room.status,
    turn: room.turn,
    winner: room.winner,
    endReason: room.endReason,
    check: room.check,
    board: boardJSON(room.board),
    lastMove: room.lastMove,
    history,
    histStart,
    moveCount: room.moveCount,
    mode: room.mode,
    aiLevel: room.aiLevel,
    players: {
      r: room.players.r
        ? { name: room.players.r.name, online: isOnline(room.players.r), isAI: !!room.players.r.isAI }
        : null,
      b: room.players.b
        ? { name: room.players.b.name, online: isOnline(room.players.b), isAI: !!room.players.b.isAI }
        : null,
    },
    spectatorsCount: specNames.length,
    spectators: specNames.slice(0, 8),
    timeLeft: timeLeft(room),
    limit: MOVE_LIMIT_MS,
    chat: room.chat.slice(-40),
    rematch: room.rematch.slice(),
    myColor,
    // null 表示观看者既不是棋手也不在观战名单（被接替或已被清理），前端据此重新弹出加入面板
    myRole,
    canDelete: !!viewerToken && viewerToken === room.hostToken
      && (room.status !== 'playing' || room.mode === 'ai'),
    legal,
    undo: {
      remaining: undoRemaining,
      canRequest: isPlayer && room.status === 'playing' && undoRemaining > 0
        && !undoRequest && hasMyMove,
      pending: undoRequest ? {
        by: undoRequest.by,
        at: undoRequest.at,
        deadline: undoRequest.deadline,
        mine: undoRequest.by === myColor,
        canRespond: isPlayer && undoRequest.by !== myColor,
      } : null,
    },
    serverNow: Date.now(),
  };
}

function pushChat(room, role, name, text) {
  // 聊天 id 用房间内独立自增计数器：同一请求里连发多条系统消息也不会撞 id
  room.chatSeq = (room.chatSeq || 0) + 1;
  room.chat.push({
    id: room.chatSeq,
    role,
    name,
    text,
    at: Date.now(),
  });
  if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT);
}

function resetGame(room) {
  room.board = newBoard();
  room.turn = 'r';
  if (room.mode === 'ai') {
    room.status = 'playing';
    cancelChessAITimer(room);
  } else {
    room.status = room.players.b ? 'playing' : 'waiting';
  }
  room.winner = null;
  room.endReason = '';
  room.check = false;
  room.moves = [];
  room.moveCount = 0;
  room.lastMove = null;
  room.turnStartedAt = Date.now();
  room.rematch = [];
  room.positions = new Map([[positionKey(room.board, room.turn), 1]]);
  room.checkStreak = { r: 0, b: 0 };
  room.undoStack = [];
  room.undoUsed = { r: 0, b: 0 };
  room.undoRequest = null;
  if (room.mode === 'ai' && room.players[room.turn]?.isAI) scheduleAIChessMove(room);
}

/** 落子前压入完整局面快照，供悔棋回退 */
function pushUndoSnapshot(room) {
  room.undoStack.push({
    board: cloneBoard(room.board),
    turn: room.turn,
    check: room.check,
    lastMove: room.lastMove,
    moveCount: room.moveCount,
    checkStreak: { ...room.checkStreak },
    status: room.status,
    winner: room.winner,
    endReason: room.endReason,
    turnStartedAt: room.turnStartedAt,
    posKey: null,
  });
  if (room.undoStack.length > MAX_UNDO) room.undoStack.shift();
}

/** 悔棋：回退到该方最近一手之前，必要时连同对手应手一并撤销 */
function undoFor(room, color) {
  let idx = -1;
  for (let i = room.undoStack.length - 1; i >= 0; i -= 1) {
    if (room.undoStack[i].turn === color) { idx = i; break; }
  }
  if (idx < 0) return '你还没有走过棋，无法悔棋';

  const removed = room.undoStack.length - idx;
  for (let i = room.undoStack.length - 1; i >= idx; i -= 1) {
    const entry = room.undoStack[i];
    if (!entry.posKey) continue;
    const count = (room.positions.get(entry.posKey) || 1) - 1;
    if (count <= 0) room.positions.delete(entry.posKey);
    else room.positions.set(entry.posKey, count);
  }

  const snap = room.undoStack[idx];
  room.board = snap.board;
  if (removed > 0) room.moves.splice(Math.max(0, room.moves.length - removed), removed);
  room.moveCount = snap.moveCount;
  room.turn = snap.turn;
  room.check = snap.check;
  room.lastMove = snap.lastMove;
  room.checkStreak = { ...snap.checkStreak };
  room.status = 'playing';
  room.winner = null;
  room.endReason = '';
  room.undoStack.length = idx;
  room.undoUsed[color] = (room.undoUsed[color] || 0) + 1;
  room.undoRequest = null;
  room.turnStartedAt = Date.now();
  room.legalCache = null;
  cancelChessAITimer(room);
  return null;
}

function applyMove(room, color, from, to) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  if (room.turn !== color) return '还没轮到你走棋';
  const [fr, fc] = from;
  const [tr, tc] = to;
  if (fr < 0 || fr > 9 || fc < 0 || fc > 8 || tr < 0 || tr > 9 || tc < 0 || tc > 8) return '坐标不合法';
  const piece = room.board[fr][fc];
  if (!piece || piece.c !== color) return '请选择自己的棋子';
  const legal = legalMovesFrom(room.board, color, fr, fc);
  if (!legal.some(([r, c]) => r === tr && c === tc)) return '这一步不符合棋规';

  pushUndoSnapshot(room);
  room.undoRequest = null;

  const notation = moveNotation(room.board, [fr, fc], [tr, tc]);
  const captured = room.board[tr][tc];
  room.board[tr][tc] = piece;
  room.board[fr][fc] = null;
  room.moves.push({
    from,
    to,
    piece: piece.c + piece.t,
    captured: captured ? captured.c + captured.t : null,
    not: notation,
  });
  if (room.moves.length > MAX_MOVES) room.moves.shift();
  room.moveCount += 1;
  room.lastMove = { from, to, text: notation };
  room.turn = other(color);
  room.turnStartedAt = Date.now();

  const oppLegal = legalMoveMap(room.board, room.turn);
  const oppKing = findKing(room.board, room.turn);
  room.check = oppKing ? attacked(room.board, oppKing[0], oppKing[1], color) : false;

  room.checkStreak[color] = room.check ? room.checkStreak[color] + 1 : 0;

  if (Object.keys(oppLegal).length === 0) {
    room.status = 'over';
    room.winner = color;
    room.endReason = room.check ? 'checkmate' : 'stalemate';
    cancelChessAITimer(room);
  } else {
    const key = positionKey(room.board, room.turn);
    const repetitions = (room.positions.get(key) || 0) + 1;
    room.positions.set(key, repetitions);
    const lastSnap = room.undoStack[room.undoStack.length - 1];
    if (lastSnap) lastSnap.posKey = key;
    if (repetitions >= 3) {
      room.status = 'over';
      const checking = room.check && room.checkStreak[color] >= 2;
      const mutualChecking = checking && room.checkStreak[room.turn] >= 2;
      room.winner = checking && !mutualChecking ? room.turn : null;
      room.endReason = checking && !mutualChecking ? 'repetition-check' : 'repetition';
      cancelChessAITimer(room);
    }
  }
  bump(room);
  // 触发 AI 走棋
  if (room.mode === 'ai' && room.status === 'playing') scheduleAIChessMove(room);
  return null;
}

/* ------------------------------------------------------------------ */
/* HTTP 工具                                                           */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  let filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      if (!path.extname(rel)) {
        filePath = path.join(PUBLIC_DIR, 'index.html');
        return sendFile(res, filePath, true);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    sendFile(res, filePath, false);
  });
}

function sendFile(res, filePath, isFallback) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(500);
      res.end('Server Error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': isFallback || ext === '.html' ? 'no-cache' : 'public, max-age=300',
      'Content-Length': data.length,
    });
    res.end(data);
  });
}

function publicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.mode === 'ai') continue; // AI 房间不进大厅
    if (room.status === 'over' && Date.now() - room.lastActive > 20 * 60 * 1000) continue;
    // 与房间内保持一致：只统计在线观战者
    let spectators = 0;
    for (const s of room.spectators.values()) if (isOnline(s)) spectators += 1;
    list.push({
      id: room.id,
      name: room.name,
      status: room.status,
      red: room.players.r ? room.players.r.name : null,
      black: room.players.b ? room.players.b.name : null,
      redOnline: isOnline(room.players.r),
      blackOnline: isOnline(room.players.b),
      spectators,
      moveCount: room.moveCount,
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
/* 路由                                                                */
/* ------------------------------------------------------------------ */

async function handleApi(req, res, pathname, query) {
  const url = req.url || '';

  if (pathname === '/api/rooms' && req.method === 'GET') {
    return json(res, 200, { ok: true, rooms: publicRoomList(), serverNow: Date.now() });
  }

  if (pathname === '/api/stats' && req.method === 'GET') {
    const collections = [rooms, gomokuRooms, flychessRooms, banqiRooms];
    const allowed = statsIpRate.consume(clientIp(req));
    const rawVid = String(query.get('vid') || '');
    const vid = allowed && /^[a-zA-Z0-9_-]{6,64}$/.test(rawVid) ? rawVid : '';
    const data = stats.getStats(collections, vid);

    let totalRooms = 0;
    let playing = 0;
    for (const collection of collections) {
      totalRooms += collection.size;
      for (const room of collection.values()) {
        if (room.status === 'playing') playing += 1;
      }
    }

    return json(res, 200, {
      ok: true,
      online: data.online,
      visits: data.visits,
      rooms: totalRooms,
      playing,
      serverNow: Date.now(),
    });
  }

  if (pathname === '/api/rooms' && req.method === 'POST') {
    if (!roomCreateRate.consume(clientIp(req))) return json(res, 429, { ok: false, error: '创建棋室过于频繁，请稍后再试' });
    const body = await readBody(req);
    if (rooms.size >= MAX_ROOMS) return json(res, 503, { ok: false, error: '棋室数量已达上限，请稍后再试' });
    const hostName = cleanName(body.name, '红方棋手');
    const mode = body.mode === 'ai' ? 'ai' : 'multi';
    const aiLevel = ['easy', 'normal', 'hard', 'expert'].includes(body.aiLevel) ? body.aiLevel : 'normal';
    const humanColor = ['r', 'b'].includes(body.humanColor) ? body.humanColor : 'r';
    const room = createRoom(body.roomName, hostName, { mode, aiLevel, humanColor });
    const resp = {
      ok: true,
      roomId: room.id,
      token: room.mode === 'ai' ? room.players[humanColor].token : room.players.r.token,
      state: snapshot(room, room.mode === 'ai' ? room.players[humanColor].token : room.players.r.token),
    };
    return json(res, 200, resp);
  }

  const m = pathname.match(/^\/api\/rooms\/([a-f0-9]{8})\/([a-z]+)$/);
  if (!m) return json(res, 404, { ok: false, error: 'not found' });
  const room = rooms.get(m[1]);
  if (!room) return json(res, 404, { ok: false, error: '棋室不存在或已过期' });

  const sub = m[2];
  const body = req.method === 'POST' ? await readBody(req) : {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { ok: false, error: '参数错误' });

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
    if (!joinRate.consume(clientIp(req))) return json(res, 429, { ok: false, error: '加入棋室过于频繁，请稍后再试' });
    const viewer = typeof body.token === 'string' ? body.token : '';
    let name = cleanName(body.name, '匿名棋友');
    const seat = body.seat;

    // 老成员回归：直接按原身份进入；若改名则释放旧名、分配新名
    const existing = viewer ? roleOf(room, viewer) : null;
    if (existing === 'r' || existing === 'b') {
      const prev = room.players[existing].name;
      if (prev !== name) { releaseName(prev); name = uniqueName(name); }
      room.players[existing].name = name;
      room.players[existing].lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, role: existing, state: snapshot(room, viewer) });
    }
    const wantsPlayerSeat = seat === 'r' || seat === 'b' || seat === 'auto';
    if (existing === 'spec' && !wantsPlayerSeat) {
      const s = room.spectators.get(viewer);
      if (s.name !== name) { releaseName(s.name); name = uniqueName(name); s.name = name; }
      s.lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, role: 'spec', state: snapshot(room, viewer) });
    }

    const finalName = uniqueName(name);
    const wantSeat = seat === 'r' || seat === 'b' ? seat : seat === 'auto' ? 'auto' : 'spec';
    const seatFree = (s) => !room.players[s] || Date.now() - room.players[s].lastSeen > 60000;
    let target = null;
    if (wantSeat === 'r' || wantSeat === 'b') {
      if (!seatFree(wantSeat)) { releaseName(finalName); return json(res, 409, { ok: false, error: '该座位已被占用' }); }
      if (room.players[wantSeat]) {
        const out = room.players[wantSeat].name;
        pushChat(room, 'sys', '系统', `${out} 离线超时，座位由 ${finalName} 接替`);
        releaseName(out);
      }
      target = wantSeat;
    } else if (wantSeat === 'auto') {
      if (!room.players.r) target = 'r';
      else if (!room.players.b) target = 'b';
      else if (seatFree('r')) { target = 'r'; if (room.players.r) { releaseName(room.players.r.name); pushChat(room,'sys','系统',`${room.players.r.name} 离线超时，座位由 ${finalName} 接替`); } }
      else if (seatFree('b')) { target = 'b'; if (room.players.b) { releaseName(room.players.b.name); pushChat(room,'sys','系统',`${room.players.b.name} 离线超时，座位由 ${finalName} 接替`); } }
      else target = 'spec';
    } else {
      target = 'spec';
    }

    const newToken = viewer || token();
    if (target === 'spec') {
      const alreadySpectating = room.spectators.has(newToken);
      if (alreadySpectating) {
        releaseName(finalName);
        room.spectators.get(newToken).lastSeen = Date.now();
      } else {
        if (room.spectators.size >= MAX_SPECTATORS) {
          releaseName(finalName);
          return json(res, 503, { ok: false, error: '观战人数已满，请稍后再试' });
        }
        room.spectators.set(newToken, { name: finalName, lastSeen: Date.now() });
        pushChat(room, 'sys', '系统', `${finalName} 进入观战`);
      }
    } else if (existing === 'spec') {
      releaseName(finalName);
      const prev = room.spectators.get(viewer);
      room.spectators.delete(viewer);
      room.players[target] = { token: newToken, name: prev.name, lastSeen: Date.now() };
      pushChat(room, 'sys', '系统', `${prev.name} 执${target === 'r' ? '红' : '黑'}入座`);
    } else {
      room.players[target] = { token: newToken, name: finalName, lastSeen: Date.now() };
      pushChat(room, 'sys', '系统', `${finalName} 执${target === 'r' ? '红' : '黑'}入座`);
    }
    if (target !== 'spec' && room.players.r && room.players.b) {
      if (room.status === 'waiting' || room.status === 'over') {
        resetGame(room);
      }
    }
    bump(room);
    return json(res, 200, { ok: true, token: newToken, role: target, state: snapshot(room, newToken) });
  }

  if (sub === 'move' && req.method === 'POST') {
    const viewer = String(body.token || '');
    touch(room, viewer);
    const color = roleOf(room, viewer);
    if (color !== 'r' && color !== 'b') return json(res, 403, { ok: false, error: '观战者不能走棋' });
    const from = Array.isArray(body.from) ? body.from.map(Number) : null;
    const to = Array.isArray(body.to) ? body.to.map(Number) : null;
    if (!from || !to) return json(res, 400, { ok: false, error: '参数错误' });
    const err = applyMove(room, color, from, to);
    if (err) return json(res, 400, { ok: false, error: err });
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'chat' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const role = roleOf(room, viewer);
    if (!role) return json(res, 403, { ok: false, error: '请先加入棋室' });
    const text = typeof body.text === 'string' ? body.text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '';
    if (!text) return json(res, 400, { ok: false, error: '消息为空' });
    if (!chatIpRate.consume(clientIp(req))) return json(res, 429, { ok: false, error: '消息发送过于频繁，请稍后再试' });
    const now = Date.now();
    const last = room.chatRate.get(viewer) || 0;
    if (now - last < 700) return json(res, 429, { ok: false, error: '发送太快啦' });
    room.chatRate.set(viewer, now);
    const name = role === 'r' ? room.players.r.name : role === 'b' ? room.players.b.name : room.spectators.get(viewer).name;
    pushChat(room, role, name, text);
    bump(room);
    return json(res, 200, { ok: true });
  }

  if (sub === 'resign' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const color = roleOf(room, viewer);
    if (color !== 'r' && color !== 'b') return json(res, 403, { ok: false, error: '观战者不能认输' });
    if (room.status !== 'playing') return json(res, 400, { ok: false, error: '当前没有进行中的对局' });
    room.status = 'over';
    room.winner = other(color);
    room.endReason = 'resign';
    room.undoRequest = null;
    pushChat(room, 'sys', '系统', `${room.players[color].name} 认输，${room.players[other(color)].name} 获胜`);
    bump(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'rematch' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const color = roleOf(room, viewer);
    if (color !== 'r' && color !== 'b') return json(res, 403, { ok: false, error: '观战者不能发起重开' });
    if (room.status !== 'over') return json(res, 400, { ok: false, error: '对局结束后才能重新开始' });
    if (!room.rematch.includes(color)) room.rematch.push(color);
    if (room.mode === 'ai' || !(room.players.r && room.players.b)) {
      // 人机对战由电脑默认同意，单方点击即可重开；空座棋室同样直接重开
      resetGame(room);
      pushChat(room, 'sys', '系统', room.mode === 'ai' ? '新的一局开始' : '已重置棋盘，等待对手入座');
    } else if (room.rematch.length >= 2) {
      resetGame(room);
      pushChat(room, 'sys', '系统', '双方已就绪，新的一局开始');
    }
    bump(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'undo' && req.method === 'POST') {
    const viewer = String(body.token || '');
    touch(room, viewer);
    const color = roleOf(room, viewer);
    if (color !== 'r' && color !== 'b') return json(res, 403, { ok: false, error: '观战者不能悔棋' });
    if (room.status !== 'playing') return json(res, 400, { ok: false, error: '当前没有进行中的对局' });
    const action = body.action === 'accept' || body.action === 'reject' ? body.action : 'request';

    if (action === 'request') {
      if ((room.undoUsed[color] || 0) >= UNDO_LIMIT) {
        return json(res, 400, { ok: false, error: '本局悔棋次数已用完' });
      }
      if (room.mode === 'ai') {
        const err = undoFor(room, color);
        if (err) return json(res, 400, { ok: false, error: err });
        pushChat(room, 'sys', '系统', `${room.players[color].name} 悔棋，回退一手`);
        bump(room);
        return json(res, 200, { ok: true, state: snapshot(room, viewer) });
      }
      if (room.undoRequest) return json(res, 409, { ok: false, error: '已有待处理的悔棋请求' });
      if (!room.undoStack.some((entry) => entry.turn === color)) {
        return json(res, 400, { ok: false, error: '你还没有走过棋，无法悔棋' });
      }
      const now = Date.now();
      room.undoRequest = { by: color, at: now, deadline: now + UNDO_WAIT_MS };
      pushChat(room, 'sys', '系统', `${room.players[color].name} 请求悔棋，等待对方同意`);
      bump(room);
      return json(res, 200, { ok: true, state: snapshot(room, viewer) });
    }

    const pending = room.undoRequest;
    if (!pending) return json(res, 400, { ok: false, error: '没有待处理的悔棋请求' });
    if (pending.by === color) return json(res, 400, { ok: false, error: '不能处理自己发起的悔棋请求' });
    if (Date.now() > pending.deadline) {
      room.undoRequest = null;
      bump(room);
      return json(res, 400, { ok: false, error: '悔棋请求已超时' });
    }
    if (action === 'reject') {
      room.undoRequest = null;
      pushChat(room, 'sys', '系统', `${room.players[color].name} 拒绝了悔棋请求`);
      bump(room);
      return json(res, 200, { ok: true, state: snapshot(room, viewer) });
    }
    const err = undoFor(room, pending.by);
    if (err) return json(res, 400, { ok: false, error: err });
    pushChat(room, 'sys', '系统', `${room.players[color].name} 同意悔棋，回退到上一手`);
    bump(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'delete' && req.method === 'POST') {
    const viewer = String(body.token || '');
    if (!room.hostToken || room.hostToken !== viewer) {
      return json(res, 403, { ok: false, error: '只有创建者可以删除棋室' });
    }
    if (room.status === 'playing' && room.mode !== 'ai') {
      return json(res, 409, { ok: false, error: '对局进行中，无法删除' });
    }
    pushChat(room, 'sys', '系统', '创建者已解散棋室');
    bump(room);
    releaseRoomNames(room);
    rooms.delete(room.id);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { ok: false, error: 'not found' });
}

const server = http.createServer((req, res) => {
  try {
    const parsed = new URL(req.url || '/', 'http://' + (req.headers.host || 'localhost'));
    let pathname = '/';
    try {
      pathname = decodeURIComponent(parsed.pathname);
    } catch (e) {
      pathname = parsed.pathname;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }

    if (pathname.startsWith('/api/gomoku/')) {
      handleGomokuApi(req, res, pathname, parsed.searchParams).catch((err) => {
        if (!res.headersSent) json(res, 400, { ok: false, error: err.message || 'bad request' });
        else res.end();
      });
      return;
    }

    if (pathname.startsWith('/api/flychess/')) {
      handleFlyChessApi(req, res, pathname, parsed.searchParams).catch((err) => {
        if (!res.headersSent) json(res, 400, { ok: false, error: err.message || 'bad request' });
        else res.end();
      });
      return;
    }

    if (pathname.startsWith('/api/banqi/')) {
      handleBanqiApi(req, res, pathname, parsed.searchParams).catch((err) => {
        if (!res.headersSent) json(res, 400, { ok: false, error: err.message || 'bad request' });
        else res.end();
      });
      return;
    }

    if (pathname.startsWith('/api/')) {
      handleApi(req, res, pathname, parsed.searchParams).catch((err) => {
        if (!res.headersSent) json(res, 400, { ok: false, error: err.message || 'bad request' });
        else res.end();
      });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }
    serveStatic(req, res, pathname);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Server Error');
    } else {
      res.end();
    }
  }
});

/* ------------------------------------------------------------------ */
/* 定时任务：超时判负、在线状态、房间回收                              */
/* ------------------------------------------------------------------ */

let maintenanceTimer = null;

function startMaintenance() {
  if (maintenanceTimer) return;
  maintenanceTimer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.status === 'playing' && now - room.turnStartedAt > MOVE_LIMIT_MS) {
        const loser = room.turn;
        const winner = other(loser);
        room.status = 'over';
        room.winner = winner;
        room.endReason = 'timeout';
        pushChat(room, 'sys', '系统', `${room.players[loser] ? room.players[loser].name : loser} 超时，${room.players[winner] ? room.players[winner].name : winner} 获胜`);
        bump(room);
      }
      if (now - room.lastActive > ROOM_TTL_MS) {
        longPoll.clearRoom(room.id);
        releaseRoomNames(room);
        rooms.delete(room.id);
      }
    }
    for (const room of rooms.values()) {
      for (const [t, s] of room.spectators) {
        if (now - s.lastSeen > 10 * 60 * 1000) {
          room.spectators.delete(t);
          releaseName(s.name); // 清理离席观战者时归还昵称，避免名字被永久占用
        }
      }
      for (const [t, ts] of room.chatRate) {
        if (now - ts > 60 * 1000) room.chatRate.delete(t);
      }
    }
  }, 1000);
}

function stopMaintenance() {
  if (!maintenanceTimer) return;
  clearInterval(maintenanceTimer);
  maintenanceTimer = null;
}

function startServer(port = PORT, host = '0.0.0.0') {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      stats.loadStats();
      startMaintenance();
      startGomokuMaintenance();
      startFlyChessMaintenance();
      startBanqiMaintenance();
      if (require.main === module) {
        console.log('chess-arena listening on ' + host + ':' + server.address().port);
      }
      resolve(server);
    });
  });
}

async function stopServer() {
  stats.flushStats();
  stopMaintenance();
  stopGomokuMaintenance();
  stopFlyChessMaintenance();
  stopBanqiMaintenance();
  longPoll.close();
  if (!server.listening) return;
  await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = {
  server,
  startServer,
  stopServer,
  rooms,
  newBoard,
  cloneBoard,
  genMoves,
  legalMovesFrom,
  legalMoveMap,
  positionKey,
  createRoom,
  resetGame,
  applyMove,
  undoFor,
};

'use strict';

/**
 * 五子棋 —— 多人实时对弈 / 观战 / 弹幕
 * 与象棋共用同一个 Node.js 进程，但房间与棋局状态完全独立。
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
const aiGomoku = require('./ai-gomoku');

const SIZE = 15;
const MOVE_LIMIT_MS = 60 * 1000;         // 每步思考时间
const LONGPOLL_MS = 8000;                // 长轮询最长挂起
const PRESENCE_MS = 25 * 1000;           // 在线判定窗口
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;  // 活跃房间保留
const MAX_ROOMS = 300;
const MAX_CHAT = 60;
const MAX_MOVES = 400;
const MAX_SPECTATORS = 50;
const UNDO_LIMIT = 3;                   // 每人每局悔棋次数
const MAX_UNDO = 200;                   // 快照上限
const UNDO_WAIT_MS = 30 * 1000;         // 多人悔棋请求有效期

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

function newBoard() {
  return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
}

function other(color) {
  return color === 'b' ? 'w' : 'b';
}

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
  const names = [];
  if (room.players.b) names.push(room.players.b.name);
  if (room.players.w) names.push(room.players.w.name);
  for (const s of room.spectators.values()) names.push(s.name);
  for (const n of names) releaseName(n);
}

/** 坐标记法：列 A-O，行 15-1（左上为 A15） */
function coordName(x, y) {
  return String.fromCharCode(65 + x) + (SIZE - y);
}

function createRoom(name, hostName, opts = {}) {
  const id = rid();
  const finalHostName = uniqueName(hostName);
  const mode = opts.mode === 'ai' ? 'ai' : 'multi';
  const aiLevel = opts.aiLevel || 'normal';
  const humanColor = opts.humanColor || 'b';
  const aiColor = mode === 'ai' ? other(humanColor) : null;

  const room = {
    id,
    name: cleanName(name, '无名棋室'),
    createdAt: Date.now(),
    lastActive: Date.now(),
    board: newBoard(),
    turn: 'b',
    status: 'waiting', // waiting | playing | over
    winner: null,
    endReason: '',
    winLine: null,
    players: {
      b: { token: token(), name: finalHostName, lastSeen: Date.now(), isAI: false },
      w: null,
    },
    spectators: new Map(),
    chat: [],
    chatSeq: 0,      // 聊天消息 id 单调递增，保证同一次请求内的多条系统消息不重号
    chatRate: new Map(),
    moves: [],
    moveCount: 0,
    lastMove: null,
    turnStartedAt: Date.now(),
    rematch: [],
    seq: 1,
    undoStack: [],
    undoUsed: { b: 0, w: 0 },
    undoRequest: null,
    mode,           // 'multi' | 'ai'
    aiLevel,
    aiTimer: null,
  };

  if (mode === 'ai') {
    // 人类玩家默认在 b，若 humanColor='w' 则换到 w
    if (humanColor === 'w') {
      room.players.w = room.players.b;
      room.players.b = null;
    }
    const aiNames = { b: '电脑·黑子', w: '电脑·白子' };
    room.players[aiColor] = { token: null, name: aiNames[aiColor], isAI: true, lastSeen: Date.now() };
    // AI 模式直接进入对局
    room.status = 'playing';
    // 如果 AI 先手（humanColor='w'），等一会让 AI 落子
    if (room.turn === aiColor) scheduleAIMove(room);
  }

  room.hostToken = mode === 'ai'
    ? (room.players[humanColor] ? room.players[humanColor].token : null)
    : (room.players.b ? room.players.b.token : null);

  rooms.set(id, room);
  return room;
}

function other(color) {
  return color === 'b' ? 'w' : 'b';
}

/** AI 自动走棋调度 */
function scheduleAIMove(room) {
  if (room.mode !== 'ai') return;
  if (room.status !== 'playing') return;
  if (!room.players[room.turn]?.isAI) return;

  // 取消已有的定时
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }

  const thinkMsMap = { easy: 500, normal: 1000, hard: 1500, expert: 2500 };
  const thinkMs = thinkMsMap[room.aiLevel] ?? 1000;
  room.aiTimer = setTimeout(() => {
    room.aiTimer = null;
    if (room.status !== 'playing') return;
    if (!room.players[room.turn]?.isAI) return;
    const move = aiGomoku.chooseMove(room.board, room.turn, room.aiLevel);
    if (!move) return;
    const err = applyMove(room, room.turn, move[0], move[1]);
    if (!err && room.mode === 'ai' && room.status === 'playing') {
      scheduleAIMove(room); // 继续走下一步
    }
  }, thinkMs);
}

function cancelAITimer(room) {
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }
}

function touch(room, viewerToken) {
  const now = Date.now();
  if (room.players.b && room.players.b.token === viewerToken) room.players.b.lastSeen = now;
  if (room.players.w && room.players.w.token === viewerToken) room.players.w.lastSeen = now;
  const spec = room.spectators.get(viewerToken);
  if (spec) spec.lastSeen = now;
}

function isOnline(member) {
  return !!member && Date.now() - member.lastSeen < PRESENCE_MS;
}

/** 只统计在线观战者，与棋室内的观战列表保持一致 */
function onlineSpectatorCount(room) {
  let n = 0;
  for (const s of room.spectators.values()) if (isOnline(s)) n += 1;
  return n;
}

function roleOf(room, viewerToken) {
  if (room.players.b && room.players.b.token === viewerToken) return 'b';
  if (room.players.w && room.players.w.token === viewerToken) return 'w';
  if (room.spectators.has(viewerToken)) return 'spec';
  return null;
}

function timeLeft(room) {
  if (room.status !== 'playing') return MOVE_LIMIT_MS;
  return Math.max(0, MOVE_LIMIT_MS - (Date.now() - room.turnStartedAt));
}

function snapshot(room, viewerToken) {
  const myColor = roleOf(room, viewerToken) || 'spec';
  if (room.undoRequest
    && (room.status !== 'playing' || Date.now() > room.undoRequest.deadline)) room.undoRequest = null;
  const isPlayer = myColor === 'b' || myColor === 'w';
  const undoRemaining = isPlayer ? Math.max(0, UNDO_LIMIT - (room.undoUsed[myColor] || 0)) : 0;
  const hasMyMove = isPlayer && room.undoStack.some((entry) => entry.turn === myColor);
  const undoRequest = room.undoRequest;

  const specNames = [];
  for (const s of room.spectators.values()) if (isOnline(s)) specNames.push(s.name);

  const histStart = Math.max(0, room.moves.length - 200);
  const history = [];
  for (let i = histStart; i < room.moves.length; i++) {
    history.push({ n: i + 1, color: room.moves[i].color, text: room.moves[i].not || '' });
  }

  return {
    seq: room.seq,
    id: room.id,
    name: room.name,
    status: room.status,
    turn: room.turn,
    winner: room.winner,
    endReason: room.endReason,
    winLine: room.winLine,
    board: room.board.map((row) => row.slice()),
    lastMove: room.lastMove,
    history,
    moveCount: room.moveCount,
    mode: room.mode,
    aiLevel: room.aiLevel,
    players: {
      b: room.players.b
        ? { name: room.players.b.name, online: isOnline(room.players.b), isAI: !!room.players.b.isAI }
        : null,
      w: room.players.w
        ? { name: room.players.w.name, online: isOnline(room.players.w), isAI: !!room.players.w.isAI }
        : null,
    },
    spectatorsCount: specNames.length,
    spectators: specNames.slice(0, 8),
    timeLeft: timeLeft(room),
    limit: MOVE_LIMIT_MS,
    chat: room.chat.slice(-40),
    rematch: room.rematch.slice(),
    myColor,
    canDelete: !!viewerToken && viewerToken === room.hostToken
      && (room.status !== 'playing' || room.mode === 'ai'),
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
  room.chatSeq += 1;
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
  room.turn = 'b';
  if (room.mode === 'ai') {
    room.status = 'playing';
    cancelAITimer(room);
  } else {
    room.status = room.players.w ? 'playing' : 'waiting';
  }
  room.winner = null;
  room.endReason = '';
  room.winLine = null;
  room.moves = [];
  room.moveCount = 0;
  room.lastMove = null;
  room.turnStartedAt = Date.now();
  room.rematch = [];
  room.undoStack = [];
  room.undoUsed = { b: 0, w: 0 };
  room.undoRequest = null;
  if (room.mode === 'ai' && room.players[room.turn]?.isAI) scheduleAIMove(room);
}

/** 从最新一手出发，检查四个方向上是否有连续五子，返回获胜连线 */
function findWin(board, x, y, color) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [dx, dy] of dirs) {
    const positive = [];
    const negative = [];
    for (const sign of [1, -1]) {
      const cells = sign === 1 ? positive : negative;
      let cx = x + dx * sign;
      let cy = y + dy * sign;
      while (cx >= 0 && cx < SIZE && cy >= 0 && cy < SIZE && board[cy][cx] === color) {
        cells.push([cx, cy]);
        cx += dx * sign;
        cy += dy * sign;
      }
    }
    if (positive.length + negative.length + 1 >= 5) {
      return negative.reverse().concat([[x, y]], positive);
    }
  }
  return null;
}

/** 落子前压入完整局面快照，供悔棋回退 */
function pushUndoSnapshot(room) {
  room.undoStack.push({
    board: room.board.map((row) => row.slice()),
    turn: room.turn,
    lastMove: room.lastMove,
    moveCount: room.moveCount,
    status: room.status,
    winner: room.winner,
    endReason: room.endReason,
    winLine: room.winLine,
    turnStartedAt: room.turnStartedAt,
  });
  if (room.undoStack.length > MAX_UNDO) room.undoStack.shift();
}

/** 悔棋：回退到该方最近一手之前，必要时连同对手应手一并撤销 */
function undoFor(room, color) {
  let idx = -1;
  for (let i = room.undoStack.length - 1; i >= 0; i -= 1) {
    if (room.undoStack[i].turn === color) { idx = i; break; }
  }
  if (idx < 0) return '你还没有落过子，无法悔棋';

  const removed = room.undoStack.length - idx;
  const snap = room.undoStack[idx];
  room.board = snap.board;
  if (removed > 0) room.moves.splice(Math.max(0, room.moves.length - removed), removed);
  room.moveCount = snap.moveCount;
  room.turn = snap.turn;
  room.lastMove = snap.lastMove;
  room.status = 'playing';
  room.winner = null;
  room.endReason = '';
  room.winLine = null;
  room.undoStack.length = idx;
  room.undoUsed[color] = (room.undoUsed[color] || 0) + 1;
  room.undoRequest = null;
  room.turnStartedAt = Date.now();
  cancelAITimer(room);
  return null;
}

function applyMove(room, color, x, y) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  if (room.turn !== color) return '还没轮到你落子';
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= SIZE || y < 0 || y >= SIZE) {
    return '坐标不合法';
  }
  if (room.board[y][x]) return '这里已经有棋子了';

  pushUndoSnapshot(room);
  room.undoRequest = null;

  room.board[y][x] = color;
  const notation = coordName(x, y);
  room.moves.push({ x, y, color, not: notation });
  if (room.moves.length > MAX_MOVES) room.moves.shift();
  room.moveCount += 1;
  room.lastMove = { x, y, color, text: notation };

  const winLine = findWin(room.board, x, y, color);
  if (winLine) {
    room.status = 'over';
    room.winner = color;
    room.endReason = 'five';
    room.winLine = winLine;
    cancelAITimer(room);
  } else if (room.moveCount >= SIZE * SIZE) {
    room.status = 'over';
    room.winner = null;
    room.endReason = 'draw';
    cancelAITimer(room);
  } else {
    room.turn = other(color);
    room.turnStartedAt = Date.now();
    if (room.mode === 'ai') scheduleAIMove(room);
  }

  bump(room);
  return null;
}

function publicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.mode === 'ai') continue; // AI 房间不进大厅
    if (room.status === 'over' && Date.now() - room.lastActive > 20 * 60 * 1000) continue;
    list.push({
      id: room.id,
      name: room.name,
      status: room.status,
      black: room.players.b ? room.players.b.name : null,
      white: room.players.w ? room.players.w.name : null,
      blackOnline: isOnline(room.players.b),
      whiteOnline: isOnline(room.players.w),
      spectators: onlineSpectatorCount(room),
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
/* HTTP 工具与路由                                                     */
/* ------------------------------------------------------------------ */

async function handleGomokuApi(req, res, pathname, query) {
  if (pathname === '/api/gomoku/rooms' && req.method === 'GET') {
    return json(res, 200, { ok: true, rooms: publicRoomList(), serverNow: Date.now() });
  }

  if (pathname === '/api/gomoku/rooms' && req.method === 'POST') {
    if (!roomCreateRate.consume(clientIp(req))) return json(res, 429, { ok: false, error: '创建棋室过于频繁，请稍后再试' });
    if (rooms.size >= MAX_ROOMS) return json(res, 503, { ok: false, error: '棋室数量已达上限，请稍后再试' });
    const body = await readBody(req);
    const hostName = cleanName(body.name, '黑方棋手');
    const mode = body.mode === 'ai' ? 'ai' : 'multi';
    const aiLevel = ['easy', 'normal', 'hard', 'expert'].includes(body.aiLevel) ? body.aiLevel : 'normal';
    const humanColor = ['b', 'w'].includes(body.humanColor) ? body.humanColor : 'b';
    const room = createRoom(body.roomName, hostName, { mode, aiLevel, humanColor });
    const resp = {
      ok: true,
      roomId: room.id,
      token: room.mode === 'ai' ? room.players[humanColor].token : room.players.b.token,
      state: snapshot(room, room.mode === 'ai' ? room.players[humanColor].token : room.players.b.token),
    };
    return json(res, 200, resp);
  }

  const m = pathname.match(/^\/api\/gomoku\/rooms\/([a-f0-9]{8})\/([a-z]+)$/);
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

    const existing = viewer ? roleOf(room, viewer) : null;
    if (existing === 'b' || existing === 'w') {
      const prev = room.players[existing].name;
      if (prev !== name) { releaseName(prev); name = uniqueName(name); }
      room.players[existing].name = name;
      room.players[existing].lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, role: existing, state: snapshot(room, viewer) });
    }
    const wantsPlayerSeat = seat === 'b' || seat === 'w' || seat === 'auto';
    if (existing === 'spec' && !wantsPlayerSeat) {
      const s = room.spectators.get(viewer);
      if (s.name !== name) { releaseName(s.name); name = uniqueName(name); s.name = name; }
      s.lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, role: 'spec', state: snapshot(room, viewer) });
    }

    const finalName = uniqueName(name);
    const wantSeat = seat === 'b' || seat === 'w' ? seat : seat === 'auto' ? 'auto' : 'spec';
    // 座位可接替的条件：空座，或座位上的人已经离线超过 60 秒；电脑座位永远不可接替
    const seatFree = (s) => {
      const holder = room.players[s];
      return !holder || (!holder.isAI && Date.now() - holder.lastSeen > 60000);
    };
    let target = null;
    if (wantSeat === 'b' || wantSeat === 'w') {
      if (room.players[wantSeat] && room.players[wantSeat].isAI) {
        releaseName(finalName);
        return json(res, 409, { ok: false, error: '该座位由电脑控制，无法入座' });
      }
      if (!seatFree(wantSeat)) { releaseName(finalName); return json(res, 409, { ok: false, error: '该座位已被占用' }); }
      if (room.players[wantSeat]) {
        const out = room.players[wantSeat].name;
        pushChat(room, 'sys', '系统', `${out} 离线超时，座位由 ${finalName} 接替`);
        releaseName(out);
      }
      target = wantSeat;
    } else if (wantSeat === 'auto') {
      if (!room.players.b) target = 'b';
      else if (!room.players.w) target = 'w';
      else if (seatFree('b')) { target = 'b'; if (room.players.b) { releaseName(room.players.b.name); pushChat(room,'sys','系统',`${room.players.b.name} 离线超时，座位由 ${finalName} 接替`); } }
      else if (seatFree('w')) { target = 'w'; if (room.players.w) { releaseName(room.players.w.name); pushChat(room,'sys','系统',`${room.players.w.name} 离线超时，座位由 ${finalName} 接替`); } }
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
      pushChat(room, 'sys', '系统', `${prev.name} 执${target === 'b' ? '黑' : '白'}入座`);
    } else {
      room.players[target] = { token: newToken, name: finalName, lastSeen: Date.now() };
      pushChat(room, 'sys', '系统', `${finalName} 执${target === 'b' ? '黑' : '白'}入座`);
    }
    if (target !== 'spec' && room.players.b && room.players.w) {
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
    if (color !== 'b' && color !== 'w') return json(res, 403, { ok: false, error: '观战者不能落子' });
    const err = applyMove(room, color, Number(body.x), Number(body.y));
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
    const name = role === 'b' ? room.players.b.name : role === 'w' ? room.players.w.name : room.spectators.get(viewer).name;
    pushChat(room, role, name, text);
    bump(room);
    return json(res, 200, { ok: true });
  }

  if (sub === 'resign' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const color = roleOf(room, viewer);
    if (color !== 'b' && color !== 'w') return json(res, 403, { ok: false, error: '观战者不能认输' });
    if (room.status !== 'playing') return json(res, 400, { ok: false, error: '当前没有进行中的对局' });
    const winner = other(color);
    room.status = 'over';
    room.winner = winner;
    room.endReason = 'resign';
    room.winLine = null;
    room.undoRequest = null;
    pushChat(room, 'sys', '系统', `${room.players[color].name} 认输，${room.players[winner].name} 获胜`);
    bump(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'rematch' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const color = roleOf(room, viewer);
    if (color !== 'b' && color !== 'w') return json(res, 403, { ok: false, error: '观战者不能发起重开' });
    if (room.status !== 'over') return json(res, 400, { ok: false, error: '对局结束后才能重新开始' });
    if (!room.rematch.includes(color)) room.rematch.push(color);
    if (room.mode === 'ai' || !(room.players.b && room.players.w)) {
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
    if (color !== 'b' && color !== 'w') return json(res, 403, { ok: false, error: '观战者不能悔棋' });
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
        return json(res, 400, { ok: false, error: '你还没有落过子，无法悔棋' });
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
    cancelAITimer(room);
    // 让挂起的长轮询直接收到 404，而不是再拿到一份已解散棋室的快照
    longPoll.clearRoom(room.id);
    releaseRoomNames(room);
    rooms.delete(room.id);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { ok: false, error: 'not found' });
}

/* ------------------------------------------------------------------ */
/* 定时任务：超时判负、房间回收                                        */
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
        room.winLine = null;
        pushChat(room, 'sys', '系统', `${room.players[loser] ? room.players[loser].name : loser} 超时，${room.players[winner] ? room.players[winner].name : winner} 获胜`);
        bump(room);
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
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }
  longPoll.close();
}

module.exports = {
  handleGomokuApi,
  rooms,
  newBoard,
  findWin,
  createRoom,
  applyMove,
  undoFor,
  startMaintenance,
  stopMaintenance,
};

'use strict';

/**
 * 飞行棋 —— 多人实时对战 / 观战 / 弹幕
 * 独立模块，仅共享 room-common.js 的工具函数。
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

const SEATS = ['r', 'b', 'g', 'y'];           // 红、蓝、绿、黄
const SEAT_NAMES = { r: '红方', b: '蓝方', g: '绿方', y: '黄方' };
const NUM_PLANES = 4;                          // 每方 4 架飞机
const TRACK_SIZE = 52;                         // 主轨道 52 格
const HOME_STRETCH = 6;                        // 终点跑道 6 格
const FINISH = TRACK_SIZE + HOME_STRETCH;      // 到达 58 = 获胜
const ROLL_LIMIT_MS = 60 * 1000;               // 每回合 60 秒时限
const OFFLINE_TAKEOVER_MS = 60 * 1000;         // 座位持有人离线超过 60 秒可被接替
const LONGPOLL_MS = 8000;
const PRESENCE_MS = 25 * 1000;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_ROOMS = 300;
const MAX_CHAT = 60;
const MAX_SPECTATORS = 50;

// 跳跃格和连走格：以“自己起点”为 0 的相对位置（主轨道 0-51 内），四个座位完全对称。
// 跳跃格：走到该格可以额外再往前走 4 格
const JUMP_SQUARES = new Set([5, 17, 29, 41]);
// 连走格：走到该格可以再投一次骰子
const DOUBLE_ROLL_SQUARES = new Set([11, 23, 35, 47]);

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
  const names = [];
  for (const s of SEATS) {
    if (room.players[s]) names.push(room.players[s].name);
  }
  for (const s of room.spectators.values()) names.push(s.name);
  for (const n of names) releaseName(n);
}

function newPlanes() {
  const p = {};
  for (const s of SEATS) p[s] = Array(NUM_PLANES).fill(-1); // 全部在基地
  return p;
}

function createRoom(name, hostName, opts = {}) {
  const id = rid();
  const finalHostName = uniqueName(hostName);
  const mode = opts.mode === 'ai' ? 'ai' : 'multi';

  const room = {
    id,
    name: cleanName(name, '无名棋室'),
    createdAt: Date.now(),
    lastActive: Date.now(),
    status: 'waiting', // waiting | playing | over
    mode,              // 'multi' | 'ai'
    winner: null,
    endReason: '',

    turn: 'r',            // 创建者自动拿到红方
    diceValue: null,
    diceRolled: false,
    consecutiveSixes: 0,

    planes: newPlanes(),

    players: {
      r: { token: token(), name: finalHostName, lastSeen: Date.now(), isAI: false },
      b: mode === 'ai' ? { token: null, name: '电脑', lastSeen: Date.now(), isAI: true } : null,
      g: null,
      y: null,
    },
    spectators: new Map(),
    chat: [],
    chatSeq: 0,
    chatRate: new Map(),
    seq: 1,
    hostToken: null,
    turnStartedAt: Date.now(),
    aiTimer: null,
  };
  room.hostToken = room.players.r.token;
  rooms.set(id, room);
  if (mode === 'ai') {
    // 人机对战：红方（创建者）对阵蓝方电脑，创建后直接开局
    resetGame(room);
    room.status = 'playing';
    pushChat(room, 'sys', '系统', '🎮 人机对战开始！你执红方先手。');
  }
  return room;
}

function seatedPlayers(room) {
  return SEATS.filter((s) => !!room.players[s]);
}

function numPlayers(room) {
  return seatedPlayers(room).length;
}

function touch(room, viewerToken) {
  const now = Date.now();
  for (const s of SEATS) {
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

function isAISeat(room, seat) {
  return !!(room.players[seat] && room.players[seat].isAI);
}

function roleOf(room, viewerToken) {
  if (!viewerToken) return null;
  for (const s of SEATS) {
    const p = room.players[s];
    // AI 座位没有 token，任何人都不能冒充它行动
    if (p && !p.isAI && p.token === viewerToken) return s;
  }
  if (room.spectators.has(viewerToken)) return 'spec';
  return null;
}

/** 座位是否可以被新玩家占用：空座，或持有人已离线超时（AI 座位永不可占） */
function seatFree(room, seat) {
  const p = room.players[seat];
  if (!p) return true;
  if (p.isAI) return false;
  return Date.now() - p.lastSeen > OFFLINE_TAKEOVER_MS;
}

/** 把主持人身份交给 fromSeat 之后的下一个在席玩家；没有在席玩家时置空 */
function transferHost(room, fromSeat) {
  const start = SEATS.indexOf(fromSeat);
  for (let k = 1; k <= SEATS.length; k++) {
    const s = SEATS[(start + k) % SEATS.length];
    const p = room.players[s];
    if (p && p.token) { room.hostToken = p.token; return; }
  }
  room.hostToken = null;
}

function onlineSpectators(room) {
  const names = [];
  for (const s of room.spectators.values()) if (isOnline(s)) names.push(s.name);
  return names;
}

function timeLeft(room) {
  if (room.status !== 'playing') return ROLL_LIMIT_MS;
  return Math.max(0, ROLL_LIMIT_MS - (Date.now() - room.turnStartedAt));
}

function pushChat(room, role, name, text) {
  room.chatSeq = (room.chatSeq || 0) + 1;
  room.chat.push({ id: room.chatSeq, role, name, text, at: Date.now() });
  if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT);
}

function resetGame(room) {
  cancelAITimer(room);
  room.planes = newPlanes();
  room.status = 'waiting';
  room.winner = null;
  room.endReason = '';
  // turn 设为第一个入座者
  const seated = seatedPlayers(room);
  room.turn = seated[0] || 'r';
  room.diceValue = null;
  room.diceRolled = false;
  room.consecutiveSixes = 0;
  room.turnStartedAt = Date.now();
}

/* ------------------------------------------------------------------ */
/* 棋规引擎                                                            */
/* ------------------------------------------------------------------ */

/** 获取指定玩家的起点位置（主轨道上的偏移） */
function startOffset(seat) {
  // 红：0，蓝：13，绿：26，黄：39
  const offsets = { r: 0, b: 13, g: 26, y: 39 };
  return offsets[seat];
}

/**
 * 将某玩家的相对轨道位置转为全局主轨道位置（0-51），用于比较格子。
 * pos 为相对自己起点的步数：0=自己的起点格，51=主轨道最后一格。
 */
function toGlobalTrack(seat, pos) {
  if (pos < 0 || pos >= TRACK_SIZE) return -1;
  return (startOffset(seat) + pos) % TRACK_SIZE;
}

/**
 * 计算一架飞机移动后的结果（纯函数，不修改棋盘）。
 * pos: -1=基地, -2=已移除（认输/退出）, 0-51=主轨道（相对自己起点的步数）,
 *      52-57=终点跑道, 58=终点。
 * 返回 { newPos, tookOff, jumped, captures:[{seat,index}] } 或 null（无法移动）。
 */
function planMove(room, seat, planeIndex, dice) {
  const pos = room.planes[seat][planeIndex];

  // 不在棋盘上：只有真正在基地 (-1) 的飞机投 6 才能起飞；已移除 (-2) 的永远不能动
  if (pos < 0) {
    if (pos !== -1 || dice !== 6) return null;
    return { newPos: 0, tookOff: true, jumped: 0, captures: [] };
  }

  // 已经到达终点
  if (pos >= FINISH) return null;

  let newPos = pos + dice;
  if (newPos > FINISH) return null;

  // 跳跃格（相对位置，四个座位对称）
  let jumped = 0;
  if (newPos < TRACK_SIZE && JUMP_SQUARES.has(newPos)) {
    newPos += 4;
    jumped = 4;
    if (newPos > FINISH) return null;
  }

  // 吃子：比较全局轨道位置
  const captures = [];
  if (newPos < TRACK_SIZE) {
    const globalTarget = toGlobalTrack(seat, newPos);
    for (const s of SEATS) {
      if (s === seat) continue;
      for (let i = 0; i < NUM_PLANES; i++) {
        const epos = room.planes[s][i];
        if (epos < 0 || epos >= TRACK_SIZE) continue;
        if (toGlobalTrack(s, epos) === globalTarget) captures.push({ seat: s, index: i });
      }
    }
  }

  return { newPos, tookOff: false, jumped, captures };
}

/** 检查骰子投出后，有哪些飞机可以移动（与 planMove 完全一致） */
function movablePlanes(room, seat, dice) {
  const out = [];
  for (let i = 0; i < NUM_PLANES; i++) {
    if (planMove(room, seat, i, dice)) out.push(i);
  }
  return out;
}

function allAtFinish(room, seat) {
  for (let i = 0; i < NUM_PLANES; i++) {
    // 基地 (-1) 与已移除 (-2) 都算未完成
    if (room.planes[seat][i] < FINISH) return false;
  }
  return true;
}

/** 按座位顺序（红→蓝→绿→黄）找到 current 之后的下一个在席座位 */
function nextSeatedSeat(room, current) {
  const start = SEATS.indexOf(current);
  for (let k = 1; k <= SEATS.length; k++) {
    const s = SEATS[(start + k) % SEATS.length];
    if (room.players[s]) return s;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* API：投骰子 + 移动                                                   */
/* ------------------------------------------------------------------ */

function rollDice(room, token) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  const seat = roleOf(room, token);
  if (!SEATS.includes(seat)) return '只有在席玩家可以投骰子';
  return rollDiceForSeat(room, seat);
}

function rollDiceForSeat(room, seat) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  if (!SEATS.includes(seat) || !room.players[seat]) return '只有在席玩家可以投骰子';
  if (room.turn !== seat) return '还没轮到你';
  if (room.diceRolled) return '本回合已经投过骰子了';

  const dice = 1 + Math.floor(Math.random() * 6);
  room.diceValue = dice;
  room.diceRolled = true;
  room.turnStartedAt = Date.now();

  if (dice === 6) {
    room.consecutiveSixes++;
    // 连续 3 个 6 → 己方全部飞机回基地，跳过本回合
    if (room.consecutiveSixes >= 3) {
      for (let i = 0; i < NUM_PLANES; i++) room.planes[seat][i] = -1;
      pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 连续 3 个 6！所有飞机回基地！`);
      room.consecutiveSixes = 0;
      advanceTurn(room, seat, false);
      bump(room);
      scheduleFlyAI(room);
      return null;
    }
  } else {
    room.consecutiveSixes = 0;
  }

  // 检查是否有可移动的飞机
  const movables = movablePlanes(room, seat, dice);
  if (movables.length === 0) {
    pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 投出 ${dice}，但没有飞机可走，跳过`);
    // 投 6 但没飞机可走也要跳过
    advanceTurn(room, seat, false);
  }
  bump(room);
  scheduleFlyAI(room);
  return null;
}

function applyMove(room, token, planeIndex) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  const seat = roleOf(room, token);
  if (!SEATS.includes(seat)) return '只有在席玩家可以移动';
  return applyMoveForSeat(room, seat, planeIndex);
}

function applyMoveForSeat(room, seat, planeIndex) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  if (!SEATS.includes(seat) || !room.players[seat]) return '只有在席玩家可以移动';
  if (room.turn !== seat) return '还没轮到你';
  if (!room.diceRolled) return '请先投骰子';
  if (!Number.isInteger(planeIndex) || planeIndex < 0 || planeIndex >= NUM_PLANES) {
    return '飞机编号不合法';
  }

  const dice = room.diceValue;
  const movables = movablePlanes(room, seat, dice);
  if (!movables.includes(planeIndex)) return '这架飞机现在不能动';

  const result = planMove(room, seat, planeIndex, dice);
  if (!result) return '这架飞机无法移动';

  // 执行移动 + 吃子
  room.planes[seat][planeIndex] = result.newPos;
  for (const c of result.captures) room.planes[c.seat][c.index] = -1;

  // 日志 + 聊天
  let msg = `${SEAT_NAMES[seat]} 移动飞机 #${planeIndex + 1}`;
  if (result.tookOff) msg += '（起飞）';
  if (result.jumped > 0) msg += `（跳跃 +${result.jumped}）`;
  if (result.captures.length > 0) msg += `，吃掉 ${result.captures.length} 架！`;
  pushChat(room, seat, SEAT_NAMES[seat], msg);

  // 胜利判定
  if (allAtFinish(room, seat)) {
    cancelAITimer(room);
    room.status = 'over';
    room.winner = seat;
    room.endReason = 'all-finished';
    room.consecutiveSixes = 0;
    pushChat(room, 'sys', '系统', `🎉 ${SEAT_NAMES[seat]} 率先到达终点，获得胜利！`);
    bump(room);
    return null;
  }

  // 特殊格子效果：连走（相对位置，四个座位对称）
  let extraRoll = false;
  if (result.newPos < TRACK_SIZE && DOUBLE_ROLL_SQUARES.has(result.newPos)) {
    pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 到达连走格，可以再投一次骰子！`);
    extraRoll = true;
  }

  // 投出 6 也可以再投
  if (dice === 6) extraRoll = true;

  advanceTurn(room, seat, extraRoll);
  bump(room);
  scheduleFlyAI(room);
  return null;
}

function advanceTurn(room, seat, extraRoll) {
  room.diceRolled = false;
  room.diceValue = null;
  if (!extraRoll) {
    const next = nextSeatedSeat(room, seat);
    room.turn = next;
    // 连续 6 的计数只属于当前座位，换人（或无人可轮）时必须清零
    if (next !== seat) room.consecutiveSixes = 0;
  }
  room.turnStartedAt = Date.now();
}

/* ------------------------------------------------------------------ */
/* 人机对战 AI                                                         */
/* ------------------------------------------------------------------ */

const AI_ROLL_MS = 600;
const AI_MOVE_MS = 500;
const AI_JITTER_MS = 400;

function cancelAITimer(room) {
  if (room.aiTimer) {
    clearTimeout(room.aiTimer);
    room.aiTimer = null;
  }
}

function isAITurn(room) {
  return room.mode === 'ai' && room.status === 'playing' && isAISeat(room, room.turn);
}

function scheduleFlyAI(room) {
  if (!isAITurn(room)) return;
  cancelAITimer(room);
  const delay = (room.diceRolled ? AI_MOVE_MS : AI_ROLL_MS) + Math.floor(Math.random() * AI_JITTER_MS);
  room.aiTimer = setTimeout(() => {
    room.aiTimer = null;
    if (!isAITurn(room)) return;
    runFlyAIStep(room);
  }, delay);
  if (typeof room.aiTimer.unref === 'function') room.aiTimer.unref();
}

/** 评估电脑选择哪架飞机移动 */
function chooseAIPlane(room, seat, dice, movables) {
  let best = movables[0];
  let bestScore = -Infinity;
  for (const i of movables) {
    const plan = planMove(room, seat, i, dice);
    if (!plan) continue;
    let score = plan.newPos * 0.1;
    if (plan.tookOff) score += 4;
    if (plan.newPos === FINISH) score += 15;
    score += plan.captures.length * 12;

    if (plan.newPos < TRACK_SIZE) {
      // 落点在主轨道：统计敌方后方 6 格内能追上来的飞机
      const targetGlobal = toGlobalTrack(seat, plan.newPos);
      let threats = 0;
      for (const s of SEATS) {
        if (s === seat) continue;
        for (let j = 0; j < NUM_PLANES; j++) {
          const epos = room.planes[s][j];
          if (epos < 0 || epos >= TRACK_SIZE) continue;
          const dist = (targetGlobal - toGlobalTrack(s, epos) + TRACK_SIZE) % TRACK_SIZE;
          if (dist >= 1 && dist <= 6) threats++;
        }
      }
      score -= threats * (4 + plan.newPos * 0.05);
    } else {
      score += 2; // 进入终点跑道后不再会被吃
    }

    score += Math.random() * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

function runFlyAIStep(room) {
  const seat = room.turn;
  if (!room.diceRolled) {
    const err = rollDiceForSeat(room, seat);
    if (!err) scheduleFlyAI(room);
    return;
  }

  const movables = movablePlanes(room, seat, room.diceValue);
  if (movables.length === 0) {
    advanceTurn(room, seat, false);
    bump(room);
    scheduleFlyAI(room);
    return;
  }
  const planeIndex = chooseAIPlane(room, seat, room.diceValue, movables);
  const err = applyMoveForSeat(room, seat, planeIndex);
  if (!err) scheduleFlyAI(room);
}

/* ------------------------------------------------------------------ */
/* snapshot                                                           */
/* ------------------------------------------------------------------ */

function snapshot(room, viewerToken) {
  const mySeat = roleOf(room, viewerToken) || 'spec';

  // 构建玩家信息对象
  const playersInfo = {};
  for (const s of SEATS) {
    if (room.players[s]) {
      playersInfo[s] = {
        name: room.players[s].name,
        online: isOnline(room.players[s]),
        isAI: !!room.players[s].isAI,
      };
    } else {
      playersInfo[s] = null;
    }
  }

  // 构建飞机位置（未入座的座位 planes 为 null）
  const planesInfo = {};
  for (const s of SEATS) {
    planesInfo[s] = room.players[s] ? room.planes[s].slice() : null;
  }

  // 观战者列表（只统计在线的，与大厅保持一致）
  const specNames = onlineSpectators(room);

  // 计算 canRoll / canMove / movablePlanes
  let canRoll = false;
  let canMove = false;
  let movablePlanesList = [];
  if (room.status === 'playing' && mySeat === room.turn) {
    if (!room.diceRolled) {
      canRoll = true;
    } else {
      canMove = true;
      movablePlanesList = movablePlanes(room, mySeat, room.diceValue);
    }
  }

  const isHost = !!viewerToken && viewerToken === room.hostToken;

  return {
    seq: room.seq,
    id: room.id,
    name: room.name,
    status: room.status,
    mode: room.mode,
    numPlayers: numPlayers(room),
    turn: room.turn,
    diceValue: room.diceValue,
    diceRolled: room.diceRolled,
    canRoll,
    canMove,
    movablePlanes: movablePlanesList,
    winner: room.winner,
    endReason: room.endReason,

    planes: planesInfo,
    players: playersInfo,

    spectatorsCount: specNames.length,
    spectators: specNames.slice(0, 8),
    timeLeft: timeLeft(room),
    limit: ROLL_LIMIT_MS,
    chat: room.chat.slice(-40),
    myColor: mySeat,
    isHost,
    canStart: isHost && room.status === 'waiting' && numPlayers(room) >= 2,
    canDelete: isHost && room.status !== 'playing',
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
    const seated = seatedPlayers(room);
    list.push({
      id: room.id,
      name: room.name,
      status: room.status,
      players: seated.map((s) => ({ seat: s, name: room.players[s].name, online: isOnline(room.players[s]) })),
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

async function handleFlyChessApi(req, res, pathname, query) {
  if (pathname === '/api/flychess/rooms' && req.method === 'GET') {
    return json(res, 200, { ok: true, rooms: publicRoomList(), serverNow: Date.now() });
  }

  if (pathname === '/api/flychess/rooms' && req.method === 'POST') {
    if (!roomCreateRate.consume(clientIp(req))) return json(res, 429, { ok: false, error: '创建棋室过于频繁，请稍后再试' });
    if (rooms.size >= MAX_ROOMS) return json(res, 503, { ok: false, error: '棋室数量已达上限，请稍后再试' });
    const body = await readBody(req);
    const hostName = cleanName(body.name, '红方棋手');
    const room = createRoom(body.roomName, hostName, { mode: body.mode });
    return json(res, 200, {
      ok: true,
      roomId: room.id,
      token: room.players.r.token,
      seat: 'r',
      state: snapshot(room, room.players.r.token),
    });
  }

  const m = pathname.match(/^\/api\/flychess\/rooms\/([a-f0-9]{8})\/([a-z]+)$/);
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
    const name = cleanName(body.name, '匿名棋友');
    const seat = body.seat;

    // 老成员回归
    const existing = viewer ? roleOf(room, viewer) : null;
    if (SEATS.includes(existing)) {
      const p = room.players[existing];
      if (p.name !== name) { releaseName(p.name); p.name = uniqueName(name); }
      p.lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, seat: existing, state: snapshot(room, viewer) });
    }

    // 人机棋室只允许创建者与电脑对局，其他人一律观战
    const wantsSeat = room.mode !== 'ai' && (SEATS.includes(seat) || seat === 'auto');

    // 已经是观战者且不想要座位：只刷新在线状态/昵称
    if (existing === 'spec' && !wantsSeat) {
      const spec = room.spectators.get(viewer);
      if (spec.name !== name) { releaseName(spec.name); spec.name = uniqueName(name); }
      spec.lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, role: 'spec', state: snapshot(room, viewer) });
    }

    const finalName = uniqueName(name);
    const newToken = viewer || token();

    // 决定目标：指定座位 / 自动分配（先空座，再离线超时的座位）/ 观战
    let target = null;
    if (SEATS.includes(seat)) {
      if (!seatFree(room, seat)) {
        releaseName(finalName);
        return json(res, 409, { ok: false, error: '该座位已被占用' });
      }
      target = seat;
    } else if (seat === 'auto') {
      for (const s of SEATS) { if (!room.players[s]) { target = s; break; } }
      if (!target) for (const s of SEATS) { if (seatFree(room, s)) { target = s; break; } }
    }

    if (!target) {
      // 没有可用座位 → 观战
      if (room.spectators.size >= MAX_SPECTATORS) {
        releaseName(finalName);
        return json(res, 503, { ok: false, error: '观战人数已满' });
      }
      room.spectators.set(newToken, { name: finalName, lastSeen: Date.now() });
      pushChat(room, 'sys', '系统', `${finalName} 进入观战`);
      bump(room);
      return json(res, 200, { ok: true, token: newToken, role: 'spec', state: snapshot(room, newToken) });
    }

    // 观战者转玩家：沿用原来的昵称（引用计数随之转移）
    let seatName = finalName;
    if (existing === 'spec') {
      const prevSpec = room.spectators.get(viewer);
      room.spectators.delete(viewer);
      if (prevSpec) { releaseName(finalName); seatName = prevSpec.name; }
    }

    // 座位被离线玩家占着 → 接替（AI 座位永不可接替，seatFree 已排除）
    const prevHolder = room.players[target];
    if (prevHolder) {
      releaseName(prevHolder.name);
      pushChat(room, 'sys', '系统', `${prevHolder.name} 离线超时，座位由 ${seatName} 接替`);
    }

    room.players[target] = { token: newToken, name: seatName, lastSeen: Date.now(), isAI: false };
    // 新玩家接手：飞机全部回基地，且不继承上一位未确认的重开投票
    for (let i = 0; i < NUM_PLANES; i++) room.planes[target][i] = -1;
    if (room.rematch) room.rematch = room.rematch.filter((s) => s !== target);
    if (prevHolder && prevHolder.token === room.hostToken) room.hostToken = newToken;
    if (room.status === 'playing' && room.turn === target) {
      room.diceRolled = false;
      room.diceValue = null;
      room.consecutiveSixes = 0;
      room.turnStartedAt = Date.now();
    }
    pushChat(room, 'sys', '系统', `${seatName} 执${SEAT_NAMES[target]}入座`);
    bump(room);
    return json(res, 200, { ok: true, token: newToken, seat: target, state: snapshot(room, newToken) });
  }

  if (sub === 'start' && req.method === 'POST') {
    const viewer = String(body.token || '');
    if (!room.hostToken || room.hostToken !== viewer) {
      return json(res, 403, { ok: false, error: '只有创建者可以开始游戏' });
    }
    if (room.status !== 'waiting') return json(res, 400, { ok: false, error: '游戏已经开始或已结束' });
    if (numPlayers(room) < 2) return json(res, 400, { ok: false, error: '至少需要 2 人才能开始游戏' });

    resetGame(room);
    room.status = 'playing';
    pushChat(room, 'sys', '系统', '🎮 游戏开始！祝各位好运！');
    bump(room);
    scheduleFlyAI(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'roll' && req.method === 'POST') {
    const viewer = String(body.token || '');
    touch(room, viewer);
    const err = rollDice(room, viewer);
    if (err) return json(res, 400, { ok: false, error: err });
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'move' && req.method === 'POST') {
    const viewer = String(body.token || '');
    touch(room, viewer);
    const planeIndex = Number(body.planeIndex);
    const err = applyMove(room, viewer, planeIndex);
    if (err) return json(res, 400, { ok: false, error: err });
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'chat' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const role = roleOf(room, viewer);
    if (!role) return json(res, 403, { ok: false, error: '请先加入棋室' });
    const text = typeof body.text === 'string' ? body.text.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '';
    if (!text) return json(res, 400, { ok: false, error: '消息为空' });
    if (!chatIpRate.consume(clientIp(req))) return json(res, 429, { ok: false, error: '消息发送过于频繁' });
    const now = Date.now();
    const last = room.chatRate.get(viewer) || 0;
    if (now - last < 700) return json(res, 429, { ok: false, error: '发送太快啦' });
    room.chatRate.set(viewer, now);
    const name = SEATS.includes(role)
      ? room.players[role].name
      : room.spectators.get(viewer).name;
    pushChat(room, role, name, text);
    bump(room);
    return json(res, 200, { ok: true });
  }

  if (sub === 'resign' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const seat = roleOf(room, viewer);
    if (!SEATS.includes(seat)) return json(res, 403, { ok: false, error: '观战者不能认输' });
    if (room.status !== 'playing') return json(res, 400, { ok: false, error: '当前没有进行中的对局' });
    // 飞行棋多人：认输 = 该座位空出，其他座位继续
    const out = room.players[seat];
    const wasHost = !!out && out.token === room.hostToken;
    if (out) releaseName(out.name);
    room.players[seat] = null;
    // 飞机标记为已移除：不再可动、不参与胜负判定
    for (let i = 0; i < NUM_PLANES; i++) room.planes[seat][i] = -2;
    if (room.rematch) room.rematch = room.rematch.filter((s) => s !== seat);
    pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 认输，已退出游戏`);

    // 认输者持有回合 → 立刻把回合交给座位顺序上的下一位，并重置骰子状态
    if (room.turn === seat) advanceTurn(room, seat, false);

    if (wasHost) transferHost(room, seat);

    const seated = seatedPlayers(room);
    if (seated.length < 2) {
      cancelAITimer(room);
      room.status = 'over';
      room.endReason = 'resign-all';
      room.diceRolled = false;
      room.diceValue = null;
      room.consecutiveSixes = 0;
      room.winner = seated.length === 1 ? seated[0] : null;
      if (room.winner) {
        pushChat(room, 'sys', '系统', `剩余玩家 ${SEAT_NAMES[room.winner]} 自动获胜！`);
      }
    }
    bump(room);
    scheduleFlyAI(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'rematch' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const seat = roleOf(room, viewer);
    if (!SEATS.includes(seat)) return json(res, 403, { ok: false, error: '观战者不能发起重开' });
    if (room.status !== 'over') return json(res, 400, { ok: false, error: '对局结束后才能重新开始' });
    if (room.mode === 'ai') {
      resetGame(room);
      room.status = 'playing';
      room.rematch = [];
      pushChat(room, 'sys', '系统', '🎉 新的一局开始！你执红方先手。');
      bump(room);
      scheduleFlyAI(room);
      return json(res, 200, { ok: true, state: snapshot(room, viewer) });
    }
    const prevRematch = room.rematch || [];
    if (!prevRematch.includes(seat)) prevRematch.push(seat);
    room.rematch = prevRematch;
    const seated = seatedPlayers(room);
    if (seated.every((s) => prevRematch.includes(s))) {
      resetGame(room);
      room.rematch = [];
      pushChat(room, 'sys', '系统', '🎉 所有玩家已就绪，新的一局开始！');
    } else {
      pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 期待再战（${prevRematch.length}/${seated.length}）`);
    }
    bump(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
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
/* 定时任务                                                            */
/* ------------------------------------------------------------------ */

let maintenanceTimer = null;

function sweepRooms(now = Date.now()) {
  for (const room of rooms.values()) {
    if (room.status === 'playing') {
      if (!room.turn || !room.players[room.turn]) {
        // 回合座位已无人（理论上不会发生）→ 直接推进
        const prev = room.turn;
        advanceTurn(room, room.turn, false);
        if (room.turn !== prev) bump(room);
        scheduleFlyAI(room);
      } else if (now - room.turnStartedAt > ROLL_LIMIT_MS) {
        // 超时跳过回合：重置骰子状态 + 清零连续 6 + 通知所有客户端
        const seat = room.turn;
        pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 超时，跳过本回合`);
        advanceTurn(room, seat, false);
        bump(room);
        scheduleFlyAI(room);
      }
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
}

function startMaintenance() {
  if (maintenanceTimer) return;
  maintenanceTimer = setInterval(() => sweepRooms(Date.now()), 1000);
}

function stopMaintenance() {
  if (maintenanceTimer) { clearInterval(maintenanceTimer); maintenanceTimer = null; }
  for (const room of rooms.values()) cancelAITimer(room);
  longPoll.close();
}

module.exports = {
  handleFlyChessApi,
  rooms,
  createRoom,
  rollDice,
  applyMove,
  snapshot,
  resetGame,
  publicRoomList,
  startMaintenance,
  stopMaintenance,
  // 导出常量和辅助函数供测试
  SEATS,
  SEAT_NAMES,
  NUM_PLANES,
  TRACK_SIZE,
  HOME_STRETCH,
  FINISH,
  JUMP_SQUARES,
  DOUBLE_ROLL_SQUARES,
  ROLL_LIMIT_MS,
  OFFLINE_TAKEOVER_MS,
  startOffset,
  toGlobalTrack,
  planMove,
  movablePlanes,
  allAtFinish,
  nextSeatedSeat,
  advanceTurn,
  transferHost,
  seatFree,
  sweepRooms,
};

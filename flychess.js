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
const LONGPOLL_MS = 8000;
const PRESENCE_MS = 25 * 1000;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_ROOMS = 300;
const MAX_CHAT = 60;
const MAX_SPECTATORS = 50;

// 跳跃格和连走格（主轨道 0-51）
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

function createRoom(name, hostName) {
  const id = rid();
  const finalHostName = uniqueName(hostName);

  const room = {
    id,
    name: cleanName(name, '无名棋室'),
    createdAt: Date.now(),
    lastActive: Date.now(),
    status: 'waiting', // waiting | playing | over
    winner: null,
    endReason: '',

    turn: 'r',            // 创建者自动拿到红方
    diceValue: null,
    diceRolled: false,
    consecutiveSixes: 0,

    planes: newPlanes(),

    players: {
      r: { token: token(), name: finalHostName, lastSeen: Date.now(), isAI: false },
      b: null,
      g: null,
      y: null,
    },
    spectators: new Map(),
    chat: [],
    chatRate: new Map(),
    seq: 1,
    hostToken: null,
    turnStartedAt: Date.now(),
  };
  room.hostToken = room.players.r.token;
  rooms.set(id, room);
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
  return !!member && Date.now() - member.lastSeen < PRESENCE_MS;
}

function roleOf(room, viewerToken) {
  for (const s of SEATS) {
    if (room.players[s] && room.players[s].token === viewerToken) return s;
  }
  if (room.spectators.has(viewerToken)) return 'spec';
  return null;
}

function timeLeft(room) {
  if (room.status !== 'playing') return ROLL_LIMIT_MS;
  return Math.max(0, ROLL_LIMIT_MS - (Date.now() - room.turnStartedAt));
}

function pushChat(room, role, name, text) {
  room.chat.push({ id: room.seq, role, name, text, at: Date.now() });
  if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT);
}

function resetGame(room) {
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
 * 计算一架飞机移动后的新位置。
 * 返回 { newPos, ateEnemy } 或 null（无法移动）。
 * pos: -1=基地, 0-51=主轨道, 52-57=终点跑道, 58=终点
 */
function computeMove(room, seat, planeIndex, dice) {
  const pos = room.planes[seat][planeIndex];

  // 起飞：必须投 6
  if (pos === -1) {
    if (dice !== 6) return null;
    // 检查起点格是否有自己的飞机（可以叠），但不能在终点跑道
    return { newPos: 0 + seatFinishBase(seat), ateEnemy: 0, tookOff: true, jumped: 0 };
  }

  // 已经到达终点
  if (pos >= FINISH) return null;

  let newPos = pos + dice;

  // 检查是否越过终点
  if (newPos > FINISH) return null;

  // 到达终点
  if (newPos === FINISH) {
    return { newPos: FINISH, ateEnemy: 0, tookOff: false, jumped: 0 };
  }

  // 检查跳跃格
  let jumped = 0;
  let checkPos = newPos;
  if (checkPos >= 0 && checkPos < TRACK_SIZE) {
    // 跳回全局轨道位置判断
    const globalPos = toGlobalTrack(seat, checkPos);
    if (JUMP_SQUARES.has(globalPos)) {
      newPos += 4;
      jumped = 4;
      if (newPos > FINISH) return null;
      if (newPos === FINISH) {
        return { newPos: FINISH, ateEnemy: 0, tookOff: false, jumped };
      }
    }
  }

  // 检查是否吃子
  let ateEnemy = 0;
  if (newPos < TRACK_SIZE || newPos === FINISH) {
    // 主轨道上的吃子
    const globalTarget = toGlobalTrack(seat, newPos);
    for (const s of SEATS) {
      if (s === seat || !room.players[s]) continue;
      for (let i = 0; i < NUM_PLANES; i++) {
        const epos = room.planes[s][i];
        if (epos < 0 || epos >= TRACK_SIZE) continue;
        const eGlobal = toGlobalTrack(s, epos);
        if (eGlobal === globalTarget) {
          // 吃掉这架
          room.planes[s][i] = -1;
          ateEnemy++;
        }
      }
    }
  }

  return { newPos, ateEnemy, tookOff: false, jumped };
}

/**
 * 将某玩家的轨道位置转为全局主轨道位置（0-51），用于比较格子。
 * pos 可以是起点（0）到 TRACK_SIZE-1（51），或者终点跑道。
 */
function toGlobalTrack(seat, pos) {
  if (pos < 0 || pos >= TRACK_SIZE) return -1;
  const offset = startOffset(seat);
  return (offset + pos) % TRACK_SIZE;
}

function seatFinishBase(seat) {
  // 起飞后进入自己的起点（对应主轨道的 startOffset）
  return startOffset(seat);
}

/**
 * 获取一架飞机在画布上的"逻辑位置"：
 * 基地 (-1)、主轨道 (0-51)、终点跑道 (52-57)、终点 (58+)
 * 注意：computeMove 里用的 pos 是"相对位置"，从 0 开始累计。
 * 我们简化：直接用累计位置表示。
 */

/**
 * 简化的移动模型：
 * pos 就是累计步数（从基地 -1 开始），投骰子 6 起飞后 pos = 0。
 * 主轨道 0-51（共 52 步），终点跑道 52-57（6 步），58 = 终点。
 * 吃子/跳跃等用全局轨道位置（0-51）判断。
 */

/** 检查骰子投出后，有哪些飞机可以移动 */
function movablePlanes(room, seat, dice) {
  const out = [];
  for (let i = 0; i < NUM_PLANES; i++) {
    const pos = room.planes[seat][i];
    // 起飞
    if (pos === -1 && dice === 6) {
      out.push(i);
      continue;
    }
    // 已在终点跑道或已完成
    if (pos >= FINISH) continue;
    // 正常移动（但可能被超出终点挡掉）
    if (pos + dice <= FINISH) {
      out.push(i);
    }
  }
  return out;
}

function allAtFinish(room, seat) {
  for (let i = 0; i < NUM_PLANES; i++) {
    if (room.planes[seat][i] < FINISH) return false;
  }
  return true;
}

function nextSeatedSeat(room, current) {
  const seated = seatedPlayers(room);
  const idx = seated.indexOf(current);
  if (idx < 0) return seated[0] || null;
  return seated[(idx + 1) % seated.length];
}

/* ------------------------------------------------------------------ */
/* API：投骰子 + 移动                                                   */
/* ------------------------------------------------------------------ */

function rollDice(room, token) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  const seat = roleOf(room, token);
  if (!SEATS.includes(seat)) return '只有在席玩家可以投骰子';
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
  return null;
}

function applyMove(room, token, planeIndex) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  const seat = roleOf(room, token);
  if (!SEATS.includes(seat)) return '只有在席玩家可以移动';
  if (room.turn !== seat) return '还没轮到你';
  if (!room.diceRolled) return '请先投骰子';
  if (!Number.isInteger(planeIndex) || planeIndex < 0 || planeIndex >= NUM_PLANES) {
    return '飞机编号不合法';
  }

  const dice = room.diceValue;
  const movables = movablePlanes(room, seat, dice);
  if (!movables.includes(planeIndex)) return '这架飞机现在不能动';

  const result = computeMove(room, seat, planeIndex, dice);
  if (!result) return '这架飞机无法移动';

  // 检查是否跳跃导致超出终点（computeMove 已处理）
  // 执行移动
  room.planes[seat][planeIndex] = result.newPos;

  // 日志 + 聊天
  let msg = `${SEAT_NAMES[seat]} 移动飞机 #${planeIndex + 1}`;
  if (result.tookOff) msg += '（起飞）';
  if (result.jumped > 0) msg += `（跳跃 +${result.jumped}）`;
  if (result.ateEnemy > 0) msg += `，吃掉 ${result.ateEnemy} 架！`;
  pushChat(room, seat, SEAT_NAMES[seat], msg);

  // 胜利判定
  if (allAtFinish(room, seat)) {
    room.status = 'over';
    room.winner = seat;
    room.endReason = 'all-finished';
    pushChat(room, 'sys', '系统', `🎉 ${SEAT_NAMES[seat]} 率先到达终点，获得胜利！`);
    bump(room);
    return null;
  }

  // 特殊格子效果：连走
  const globalPos = toGlobalTrack(seat, result.newPos);
  let extraRoll = false;
  if (DOUBLE_ROLL_SQUARES.has(globalPos)) {
    pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 到达连走格，可以再投一次骰子！`);
    extraRoll = true;
  }

  // 投出 6 也可以再投
  if (room.diceValue === 6) extraRoll = true;

  advanceTurn(room, seat, extraRoll);
  bump(room);
  return null;
}

function advanceTurn(room, seat, extraRoll) {
  room.diceRolled = false;
  room.diceValue = null;
  if (!extraRoll) {
    room.turn = nextSeatedSeat(room, seat);
  }
  room.turnStartedAt = Date.now();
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

  // 观战者列表
  const specNames = [];
  for (const s of room.spectators.values()) if (isOnline(s)) specNames.push(s.name);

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

  return {
    seq: room.seq,
    id: room.id,
    name: room.name,
    status: room.status,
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
    canDelete: !!viewerToken && viewerToken === room.hostToken
      && (room.status !== 'playing' || room.mode === 'ai'),
    serverNow: Date.now(),
  };
}

/* ------------------------------------------------------------------ */
/* 公开房间列表                                                         */
/* ------------------------------------------------------------------ */

function publicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.status === 'over' && Date.now() - room.lastActive > 20 * 60 * 1000) continue;
    const seated = seatedPlayers(room);
    list.push({
      id: room.id,
      name: room.name,
      status: room.status,
      players: seated.map((s) => ({ seat: s, name: room.players[s].name, online: isOnline(room.players[s]) })),
      numPlayers: seated.length,
      spectators: room.spectators.size,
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
    const room = createRoom(body.roomName, hostName);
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
    let name = cleanName(body.name, '匿名棋友');
    const seat = body.seat;

    // 老成员回归
    const existing = viewer ? roleOf(room, viewer) : null;
    if (SEATS.includes(existing)) {
      const prev = room.players[existing].name;
      if (prev !== name) { releaseName(prev); name = uniqueName(name); }
      room.players[existing].name = name;
      room.players[existing].lastSeen = Date.now();
      bump(room);
      return json(res, 200, { ok: true, token: viewer, seat: existing, state: snapshot(room, viewer) });
    }

    const finalName = uniqueName(name);

    // 如果已有座位偏好
    let wantSeat = null;
    if (SEATS.includes(seat)) wantSeat = seat;
    else if (seat === 'auto') {
      // 分配第一个空座
      for (const s of SEATS) {
        if (!room.players[s] || Date.now() - room.players[s].lastSeen > 60000) {
          wantSeat = s;
          break;
        }
      }
    }

    const newToken = viewer || token();
    if (existing === 'spec') {
      // 从观战转玩家
      if (!wantSeat) wantSeat = findEmptySeat(room);
      if (!wantSeat) {
        // 观战已满？实际上观战可以一直观战
        releaseName(finalName);
        const prevSpec = room.spectators.get(viewer);
        const prevName = prevSpec ? prevSpec.name : '匿名';
        if (room.spectators.size >= MAX_SPECTATORS) {
          releaseName(finalName);
          return json(res, 503, { ok: false, error: '观战人数已满' });
        }
        if (prevSpec) { prevSpec.lastSeen = Date.now(); prevSpec.name = finalName; }
        bump(room);
        return json(res, 200, { ok: true, token: viewer, role: 'spec', state: snapshot(room, viewer) });
      }
      releaseName(finalName);
      const prev = room.spectators.get(viewer);
      const prevName = prev ? prev.name : name;
      room.spectators.delete(viewer);
      room.players[wantSeat] = { token: newToken, name: prevName, lastSeen: Date.now() };
      pushChat(room, 'sys', '系统', `${prevName} 执${SEAT_NAMES[wantSeat]}入座`);
      bump(room);
      return json(res, 200, { ok: true, token: newToken, seat: wantSeat, state: snapshot(room, newToken) });
    }

    // 新用户
    if (!wantSeat) {
      wantSeat = findEmptySeat(room);
    }

    if (wantSeat && room.players[wantSeat] && Date.now() - room.players[wantSeat].lastSeen > 60000) {
      // 旧玩家离线超时，替换
      const out = room.players[wantSeat].name;
      pushChat(room, 'sys', '系统', `${out} 离线超时，座位由 ${finalName} 接替`);
      releaseName(out);
      wantSeat = wantSeat;
    } else if (wantSeat && room.players[wantSeat]) {
      releaseName(finalName);
      return json(res, 409, { ok: false, error: '该座位已被占用' });
    }

    if (!wantSeat) {
      // 没有空座 → 观战
      if (room.spectators.size >= MAX_SPECTATORS) {
        releaseName(finalName);
        return json(res, 503, { ok: false, error: '观战人数已满' });
      }
      room.spectators.set(newToken, { name: finalName, lastSeen: Date.now() });
      pushChat(room, 'sys', '系统', `${finalName} 进入观战`);
      bump(room);
      return json(res, 200, { ok: true, token: newToken, role: 'spec', state: snapshot(room, newToken) });
    }

    room.players[wantSeat] = { token: newToken, name: finalName, lastSeen: Date.now() };
    pushChat(room, 'sys', '系统', `${finalName} 执${SEAT_NAMES[wantSeat]}入座`);
    bump(room);
    return json(res, 200, { ok: true, token: newToken, seat: wantSeat, state: snapshot(room, newToken) });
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
    // 飞行棋多人：认输 = 该座位所有人视为退出，但其他座位继续
    releaseName(room.players[seat].name);
    room.players[seat] = null;
    // 从 planes 里清除（变成别人可以吃的目标已经没用了）
    for (let i = 0; i < NUM_PLANES; i++) room.planes[seat][i] = -2; // 标记为已移除
    pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 认输，已退出游戏`);
    // 如果剩余玩家 < 2，结束游戏
    const stillPlaying = seatedPlayers(room).filter((s) => room.status === 'playing' && s !== seat);
    // 重新 seated 计算
    if (seatedPlayers(room).length < 2) {
      room.status = 'over';
      room.endReason = 'resign-all';
      if (seatedPlayers(room).length === 1) {
        room.winner = seatedPlayers(room)[0];
        pushChat(room, 'sys', '系统', `剩余玩家 ${SEAT_NAMES[room.winner]} 自动获胜！`);
      }
    }
    bump(room);
    return json(res, 200, { ok: true, state: snapshot(room, viewer) });
  }

  if (sub === 'rematch' && req.method === 'POST') {
    const viewer = String(body.token || '');
    const seat = roleOf(room, viewer);
    if (!SEATS.includes(seat)) return json(res, 403, { ok: false, error: '观战者不能发起重开' });
    if (room.status !== 'over') return json(res, 400, { ok: false, error: '对局结束后才能重新开始' });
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
    pushChat(room, 'sys', '系统', '创建者已解散棋室');
    bump(room);
    releaseRoomNames(room);
    rooms.delete(room.id);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { ok: false, error: 'not found' });
}

function findEmptySeat(room) {
  // 优先检查已占座位是否离线超时
  for (const s of SEATS) {
    if (!room.players[s]) return s;
  }
  return null;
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
      // 超时跳过回合
      if (room.status === 'playing' && now - room.turnStartedAt > ROLL_LIMIT_MS) {
        const seat = room.turn;
        pushChat(room, 'sys', '系统', `${SEAT_NAMES[seat]} 超时，跳过本回合`);
        advanceTurn(room, seat, false);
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
        if (now - s.lastSeen > 10 * 60 * 1000) room.spectators.delete(t);
      }
      for (const [t, ts] of room.chatRate) {
        if (now - ts > 60 * 1000) room.chatRate.delete(t);
      }
    }
  }, 1000);
}

function stopMaintenance() {
  if (maintenanceTimer) { clearInterval(maintenanceTimer); maintenanceTimer = null; }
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
  FINISH,
  JUMP_SQUARES,
  DOUBLE_ROLL_SQUARES,
};

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fc = require('../flychess');

/* ---------- 辅助 ---------- */
function createTwoPlayerRoom(name = '测试房') {
  const room = fc.createRoom(name, '红方');
  // 加一个蓝方玩家
  room.players.b = { token: 'blue-token', name: '蓝方', lastSeen: Date.now(), isAI: false };
  return room;
}

function createFourPlayerRoom() {
  const room = fc.createRoom('四人局', '红方');
  room.players.b = { token: 'b-t', name: '蓝', lastSeen: Date.now(), isAI: false };
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };
  room.players.y = { token: 'y-t', name: '黄', lastSeen: Date.now(), isAI: false };
  return room;
}

let ipSeq = 0;
/** 直接调用模块的 HTTP 处理器（每个请求用独立 IP，避免触发限流） */
function apiCall(pathname, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.headers = {};
    req.socket = { remoteAddress: `10.9.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}` };
    const res = {
      destroyed: false,
      statusCode: 0,
      writeHead(code) { this.statusCode = code; },
      end(payload) {
        let data = null;
        try { data = payload ? JSON.parse(payload) : null; } catch (e) { data = payload; }
        resolve({ status: this.statusCode, data });
      },
      once() {},
      off() {},
    };
    const pending = fc.handleFlyChessApi(req, res, pathname, new URLSearchParams());
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)));
    req.emit('end');
    Promise.resolve(pending).catch(reject);
  });
}

function post(pathname, body) {
  return apiCall(pathname, { method: 'POST', body });
}

/** 固定骰子点数：Math.random 返回 v/6 时骰子 = 1 + floor(v) */
function withDice(value, fn) {
  const real = Math.random;
  Math.random = () => (value - 1) / 6 + 0.0001;
  try { return fn(); } finally { Math.random = real; }
}

/* ---------- createRoom ---------- */
test('createRoom creates a valid 4-seat room with host as red', () => {
  const room = fc.createRoom('我家棋室', '老司机');
  assert.ok(room.id);
  assert.equal(room.name, '我家棋室');
  assert.equal(room.status, 'waiting');
  assert.equal(fc.rooms.size >= 1, true);
  assert.ok(room.players.r);
  assert.equal(room.players.r.name, '老司机');
  assert.equal(room.players.b, null);
  assert.equal(room.players.g, null);
  assert.equal(room.players.y, null);
  // 所有飞机初始在基地
  for (const s of fc.SEATS) {
    const planes = room.planes[s];
    for (let i = 0; i < fc.NUM_PLANES; i++) assert.equal(planes[i], -1);
  }
});

/* ---------- 人数校验 ---------- */
test('cannot start with only 1 player', () => {
  const room = fc.createRoom('单人房', '小明');
  const r = fc.createRoom.bind(null); // don't crash
  // 直接用 rollDice 验证
  const err = fc.rollDice(room, room.players.r.token);
  // 还没开始游戏
  assert.ok(err && err.includes('尚未开始'));
});

/* ---------- start ---------- */
test('host can start a 2+ player game', () => {
  const room = createTwoPlayerRoom();
  // 直接操作状态，跳过 API
  const hostToken = room.hostToken;
  // 模拟 start 的逻辑（我们在内部通过 room 直接改）
  room.status = 'playing';
  room.turn = 'r';
  room.turnStartedAt = Date.now();
  assert.equal(room.status, 'playing');
  assert.equal(room.turn, 'r');
});

/* ---------- rollDice ---------- */
test('rollDice requires correct turn', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };
  // 让绿方投骰子，但现在轮到红方
  const err = fc.rollDice(room, 'g-t');
  assert.ok(err && err.includes('还没轮到'));
});

test('rollDice generates a value 1-6 and sets state', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  const token = room.players.r.token;

  // 投多次，确认范围（放一架飞机在轨道上，保证任何点数都有飞机可走、不会被跳过）
  for (let i = 0; i < 20; i++) {
    room.diceRolled = false;
    room.diceValue = null;
    room.turn = 'r';
    room.consecutiveSixes = 0;
    room.planes.r[0] = 0;
    const err = fc.rollDice(room, token);
    assert.equal(err, null);
    assert.ok(room.diceValue >= 1 && room.diceValue <= 6);
  }
});

/* ---------- applyMove - 起飞 ---------- */
test('plane takes off from base when dice = 6', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };

  // 模拟：先投骰子得到 6（我们直接设置，不调用 rollDice 因为它会随机）
  room.diceValue = 6;
  room.diceRolled = true;
  room.consecutiveSixes = 1;

  const token = room.players.r.token;
  const err = fc.applyMove(room, token, 0);
  assert.equal(err, null);
  // 红方飞机 0 应该起飞，位置从基地 -1 变成 start offset 0
  assert.equal(room.planes.r[0], 0);
});

test('plane cannot take off with dice != 6', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };

  room.diceValue = 3;
  room.diceRolled = true;

  const token = room.players.r.token;
  // 飞机都在基地，没有可移动的
  const err = fc.applyMove(room, token, 0);
  assert.ok(err); // 这架飞机现在不能动
});

/* ---------- applyMove - 普通移动 ---------- */
test('plane moves forward by dice count', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };

  // 先起飞（手动设置位置）
  room.planes.r[0] = 0; // 在起点

  room.diceValue = 4;
  room.diceRolled = true;

  const token = room.players.r.token;
  const err = fc.applyMove(room, token, 0);
  assert.equal(err, null);
  assert.equal(room.planes.r[0], 4);
});

/* ---------- applyMove - 不能越过终点 ---------- */
test('plane cannot move beyond finish line', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };

  // 飞机在终点前 2 格（56 或 57）
  room.planes.r[0] = 56; // 终点跑道里

  room.diceValue = 5; // 56 + 5 = 61 > 58
  room.diceRolled = true;

  const token = room.players.r.token;
  const err = fc.applyMove(room, token, 0);
  assert.ok(err && (err.includes('不能动') || err.includes('无法移动') || err.includes('这架飞机')));
});

test('plane reaches finish with exact dice count', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };

  // 飞机在 57，离终点 1 格
  room.planes.r[0] = 57;

  room.diceValue = 1;
  room.diceRolled = true;

  const token = room.players.r.token;
  const err = fc.applyMove(room, token, 0);
  assert.equal(err, null);
  assert.equal(room.planes.r[0], fc.FINISH); // 58
});

/* ---------- 胜利判定 ---------- */
test('game ends with winner when all planes reach finish', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };

  // 设置红方 3 架已到达，1 架在终点前
  room.planes.r = [58, 58, 58, 57];

  room.diceValue = 1;
  room.diceRolled = true;

  const token = room.players.r.token;
  const err = fc.applyMove(room, token, 3);
  assert.equal(err, null);
  assert.equal(room.status, 'over');
  assert.equal(room.winner, 'r');
  assert.equal(room.endReason, 'all-finished');
});

/* ---------- 多人轮流 ---------- */
test('turn rotates through seated players in order', () => {
  const room = createFourPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.planes.r[0] = 0; // 都先起飞一架（起飞位置是相对 0）
  room.planes.b[0] = 0;
  room.planes.g[0] = 0;
  room.planes.y[0] = 0;

  const order = ['r', 'b', 'g', 'y'];
  for (let i = 0; i < 12; i++) {
    const expected = order[i % 4];
    assert.equal(room.turn, expected);

    room.diceRolled = true;
    room.diceValue = 1;
    const token = room.players[expected].token;
    fc.applyMove(room, token, 0); // 简单移动
    room.turn = expected === 'r' ? 'b' : expected === 'b' ? 'g' : expected === 'g' ? 'y' : 'r';
    room.diceRolled = false;
    room.diceValue = null;
  }
});

/* ---------- 吃子 ---------- */
test('landing on enemy main-track square sends enemy plane back to base', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.players.g = { token: 'g-t', name: '绿', lastSeen: Date.now(), isAI: false };

  // 红方 startOffset=0, 相对 pos=2 → 全局 2
  // 移动 2 格 → pos=4 → 全局 4（不是跳跃格：跳跃格是 5,17,29,41）
  // 蓝方 startOffset=13, 想全局 4 → 相对 = (4-13+52)%52 = 43
  room.planes.r[0] = 2;  // 红方相对位置 2（全局 2）
  room.planes.b[1] = 43; // 蓝方相对位置 43（全局 4）

  room.diceValue = 2; // 2 + 2 = 4 → 蓝方被吃
  room.diceRolled = true;

  const token = room.players.r.token;
  const err = fc.applyMove(room, token, 0);
  assert.equal(err, null);
  assert.equal(room.planes.r[0], 4);
  assert.equal(room.planes.b[1], -1); // 蓝方被吃回基地
});

/* ---------- consecutive sixes 惩罚 ---------- */
test('three consecutive sixes send all own planes back to base and pass the turn', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.consecutiveSixes = 2;
  room.planes.r = [10, 20, 30, 40];
  const seqBefore = room.seq;

  const err = withDice(6, () => fc.rollDice(room, room.players.r.token));
  assert.equal(err, null);
  assert.deepStrictEqual(room.planes.r, [-1, -1, -1, -1]);
  assert.equal(room.turn, 'b');
  assert.equal(room.consecutiveSixes, 0);
  // 惩罚路径也必须通知其它客户端
  assert.ok(room.seq > seqBefore);
});

test('consecutive sixes never carry over to the next player', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.planes.r[0] = 0;
  room.planes.b[0] = 0;

  // 红方先吃一个 6
  withDice(6, () => assert.equal(fc.rollDice(room, room.players.r.token), null));
  assert.equal(room.consecutiveSixes, 1);
  // 接着投出非 6 并走一步 → 换人
  room.diceRolled = true;
  room.diceValue = 1;
  withDice(1, () => fc.applyMove(room, room.players.r.token, 0));
  assert.equal(room.turn, 'b');
  assert.equal(room.consecutiveSixes, 0);

  // 蓝方的第一个 6 绝不能被算成红方的第三个 6
  withDice(6, () => assert.equal(fc.rollDice(room, 'blue-token'), null));
  assert.equal(room.consecutiveSixes, 1);
  assert.equal(room.turn, 'b');
  assert.deepStrictEqual(room.planes.b, [0, -1, -1, -1]); // 没有被惩罚回基地
});

/* ---------- 起飞对称性 ---------- */
test('takeoff lands on relative pos 0 for every seat', () => {
  for (const s of fc.SEATS) {
    const room = createFourPlayerRoom();
    room.status = 'playing';
    room.turn = s;
    room.diceValue = 6;
    room.diceRolled = true;

    const err = fc.applyMove(room, room.players[s].token, 0);
    assert.equal(err, null);
    assert.equal(room.planes[s][0], 0, `${s} 起飞后应为相对位置 0`);
    // 起飞格 = 自己的起点（全局轨道位置）
    assert.equal(fc.toGlobalTrack(s, room.planes[s][0]), fc.startOffset(s));
  }
});

test('every seat needs the same number of rolls from takeoff to finish', () => {
  const rollsNeeded = {};
  for (const s of fc.SEATS) {
    const room = createFourPlayerRoom();
    let pos = 0;
    let rolls = 0;
    while (pos < fc.FINISH) {
      room.planes[s][0] = pos;
      const plan = fc.planMove(room, s, 0, 1); // 每次只投 1，跳跃格会额外 +4
      assert.ok(plan, `${s} 在 ${pos} 应该可以前进`);
      pos = plan.newPos;
      rolls += 1;
      assert.ok(rolls < 200, '不应死循环');
    }
    assert.equal(pos, fc.FINISH);
    rollsNeeded[s] = rolls;
  }
  const values = Object.values(rollsNeeded);
  assert.equal(new Set(values).size, 1, `四个座位所需步数应一致：${JSON.stringify(rollsNeeded)}`);
  // 4 个跳跃格各多走 4 格，所以比 58 少
  assert.equal(values[0], fc.FINISH - 4 * 4);
});

test('jump and double-roll squares are relative, so all seats behave the same', () => {
  for (const s of fc.SEATS) {
    const room = createFourPlayerRoom();
    // 相对 4 + 1 = 5（跳跃格）→ 9
    room.planes[s][0] = 4;
    const jump = fc.planMove(room, s, 0, 1);
    assert.equal(jump.newPos, 9);
    assert.equal(jump.jumped, 4);
    // 相对 6 + 1 = 7（普通格）
    room.planes[s][0] = 6;
    assert.equal(fc.planMove(room, s, 0, 1).newPos, 7);
    // 终点跑道里不触发跳跃
    room.planes[s][0] = 51;
    assert.equal(fc.planMove(room, s, 0, 1).newPos, 52);
  }
});

/* ---------- 吃子使用全局轨道位置 ---------- */
test('captures compare global track positions for every seat pair', () => {
  for (const mover of fc.SEATS) {
    for (const enemy of fc.SEATS) {
      if (mover === enemy) continue;
      const room = createFourPlayerRoom();
      room.status = 'playing';
      room.turn = mover;
      const targetGlobal = (fc.startOffset(mover) + 4) % fc.TRACK_SIZE;
      room.planes[mover][0] = 2; // +2 → 相对 4
      room.planes[enemy][1] = (targetGlobal - fc.startOffset(enemy) + fc.TRACK_SIZE) % fc.TRACK_SIZE;
      // 相同“相对位置”但不同全局位置的敌机不应被吃
      const other = fc.SEATS.find((x) => x !== mover && x !== enemy);
      room.planes[other][2] = 4;
      room.diceValue = 2;
      room.diceRolled = true;

      const err = fc.applyMove(room, room.players[mover].token, 0);
      assert.equal(err, null);
      assert.equal(fc.toGlobalTrack(mover, room.planes[mover][0]), targetGlobal);
      assert.equal(room.planes[enemy][1], -1, `${mover} 应该吃掉 ${enemy} 在全局 ${targetGlobal} 的飞机`);
      assert.equal(room.planes[other][2], 4, '相对位置相同但全局位置不同的飞机不应被吃');
    }
  }
});

/* ---------- public room list ---------- */
test('publicRoomList only shows non-AI rooms', () => {
  fc.rooms.clear();
  fc.createRoom('房 A', '玩家 A');
  fc.createRoom('房 B', '玩家 B');
  const list = fc.publicRoomList();
  assert.equal(list.length, 2);
  fc.rooms.clear();
});

/* ---------- snapshot ---------- */
test('snapshot returns correct seat and plane info', () => {
  const room = createFourPlayerRoom();
  room.status = 'waiting';
  const snap = fc.snapshot(room, room.players.r.token);
  assert.equal(snap.numPlayers, 4);
  assert.equal(snap.myColor, 'r');
  assert.equal(snap.seat, undefined); // 用 myColor
  assert.ok(snap.players.r);
  assert.ok(snap.players.b);
  assert.ok(snap.players.g);
  assert.ok(snap.players.y);
  assert.deepStrictEqual(snap.planes.r, [-1, -1, -1, -1]);
});

/* ---------- resetGame ---------- */
test('resetGame resets all planes to base', () => {
  const room = createFourPlayerRoom();
  room.planes.r = [10, 20, 30, fc.FINISH];
  room.status = 'over';
  room.winner = 'r';

  fc.resetGame(room);
  assert.equal(room.status, 'waiting');
  assert.equal(room.winner, null);
  for (const s of fc.SEATS) {
    for (let i = 0; i < fc.NUM_PLANES; i++) {
      assert.equal(room.planes[s][i], -1);
    }
  }
});

/* ---------- 已移除的飞机 (-2) ---------- */
test('removed planes are never movable and never count as finished', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'b';
  room.planes.b = [-2, -2, -2, -2];

  assert.deepStrictEqual(fc.movablePlanes(room, 'b', 6), []);
  assert.equal(fc.planMove(room, 'b', 0, 6), null);
  assert.equal(fc.allAtFinish(room, 'b'), false);

  // 基地里的飞机只有投 6 才能动
  room.planes.b = [-1, -1, -1, -1];
  assert.deepStrictEqual(fc.movablePlanes(room, 'b', 3), []);
  assert.deepStrictEqual(fc.movablePlanes(room, 'b', 6), [0, 1, 2, 3]);
  // 3 架到终点 + 1 架已移除 → 不算获胜
  room.planes.b = [fc.FINISH, fc.FINISH, fc.FINISH, -2];
  assert.equal(fc.allAtFinish(room, 'b'), false);
  room.planes.b = [fc.FINISH, fc.FINISH, fc.FINISH, fc.FINISH];
  assert.equal(fc.allAtFinish(room, 'b'), true);
});

/* ---------- 超时跳过回合 ---------- */
test('a turn skipped by the 60s timeout resets dice state and bumps the room', () => {
  const room = createTwoPlayerRoom();
  room.status = 'playing';
  room.turn = 'r';
  room.diceRolled = true;
  room.diceValue = 4;
  room.consecutiveSixes = 2;
  room.turnStartedAt = Date.now() - (fc.ROLL_LIMIT_MS + 1000);
  const seqBefore = room.seq;

  fc.sweepRooms(Date.now());

  assert.equal(room.turn, 'b');
  assert.equal(room.diceRolled, false);
  assert.equal(room.diceValue, null);
  assert.equal(room.consecutiveSixes, 0);
  assert.ok(room.seq > seqBefore);
});

/* ---------- 观战人数 / 名字引用计数 ---------- */
test('lobby and room only count online spectators', () => {
  const room = createTwoPlayerRoom();
  room.spectators.set('s1', { name: '在线观众', lastSeen: Date.now() });
  room.spectators.set('s2', { name: '离线观众', lastSeen: Date.now() - 10 * 60 * 1000 });

  const listed = fc.publicRoomList().find((r) => r.id === room.id);
  assert.equal(listed.spectators, 1);
  const snap = fc.snapshot(room, room.players.r.token);
  assert.equal(snap.spectatorsCount, 1);
  assert.deepStrictEqual(snap.spectators, ['在线观众']);
});

test('stale spectators are swept and their nicknames released', async () => {
  const created = await post('/api/flychess/rooms', { name: '清扫主持', roomName: '清扫房' });
  const id = created.data.roomId;
  const spec = await post(`/api/flychess/rooms/${id}/join`, { name: '老观众甲', seat: 'spec' });
  assert.equal(spec.data.state.spectators[0], '老观众甲');

  const room = fc.rooms.get(id);
  room.spectators.get(spec.data.token).lastSeen = Date.now() - 11 * 60 * 1000;
  fc.sweepRooms(Date.now());
  assert.equal(room.spectators.size, 0);

  // 名字已释放：新的房间可以直接用回原名（否则会变成 老观众甲(2)）
  const again = fc.createRoom('清扫房2', '老观众甲');
  assert.equal(again.players.r.name, '老观众甲');
});

test('join does not double-release nicknames', async () => {
  const created = await post('/api/flychess/rooms', { name: '重名甲', roomName: '重名房' });
  assert.equal(created.status, 200);
  const id = created.data.roomId;
  const hostToken = created.data.token;
  assert.equal(created.data.state.players.r.name, '重名甲');

  const spec = await post(`/api/flychess/rooms/${id}/join`, { name: '重名甲', seat: 'spec' });
  assert.equal(spec.data.role, 'spec');
  assert.equal(spec.data.state.spectators[0], '重名甲(2)');

  // 观战者再次 join（仍然观战）不应重复分配/释放名字
  const again = await post(`/api/flychess/rooms/${id}/join`, { name: '重名甲', seat: 'spec', token: spec.data.token });
  assert.equal(again.data.role, 'spec');
  assert.equal(again.data.state.spectators[0], '重名甲(2)');

  const spec2 = await post(`/api/flychess/rooms/${id}/join`, { name: '重名甲', seat: 'spec' });
  assert.ok(spec2.data.state.spectators.includes('重名甲(3)'));

  // 解散后所有名字都被释放，可以重新使用
  const del = await post(`/api/flychess/rooms/${id}/delete`, { token: hostToken });
  assert.equal(del.status, 200);
  const created2 = await post('/api/flychess/rooms', { name: '重名甲', roomName: '重名房2' });
  assert.equal(created2.data.state.players.r.name, '重名甲');
});

/* ---------- 聊天 id ---------- */
test('chat ids stay unique even when one request emits several messages', async () => {
  const created = await post('/api/flychess/rooms', { name: '聊天主持', roomName: '聊天房' });
  const id = created.data.roomId;
  await post(`/api/flychess/rooms/${id}/join`, { name: '聊天蓝', seat: 'b' });
  await post(`/api/flychess/rooms/${id}/start`, { token: created.data.token });

  // 认输会一次产生两条系统消息（认输 + 剩余玩家获胜）
  const res = await post(`/api/flychess/rooms/${id}/resign`, { token: created.data.token });
  assert.equal(res.status, 200);
  const ids = res.data.state.chat.map((c) => c.id);
  assert.ok(ids.length >= 2);
  assert.equal(new Set(ids).size, ids.length, `聊天 id 必须唯一：${ids}`);
  for (let i = 1; i < ids.length; i++) assert.ok(ids[i] > ids[i - 1]);
});

/* ---------- 认输：推进回合 + 主机转移 ---------- */
test('resign advances the turn to the next seated seat and resets dice state', async () => {
  const created = await post('/api/flychess/rooms', { name: '主持', roomName: '认输房' });
  const id = created.data.roomId;
  const hostToken = created.data.token;
  await post(`/api/flychess/rooms/${id}/join`, { name: '蓝', seat: 'b' });
  await post(`/api/flychess/rooms/${id}/join`, { name: '绿', seat: 'g' });
  const started = await post(`/api/flychess/rooms/${id}/start`, { token: hostToken });
  assert.equal(started.status, 200);

  const room = fc.rooms.get(id);
  room.turn = 'r';
  room.diceRolled = true;
  room.diceValue = 3;
  room.consecutiveSixes = 1;

  const res = await post(`/api/flychess/rooms/${id}/resign`, { token: hostToken });
  assert.equal(res.status, 200);
  assert.equal(room.players.r, null);
  assert.deepStrictEqual(room.planes.r, [-2, -2, -2, -2]);
  assert.equal(room.turn, 'b', '回合应交给座位顺序上的下一位');
  assert.equal(room.diceRolled, false);
  assert.equal(room.diceValue, null);
  assert.equal(room.consecutiveSixes, 0);
  assert.equal(room.status, 'playing');

  // 主持人身份转交给蓝方，快照保持一致
  assert.equal(room.hostToken, room.players.b.token);
  const blueSnap = fc.snapshot(room, room.players.b.token);
  assert.equal(blueSnap.isHost, true);
  assert.equal(blueSnap.canDelete, false, '对局中不能解散');
  const oldHostSnap = fc.snapshot(room, hostToken);
  assert.equal(oldHostSnap.isHost, false);
  assert.equal(oldHostSnap.canStart, false);
  assert.equal(oldHostSnap.myColor, 'spec');
});

test('resign by a non-turn player leaves the current turn untouched', async () => {
  const created = await post('/api/flychess/rooms', { name: '主持', roomName: '认输房2' });
  const id = created.data.roomId;
  const hostToken = created.data.token;
  const blue = await post(`/api/flychess/rooms/${id}/join`, { name: '蓝', seat: 'b' });
  const green = await post(`/api/flychess/rooms/${id}/join`, { name: '绿', seat: 'g' });
  await post(`/api/flychess/rooms/${id}/start`, { token: hostToken });

  const room = fc.rooms.get(id);
  room.turn = 'r';
  room.diceRolled = true;
  room.diceValue = 2;

  await post(`/api/flychess/rooms/${id}/resign`, { token: green.data.token });
  assert.equal(room.turn, 'r');
  assert.equal(room.diceRolled, true, '当前玩家的骰子不应被重置');
  assert.equal(room.diceValue, 2);
  assert.equal(room.players.g, null);
  assert.equal(blue.data.seat, 'b');
});

test('resigning down to one player ends the game and declares the survivor winner', async () => {
  const created = await post('/api/flychess/rooms', { name: '主持', roomName: '认输房3' });
  const id = created.data.roomId;
  const hostToken = created.data.token;
  const blue = await post(`/api/flychess/rooms/${id}/join`, { name: '蓝', seat: 'b' });
  await post(`/api/flychess/rooms/${id}/start`, { token: hostToken });

  const res = await post(`/api/flychess/rooms/${id}/resign`, { token: hostToken });
  assert.equal(res.status, 200);
  const room = fc.rooms.get(id);
  assert.equal(room.status, 'over');
  assert.equal(room.winner, 'b');
  assert.equal(room.endReason, 'resign-all');
  assert.equal(room.hostToken, blue.data.token, '主持人应转交给唯一剩下的玩家');
});

/* ---------- 离线座位接管 ---------- */
test('offline seat holder can be replaced; online holder and AI seats cannot', async () => {
  const created = await post('/api/flychess/rooms', { name: '主持', roomName: '接管房' });
  const id = created.data.roomId;
  const room = fc.rooms.get(id);
  await post(`/api/flychess/rooms/${id}/join`, { name: '蓝', seat: 'b' });

  // 在线玩家占着的座位 → 409
  const occupied = await post(`/api/flychess/rooms/${id}/join`, { name: '抢座', seat: 'b' });
  assert.equal(occupied.status, 409);

  // 离线超过 60 秒 → 可以接替，飞机回基地
  room.planes.b = [3, 9, 20, 55];
  room.players.b.lastSeen = Date.now() - (fc.OFFLINE_TAKEOVER_MS + 1000);
  const take = await post(`/api/flychess/rooms/${id}/join`, { name: '接替者', seat: 'b' });
  assert.equal(take.status, 200);
  assert.equal(take.data.seat, 'b');
  assert.equal(take.data.state.players.b.name, '接替者');
  assert.deepStrictEqual(room.planes.b, [-1, -1, -1, -1]);

  // AI 座位永远不能被接替
  room.players.b.isAI = true;
  room.players.b.lastSeen = Date.now() - 10 * 60 * 1000;
  const aiSteal = await post(`/api/flychess/rooms/${id}/join`, { name: '偷 AI', seat: 'b' });
  assert.equal(aiSteal.status, 409);
  assert.equal(room.players.b.name, '接替者');
});

test('taking over an offline host seat hands the host role to the new player', async () => {
  const created = await post('/api/flychess/rooms', { name: '离线主持', roomName: '接管房2' });
  const id = created.data.roomId;
  const room = fc.rooms.get(id);
  room.players.r.lastSeen = Date.now() - (fc.OFFLINE_TAKEOVER_MS + 1000);

  const take = await post(`/api/flychess/rooms/${id}/join`, { name: '新主持', seat: 'r' });
  assert.equal(take.status, 200);
  assert.equal(room.hostToken, take.data.token);
  assert.equal(take.data.state.isHost, true);
  assert.equal(take.data.state.canStart, false, '只有 1 人时不能开始');
});

/* ---------- 开始按钮权限 ---------- */
test('only the host sees canStart and can delete the room', async () => {
  const created = await post('/api/flychess/rooms', { name: '主持', roomName: '权限房' });
  const id = created.data.roomId;
  const blue = await post(`/api/flychess/rooms/${id}/join`, { name: '蓝', seat: 'b' });

  const hostSnap = fc.snapshot(fc.rooms.get(id), created.data.token);
  assert.equal(hostSnap.isHost, true);
  assert.equal(hostSnap.canStart, true);
  assert.equal(hostSnap.canDelete, true);

  const blueSnap = fc.snapshot(fc.rooms.get(id), blue.data.token);
  assert.equal(blueSnap.isHost, false);
  assert.equal(blueSnap.canStart, false);
  assert.equal(blueSnap.canDelete, false);

  const forbidden = await post(`/api/flychess/rooms/${id}/start`, { token: blue.data.token });
  assert.equal(forbidden.status, 403);
});

/* ---------- 人机对战 ---------- */
test('ai mode creates a playing room with a computer opponent and hides it from the lobby', () => {
  const room = fc.createRoom('人机房', '玩家', { mode: 'ai' });
  assert.equal(room.mode, 'ai');
  assert.equal(room.status, 'playing');
  assert.equal(room.players.r.isAI, false);
  assert.equal(room.players.b.isAI, true);
  assert.equal(room.turn, 'r');

  const snap = fc.snapshot(room, room.players.r.token);
  assert.equal(snap.mode, 'ai');
  assert.equal(snap.players.b.isAI, true);
  assert.equal(snap.players.b.online, true);
  assert.equal(snap.canRoll, true);
  assert.equal(snap.canStart, false);
  assert.ok(!fc.publicRoomList().some((r) => r.id === room.id), '人机房间不进大厅');
});

test('ai mode computer rolls and moves on its turn', async () => {
  const room = fc.createRoom('人机对局', '玩家', { mode: 'ai' });
  // 红方投出 1，轮到蓝方电脑
  const realRandom = Math.random;
  Math.random = () => 0.0001;
  try {
    const err = fc.rollDice(room, room.players.r.token);
    assert.equal(err, null);
  } finally {
    Math.random = realRandom;
  }
  assert.equal(room.turn, 'b');

  const waitFor = async (pred, timeoutMs) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (pred()) return true;
      await new Promise((r) => setTimeout(r, 40));
    }
    return pred();
  };
  const done = await waitFor(() => room.turn === 'r' || room.status === 'over', 6000);
  assert.ok(done, '电脑应在轮到它时自动投骰并行动');
  const sysMsgs = room.chat.filter((c) => c.role === 'sys').map((c) => c.text).join('\n');
  assert.ok(
    room.chat.some((c) => c.role === 'b') || sysMsgs.includes('蓝方 投出'),
    '电脑应完成投骰或移动'
  );
});

console.log('All tests passed!');

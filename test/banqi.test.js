'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bn = require('../banqi');

/* ---------- 辅助 ---------- */

function addSecondPlayer(room, name = '乙') {
  room.players.b = { token: 'blue-token', name, lastSeen: Date.now(), color: null, rematch: false };
}

/** 创建一局已定阵营、可自由摆盘的棋局 */
function playingRoom() {
  const room = bn.createRoom('测试棋室', '甲');
  addSecondPlayer(room);
  bn.resetGame(room);
  room.board = new Array(16).fill(null);
  room.colorAssigned = true;
  room.players.a.color = 'r';
  room.players.b.color = 'b';
  room.turn = 'a';
  room.status = 'playing';
  room.idlePlies = 0;
  return room;
}

function put(room, index, animal, color, up = true) {
  room.board[index] = { a: animal, c: color, up };
}

/* ---------- 棋盘与发牌 ---------- */

test('new board has 16 hidden cards, 8 per color, all 8 animals each', () => {
  const room = bn.createRoom('发牌', '甲');
  assert.equal(room.board.length, 16);
  assert.equal(room.status, 'waiting');

  for (const color of bn.COLORS) {
    const cards = room.board.filter((c) => c.c === color);
    assert.equal(cards.length, 8, `${color} 应有 8 张`);
    const animals = cards.map((c) => c.a).sort((x, y) => x - y);
    assert.deepEqual(animals, [0, 1, 2, 3, 4, 5, 6, 7]);
  }
  assert.ok(room.board.every((c) => c && c.up === false));
});

test('cannot play with only one player', () => {
  const room = bn.createRoom('单人', '甲');
  // 未开始，任何操作都无效
  const err = bn.applyFlip(room, 'a', 0);
  assert.ok(err && err.includes('尚未开始'));
  assert.equal(room.status, 'waiting');
});

/* ---------- 吃子矩阵 ---------- */

test('rank suppression: larger animal captures smaller', () => {
  assert.equal(bn.canCapture(6, 5), true); // 虎吃豹
  assert.equal(bn.canCapture(5, 6), false); // 豹不能吃虎
  assert.equal(bn.canCapture(3, 1), true); // 狼吃猫
});

test('mouse beats elephant, elephant cannot beat mouse', () => {
  assert.equal(bn.canCapture(0, 7), true); // 鼠吃象
  assert.equal(bn.canCapture(7, 0), false); // 象不能吃鼠
});

test('elephant beats every other animal', () => {
  for (let a = 1; a <= 6; a++) assert.equal(bn.canCapture(7, a), true);
});

test('same rank is mutual destruction', () => {
  assert.equal(bn.canCapture(4, 4), 'mutual');
  assert.equal(bn.canCapture(0, 0), 'mutual');
});

/* ---------- 翻牌定阵营 ---------- */

test('first flip assigns colors to both players', () => {
  const room = bn.createRoom('定色', '甲');
  addSecondPlayer(room);
  bn.resetGame(room);
  room.board[0] = { a: 5, c: 'b', up: false };

  const err = bn.applyFlip(room, 'a', 0);
  assert.equal(err, null);
  assert.equal(room.colorAssigned, true);
  assert.equal(room.players.a.color, 'b'); // 翻到蓝 → 房主执蓝
  assert.equal(room.players.b.color, 'r');
  assert.equal(room.turn, 'b');
  assert.equal(room.board[0].up, true);
});

test('flipping opponent color reveals it as their piece', () => {
  const room = bn.createRoom('归属', '甲');
  addSecondPlayer(room);
  bn.resetGame(room);
  room.colorAssigned = true;
  room.players.a.color = 'r';
  room.players.b.color = 'b';
  room.turn = 'a';
  room.board[3] = { a: 2, c: 'b', up: false };

  const err = bn.applyFlip(room, 'a', 3);
  assert.equal(err, null);
  assert.equal(room.board[3].c, 'b');
  assert.equal(room.board[3].up, true);
});

test('snapshot never leaks hidden card identities', () => {
  const room = bn.createRoom('防作弊', '甲');
  addSecondPlayer(room);
  bn.resetGame(room);
  const state = bn.snapshot(room, 'blue-token');
  for (const cell of state.board) {
    assert.equal(cell.h, 1);
    assert.equal(cell.a, undefined);
    assert.equal(cell.c, undefined);
  }
});

test('snapshot exposes takeover only for seats offline over 60s', () => {
  const room = bn.createRoom('接替标记', '甲');
  addSecondPlayer(room);
  bn.resetGame(room);

  let state = bn.snapshot(room, 'blue-token');
  assert.equal(state.takeover.a, false);
  assert.equal(state.takeover.b, false);

  room.players.b.lastSeen = Date.now() - 61 * 1000;
  state = bn.snapshot(room, 'blue-token');
  assert.equal(state.takeover.a, false);
  assert.equal(state.takeover.b, true);
});

test('lobby and room view both count only online spectators', () => {
  const room = bn.createRoom('观战计数', '甲');
  room.spectators.set('s-online', { name: '在线观众', lastSeen: Date.now() });
  room.spectators.set('s-stale', { name: '离线观众', lastSeen: Date.now() - 10 * 60 * 1000 });

  const listed = bn.publicRoomList().find((r) => r.id === room.id);
  assert.equal(listed.spectators, 1);

  const state = bn.snapshot(room, 's-online');
  assert.equal(state.spectatorsCount, 1);
  assert.deepEqual(state.spectators, ['在线观众']);
});

test('chat entries carry the sender colour and unique ids', () => {
  const room = bn.createRoom('弹幕', '甲');
  addSecondPlayer(room);
  bn.resetGame(room);
  room.board[0] = { a: 5, c: 'b', up: false };

  // 一次请求里产生多条消息（翻牌 + 结束判定）时 id 也不能重复
  bn.applyFlip(room, 'a', 0);
  const ids = room.chat.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (let i = 1; i < ids.length; i++) assert.ok(ids[i] > ids[i - 1], 'id 必须递增');

  const flipMsg = room.chat.find((c) => c.role === 'a');
  assert.equal(flipMsg.color, 'b');
  assert.equal(flipMsg.slot, 'a');

  // 重开后旧消息颜色不变
  room.players.a.color = 'r';
  room.players.b.color = 'b';
  assert.equal(room.chat.find((c) => c.role === 'a').color, 'b');
});

/* ---------- 移动与吃子 ---------- */

test('moving onto an adjacent enemy captures it', () => {
  const room = playingRoom();
  put(room, 0, 6, 'r'); // 红虎
  put(room, 1, 2, 'b'); // 蓝狗
  const err = bn.applyMove(room, 'a', 0, 1);
  assert.equal(err, null);
  assert.equal(room.board[1].c, 'r');
  assert.equal(room.board[1].a, 6);
  assert.equal(room.board[0], null);
});

test('cannot move onto a face-down card', () => {
  const room = playingRoom();
  put(room, 0, 6, 'r');
  put(room, 1, 2, 'b', false);
  const err = bn.applyMove(room, 'a', 0, 1);
  assert.ok(err && err.includes('暗棋'));
  assert.equal(room.board[0].a, 6);
});

test('cannot move onto own piece', () => {
  const room = playingRoom();
  put(room, 0, 6, 'r');
  put(room, 1, 2, 'r');
  const err = bn.applyMove(room, 'a', 0, 1);
  assert.ok(err && err.includes('己方'));
});

test('cannot move diagonally or more than one cell', () => {
  const room = playingRoom();
  put(room, 0, 6, 'r');
  let err = bn.applyMove(room, 'a', 0, 5);
  assert.ok(err && err.includes('上下左右'));
  err = bn.applyMove(room, 'a', 0, 2);
  assert.ok(err && err.includes('上下左右'));
});

test('weak animal cannot capture stronger enemy', () => {
  const room = playingRoom();
  put(room, 0, 1, 'r'); // 红猫
  put(room, 1, 5, 'b'); // 蓝豹
  const err = bn.applyMove(room, 'a', 0, 1);
  assert.ok(err && err.includes('等级'));
});

test('elephant cannot capture mouse but mouse can capture elephant', () => {
  const room = playingRoom();
  put(room, 0, 7, 'r'); // 红象
  put(room, 1, 0, 'b'); // 蓝鼠
  let err = bn.applyMove(room, 'a', 0, 1);
  assert.ok(err && err.includes('等级'));

  room.turn = 'b';
  err = bn.applyMove(room, 'b', 1, 0);
  assert.equal(err, null);
  assert.equal(room.board[0].c, 'b');
  assert.equal(room.board[0].a, 0);
});

test('same rank collision removes both pieces', () => {
  const room = playingRoom();
  put(room, 0, 4, 'r');
  put(room, 1, 4, 'b');
  const err = bn.applyMove(room, 'a', 0, 1);
  assert.equal(err, null);
  assert.equal(room.board[0], null);
  assert.equal(room.board[1], null);
});

/* ---------- 胜负 ---------- */

test('capturing the last enemy piece wins by wipeout', () => {
  const room = playingRoom();
  put(room, 0, 7, 'r'); // 红象
  put(room, 1, 1, 'b'); // 蓝猫（唯一棋子）
  bn.applyMove(room, 'a', 0, 1);
  assert.equal(room.status, 'over');
  assert.equal(room.winner, 'r');
  assert.equal(room.endReason, 'wipeout');
});

test('stalemate: immobilized opponent with no hidden cards loses', () => {
  const room = playingRoom();
  // 蓝猫被四只红象围死在中心
  put(room, 5, 1, 'b');
  put(room, 1, 7, 'r');
  put(room, 4, 7, 'r');
  put(room, 6, 7, 'r');
  put(room, 9, 7, 'r');
  // 红方另有一只象从 8 走到 12（外侧空格），不破坏包围
  put(room, 8, 7, 'r');

  const err = bn.applyMove(room, 'a', 8, 12);
  assert.equal(err, null);
  assert.equal(room.status, 'over');
  assert.equal(room.winner, 'r');
  assert.equal(room.endReason, 'stalemate');
});

test('idle limit ends the game in a draw', () => {
  const room = playingRoom();
  room.idlePlies = bn.IDLE_LIMIT - 1;
  put(room, 0, 6, 'r');
  put(room, 3, 0, 'b');
  put(room, 15, 7, 'b');
  const err = bn.applyMove(room, 'a', 0, 1);
  assert.equal(err, null);
  assert.equal(room.status, 'over');
  assert.equal(room.winner, 'draw');
  assert.equal(room.endReason, 'idle');
});

/* ---------- HTTP 端到端 ---------- */

test('api e2e: create, join, flip, chat, spectate, resign', async (t) => {
  const { startServer, stopServer } = require('../server');
  const PORT = 18077;
  await startServer(PORT, '127.0.0.1');
  t.after(() => stopServer());
  const base = `http://127.0.0.1:${PORT}`;

  const jsonPost = (path, body) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

  // 创建（1 人，不能开局）
  const created = await jsonPost('/api/banqi/rooms', { name: '甲', roomName: 'E2E 棋室' });
  assert.equal(created.ok, true);
  assert.equal(created.state.status, 'waiting');
  assert.equal(created.state.numPlayers, 1);

  // 第二人加入 → 自动开局
  const joined = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, { name: '乙' });
  assert.equal(joined.ok, true);
  assert.equal(joined.slot, 'b');
  assert.equal(joined.state.status, 'playing');
  assert.equal(joined.state.colorAssigned, false);

  // 房主先翻牌定阵营
  const flipped = await jsonPost(`/api/banqi/rooms/${created.roomId}/flip`, {
    token: created.token,
    index: 0,
  });
  assert.equal(flipped.ok, true);
  assert.equal(flipped.state.colorAssigned, true);
  assert.equal(flipped.state.turn, 'b');
  assert.ok(['r', 'b'].includes(flipped.state.myColor));

  // 观战者
  const spec = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, { name: '丙' });
  assert.equal(spec.slot, 'spec');
  assert.equal(spec.state.numPlayers, 2);

  // 聊天
  const chatted = await jsonPost(`/api/banqi/rooms/${created.roomId}/chat`, {
    token: joined.token,
    text: '这局有意思',
  });
  assert.equal(chatted.ok, true);

  // 大厅列表
  const lobby = await fetch(base + '/api/banqi/rooms').then((r) => r.json());
  assert.equal(lobby.ok, true);
  assert.ok(lobby.rooms.some((r) => r.id === created.roomId && r.numPlayers === 2));

  // 认输
  const resigned = await jsonPost(`/api/banqi/rooms/${created.roomId}/resign`, { token: joined.token });
  assert.equal(resigned.ok, true);
  assert.equal(resigned.state.status, 'over');
  assert.equal(resigned.state.endReason, 'resign');
  assert.ok(['r', 'b'].includes(resigned.state.winner));
  assert.equal(resigned.state.winnerSlot, 'a');
});

test('api e2e: resign before the first flip does not invent a colour', async (t) => {
  const { startServer, stopServer } = require('../server');
  const server = await startServer(0, '127.0.0.1');
  t.after(() => stopServer());
  const base = `http://127.0.0.1:${server.address().port}`;

  const jsonPost = (path, body) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

  const created = await jsonPost('/api/banqi/rooms', { name: '认输甲', roomName: '首翻前认输' });
  const joined = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, { name: '认输乙' });
  assert.equal(joined.state.colorAssigned, false);

  const resigned = await jsonPost(`/api/banqi/rooms/${created.roomId}/resign`, { token: created.token });
  assert.equal(resigned.ok, true);
  assert.equal(resigned.state.status, 'over');
  assert.equal(resigned.state.endReason, 'resign');
  // 阵营未定：不能宣布某个颜色获胜，只能按座位宣布
  assert.equal(resigned.state.winner, null);
  assert.equal(resigned.state.winnerSlot, 'b');
  assert.equal(resigned.state.players.a.color, null);
  assert.equal(resigned.state.players.b.color, null);

  const last = resigned.state.chat[resigned.state.chat.length - 1];
  assert.ok(last.text.includes('认输乙'), '应点名获胜座位');
  assert.ok(!last.text.includes('红方') && !last.text.includes('蓝方'), '不应出现无人持有的颜色');
});

test('api e2e: seat offline over 60s can be taken over, online seat cannot', async (t) => {
  const { startServer, stopServer } = require('../server');
  const server = await startServer(0, '127.0.0.1');
  t.after(() => stopServer());
  const base = `http://127.0.0.1:${server.address().port}`;

  const jsonPost = (path, body) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

  const created = await jsonPost('/api/banqi/rooms', { name: '接替甲', roomName: '接替棋室' });
  const joined = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, { name: '接替乙' });
  assert.equal(joined.slot, 'b');

  // 观战者
  const spec = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, { name: '接替丙' });
  assert.equal(spec.slot, 'spec');
  const room = bn.rooms.get(created.roomId);
  assert.equal(room.spectators.get(spec.token).name, '接替丙');

  // 座位持有者在线 → 指定座位入座被拒绝
  const refused = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, {
    token: spec.token,
    name: '接替丙',
    seat: 'b',
  });
  assert.equal(refused.ok, false);
  assert.ok(refused.error.includes('占用'));

  // 房主翻牌定阵营，接替者必须继承该座位的阵营
  const flipped = await jsonPost(`/api/banqi/rooms/${created.roomId}/flip`, {
    token: created.token,
    index: 0,
  });
  const seatColor = flipped.state.players.b.color;
  assert.ok(seatColor);

  room.players.b.lastSeen = Date.now() - 61 * 1000;

  const taken = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, {
    token: spec.token,
    name: '接替丙',
    seat: 'b',
  });
  assert.equal(taken.ok, true);
  assert.equal(taken.slot, 'b');
  assert.equal(room.players.b.name, '接替丙');
  assert.equal(room.players.b.color, seatColor, '接替者继承阵营');
  assert.equal(room.spectators.has(spec.token), false, '观战身份应被移除');
  assert.ok(room.chat.some((c) => c.role === 'sys' && c.text.includes('接替')), '应发出接替系统消息');

  // 原持有者的 token 失效，不再占座
  const oldState = bn.snapshot(room, joined.token);
  assert.notEqual(oldState.mySlot, 'b');

  // 原昵称已释放：新来者可以直接用「接替乙」
  const again = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, { name: '接替乙' });
  assert.equal(again.slot, 'spec');
  assert.equal(room.spectators.get(again.token).name, '接替乙');
});

/* ---------- 人机对战 ---------- */

test('ai mode creates a playing room with a computer opponent that cannot be taken over', () => {
  const room = bn.createRoom('人机构', '玩家', { mode: 'ai' });
  assert.equal(room.mode, 'ai');
  assert.equal(room.status, 'playing');
  assert.equal(room.turn, 'a');
  assert.equal(room.players.b.isAI, true);

  const hostToken = room.players.a.token;
  const state = bn.snapshot(room, hostToken);
  assert.equal(state.mode, 'ai');
  assert.equal(state.mySlot, 'a');
  assert.equal(state.players.b.isAI, true);
  assert.equal(state.players.b.online, true);
  assert.equal(state.takeover.b, false, '电脑座位不可被接替');
  assert.equal(state.canFlip, true);
  assert.ok(!bn.publicRoomList().some((r) => r.id === room.id), '人机房间不进大厅');
});

test('ai mode computer responds automatically after the human moves', async () => {
  const room = bn.createRoom('人机对局', '玩家', { mode: 'ai' });
  assert.equal(bn.applyFlip(room, 'a', 0), null);
  assert.equal(room.turn, 'b');

  const waitFor = async (pred, timeoutMs) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (pred()) return true;
      await new Promise((r) => setTimeout(r, 40));
    }
    return pred();
  };
  const done = await waitFor(() => room.turn === 'a' || room.status === 'over', 3000);
  assert.ok(done, '电脑应在回合内自动行动');
  assert.equal(room.moveCount, 2, '人类翻牌 + 电脑行动');
});

test('api e2e: chat ids stay unique and monotonic within a room', async (t) => {
  const { startServer, stopServer } = require('../server');
  const server = await startServer(0, '127.0.0.1');
  t.after(() => stopServer());
  const base = `http://127.0.0.1:${server.address().port}`;

  const jsonPost = (path, body) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then((r) => r.json());

  const created = await jsonPost('/api/banqi/rooms', { name: '弹幕甲', roomName: '弹幕 id' });
  const joined = await jsonPost(`/api/banqi/rooms/${created.roomId}/join`, { name: '弹幕乙' });

  // 入座 + 开局：同一请求内的两条系统消息 id 不能重复
  const firstIds = joined.state.chat.map((c) => c.id);
  assert.ok(firstIds.length >= 2);
  assert.equal(new Set(firstIds).size, firstIds.length);

  await jsonPost(`/api/banqi/rooms/${created.roomId}/chat`, { token: joined.token, text: '你好' });
  const synced = await fetch(
    `${base}/api/banqi/rooms/${created.roomId}/sync?token=${encodeURIComponent(joined.token)}&since=0`
  ).then((r) => r.json());

  const ids = synced.state.chat.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (let i = 1; i < ids.length; i++) assert.ok(ids[i] > ids[i - 1], 'id 必须递增');
});


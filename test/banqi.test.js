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
});

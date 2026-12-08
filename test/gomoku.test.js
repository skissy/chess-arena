'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  newBoard, findWin, createRoom, applyMove, undoFor,
  handleGomokuApi, rooms, startMaintenance, stopMaintenance,
} = require('../gomoku');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 用假的 req/res 直接驱动 gomoku 的 API 路由 */
function callApi(method, url, body) {
  const u = new URL(url, 'http://localhost');
  const req = new EventEmitter();
  req.method = method;
  req.headers = {};
  req.socket = { remoteAddress: '127.0.0.1' };
  const res = {
    destroyed: false,
    statusCode: 0,
    payload: null,
    writeHead(code) { this.statusCode = code; },
    end(chunk) { this.payload = chunk ? JSON.parse(String(chunk)) : null; },
    once() {},
    off() {},
  };
  const done = handleGomokuApi(req, res, u.pathname, u.searchParams);
  process.nextTick(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)));
    if (method === 'POST') req.emit('end');
  });
  return done.then(() => res);
}

test('findWin returns a horizontal win ordered from one extreme to the other', () => {
  const board = newBoard();
  for (const x of [3, 4, 6, 7]) board[7][x] = 'b';
  board[7][5] = 'b';
  assert.deepStrictEqual(findWin(board, 5, 7, 'b'), [[3, 7], [4, 7], [5, 7], [6, 7], [7, 7]]);
});

test('findWin orders diagonal and overline cells in board coordinates', () => {
  const board = newBoard();
  for (let i = 0; i < 6; i += 1) board[2 + i][4 + i] = 'w';
  assert.deepStrictEqual(findWin(board, 7, 5, 'w'), [
    [4, 2], [5, 3], [6, 4], [7, 5], [8, 6], [9, 7],
  ]);
});

test('findWin ignores a broken line', () => {
  const board = newBoard();
  for (const x of [3, 4, 6, 7]) board[7][x] = 'b';
  assert.equal(findWin(board, 4, 7, 'b'), null);
});

test('gomoku undo rolls back two plies to the requester', () => {
  const room = createRoom('undo', 'black');
  room.players.w = { token: 'white', name: 'white', lastSeen: Date.now() };
  room.status = 'playing';
  assert.equal(applyMove(room, 'b', 7, 7), null);
  assert.equal(applyMove(room, 'w', 8, 8), null);
  assert.equal(room.moveCount, 2);

  assert.equal(undoFor(room, 'b'), null);
  assert.equal(room.moveCount, 0);
  assert.equal(room.moves.length, 0);
  assert.equal(room.turn, 'b');
  assert.equal(room.undoUsed.b, 1);
  assert.equal(room.board[7][7], null);
  assert.equal(room.board[8][8], null);
});

test('gomoku undo rejects a player who has not moved yet', () => {
  const room = createRoom('undo', 'black');
  room.players.w = { token: 'white', name: 'white', lastSeen: Date.now() };
  room.status = 'playing';
  assert.equal(undoFor(room, 'w'), '你还没有落过子，无法悔棋');
});

test('an AI seat can never be taken over by a human', async () => {
  const room = createRoom('ai-seat', 'host', { mode: 'ai', aiLevel: 'easy', humanColor: 'b' });
  assert.equal(room.players.w.isAI, true);
  // 电脑座位的 lastSeen 不会刷新：超过 60 秒后旧逻辑会把它当成空座
  room.players.w.lastSeen = Date.now() - 120 * 1000;

  const res = await callApi('POST', `/api/gomoku/rooms/${room.id}/join`, { name: 'intruder', seat: 'w' });
  assert.equal(res.statusCode, 409);
  assert.equal(res.payload.ok, false);
  assert.equal(room.players.w.isAI, true);
  assert.equal(room.players.w.name, '电脑·白子');
  assert.equal(room.mode, 'ai');

  // auto 也不会落到电脑座位上，只能观战
  const auto = await callApi('POST', `/api/gomoku/rooms/${room.id}/join`, { name: 'intruder', seat: 'auto' });
  assert.equal(auto.statusCode, 200);
  assert.equal(auto.payload.role, 'spec');
  assert.equal(room.players.w.isAI, true);
  assert.equal(room.players.b.name, 'host');
});

test('a seat held by a human who has been offline for over a minute can still be taken over', async () => {
  const room = createRoom('takeover', 'host');
  room.players.w = { token: 'white-token', name: 'white', lastSeen: Date.now() - 120 * 1000 };

  const res = await callApi('POST', `/api/gomoku/rooms/${room.id}/join`, { name: 'newcomer', seat: 'w' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.role, 'w');
  assert.equal(room.players.w.name, 'newcomer');

  // 仍在线的座位依旧拒绝入座
  const again = await callApi('POST', `/api/gomoku/rooms/${room.id}/join`, { name: 'other', seat: 'w' });
  assert.equal(again.statusCode, 409);
});

test('system messages emitted in one request get unique increasing chat ids', async () => {
  const room = createRoom('chat-ids', 'host');
  room.players.w = { token: 'white-token', name: 'white', lastSeen: Date.now() - 120 * 1000 };
  room.spectators.set('spec-token', { name: 'watcher', lastSeen: Date.now() });

  // 观战者接替离线白座：一次请求内产生「离线超时」和「执白入座」两条系统消息
  const res = await callApi('POST', `/api/gomoku/rooms/${room.id}/join`, {
    token: 'spec-token', name: 'watcher', seat: 'w',
  });
  assert.equal(res.statusCode, 200);
  assert.equal(room.chat.length, 2);
  const ids = room.chat.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids[1] > ids[0], `chat ids must increase: ${ids}`);
  assert.deepStrictEqual(res.payload.state.chat.map((m) => m.id), ids);
});

test('deleting an AI room cancels the pending AI move', async () => {
  const room = createRoom('ai-delete', 'host', { mode: 'ai', aiLevel: 'easy', humanColor: 'w' });
  assert.ok(room.aiTimer, 'AI should have a pending move when it opens the game');

  const res = await callApi('POST', `/api/gomoku/rooms/${room.id}/delete`, { token: room.hostToken });
  assert.equal(res.statusCode, 200);
  assert.equal(room.aiTimer, null);
  assert.equal(rooms.has(room.id), false);

  await sleep(700); // easy 难度思考 500ms
  assert.equal(room.moveCount, 0, 'a deleted room must not keep playing');
});

test('room expiry cancels the AI timer and the spectator sweep releases nicknames', async () => {
  // expert 的思考时间是 2.5s，保证回收发生在 AI 落子（会刷新 lastActive）之前
  const stale = createRoom('ai-ttl', 'host', { mode: 'ai', aiLevel: 'expert', humanColor: 'w' });
  stale.lastActive = Date.now() - 3 * 60 * 60 * 1000 - 1000;
  assert.ok(stale.aiTimer);

  const live = createRoom('spec-sweep', 'host2');
  const joined = await callApi('POST', `/api/gomoku/rooms/${live.id}/join`, { name: '旁观者甲', seat: 'spec' });
  assert.equal(joined.payload.role, 'spec');
  live.spectators.get(joined.payload.token).lastSeen = Date.now() - 11 * 60 * 1000;

  startMaintenance();
  await sleep(1300);
  stopMaintenance();

  assert.equal(rooms.has(stale.id), false);
  assert.equal(stale.aiTimer, null);
  assert.equal(stale.moveCount, 0);
  assert.equal(live.spectators.size, 0);

  // 昵称引用计数已释放，同名用户不会被打上 (2) 后缀
  const again = await callApi('POST', `/api/gomoku/rooms/${live.id}/join`, { name: '旁观者甲', seat: 'spec' });
  assert.equal(again.payload.state.spectators[0], '旁观者甲');
});

test('the lobby counts only online spectators', async () => {
  const room = createRoom('lobby-spec', 'host');
  room.spectators.set('on', { name: 'online', lastSeen: Date.now() });
  room.spectators.set('off', { name: 'offline', lastSeen: Date.now() - 60 * 1000 });

  const res = await callApi('GET', '/api/gomoku/rooms');
  const entry = res.payload.rooms.find((r) => r.id === room.id);
  assert.equal(entry.spectators, 1);
});

test('ai transposition table keys include the search root perspective', () => {
  const { boardKey } = require('../ai-gomoku');
  const board = newBoard();
  board[7][7] = 'b';
  assert.notEqual(boardKey(board, 'w', 'b'), boardKey(board, 'w', 'w'));
  assert.equal(boardKey(board, 'w', 'b'), boardKey(board, 'w', 'b'));
});

test('an ai search is not contaminated by an earlier search from the other perspective', () => {
  const freshAI = () => {
    const p = require.resolve('../ai-gomoku');
    delete require.cache[p];
    return require('../ai-gomoku');
  };
  const pos = freshAI().newBoard();
  for (const [x, y, c] of [
    [3, 4, 'w'], [5, 4, 'b'], [11, 4, 'b'], [6, 6, 'b'], [4, 7, 'w'],
    [8, 9, 'w'], [7, 10, 'b'], [10, 10, 'b'], [6, 11, 'w'], [7, 11, 'w'],
  ]) pos[y][x] = c;

  const clean = freshAI().chooseMove(pos, 'w', 'normal');

  const dirtyMod = freshAI();
  const parent = pos.map((row) => row.slice());
  parent[10][7] = null; // 少一颗黑子：黑方视角的搜索会走到同一局面
  dirtyMod.chooseMove(parent, 'b', 'hard');

  assert.deepStrictEqual(dirtyMod.chooseMove(pos, 'w', 'normal'), clean);
});

test('the expert ai search still answers quickly on a mid-game position', () => {
  const ai = require('../ai-gomoku');
  const pos = ai.newBoard();
  for (const [x, y, c] of [
    [3, 4, 'w'], [5, 4, 'b'], [11, 4, 'b'], [6, 6, 'b'], [4, 7, 'w'],
    [8, 9, 'w'], [7, 10, 'b'], [10, 10, 'b'], [6, 11, 'w'], [7, 11, 'w'],
  ]) pos[y][x] = c;

  const t0 = process.hrtime.bigint();
  const move = ai.chooseMove(pos, 'w', 'expert');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  assert.ok(Array.isArray(move) && move.length === 2);
  assert.equal(pos[move[1]][move[0]], null, 'the ai must play on an empty point');
  assert.ok(ms < 500, `expert search took ${ms.toFixed(1)}ms`);
});

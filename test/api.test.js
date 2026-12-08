'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { server, startServer, stopServer, rooms } = require('../server');

let base;

test.before(async () => {
  await startServer(0, '127.0.0.1');
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => stopServer());

async function request(path, { method = 'GET', body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function post(path, body) {
  return request(path, { method: 'POST', body });
}

test('Xiangqi spectator can take a seat and rematch requires game over', async () => {
  const created = await post('/api/rooms', { name: 'red' });
  const id = created.data.roomId;
  const spectator = await post(`/api/rooms/${id}/join`, { name: 'guest', seat: 'spec' });
  const promoted = await post(`/api/rooms/${id}/join`, { name: 'guest', seat: 'b', token: spectator.data.token });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.data.role, 'b');
  assert.equal(promoted.data.state.players.b.name, 'guest');
  assert.equal(promoted.data.state.spectatorsCount, 0);

  const early = await post(`/api/rooms/${id}/rematch`, { token: created.data.token });
  assert.equal(early.status, 400);
  await post(`/api/rooms/${id}/resign`, { token: created.data.token });
  await post(`/api/rooms/${id}/rematch`, { token: created.data.token });
  const restarted = await post(`/api/rooms/${id}/rematch`, { token: spectator.data.token });
  assert.equal(restarted.status, 200);
  assert.equal(restarted.data.state.status, 'playing');
  assert.equal(restarted.data.state.moveCount, 0);
});

test('Gomoku promotion and ordered winning line work through the API', async () => {
  const created = await post('/api/gomoku/rooms', { name: 'black' });
  const id = created.data.roomId;
  const spectator = await post(`/api/gomoku/rooms/${id}/join`, { name: 'white', seat: 'spec' });
  const white = await post(`/api/gomoku/rooms/${id}/join`, { name: 'white', seat: 'w', token: spectator.data.token });
  assert.equal(white.data.role, 'w');
  const early = await post(`/api/gomoku/rooms/${id}/rematch`, { token: created.data.token });
  assert.equal(early.status, 400);

  const tokens = { b: created.data.token, w: white.data.token };
  const moves = [['b',3,7],['w',0,0],['b',4,7],['w',0,1],['b',6,7],['w',0,2],['b',7,7],['w',0,3]];
  for (const [color, x, y] of moves) {
    const result = await post(`/api/gomoku/rooms/${id}/move`, { token: tokens[color], x, y });
    assert.equal(result.status, 200);
  }
  const final = await post(`/api/gomoku/rooms/${id}/move`, { token: tokens.b, x: 5, y: 7 });
  assert.equal(final.data.state.status, 'over');
  assert.deepStrictEqual(final.data.state.winLine, [[3,7],[4,7],[5,7],[6,7],[7,7]]);
});

test('AI undo applies immediately and is limited to three uses', async () => {
  const created = await post('/api/rooms', { name: 'human', mode: 'ai', humanColor: 'r' });
  const id = created.data.roomId;
  const token = created.data.token;
  for (let i = 0; i < 3; i += 1) {
    const moved = await post(`/api/rooms/${id}/move`, { token, from: [7, 1], to: [7, 4] });
    assert.equal(moved.status, 200);
    const undone = await post(`/api/rooms/${id}/undo`, { token, action: 'request' });
    assert.equal(undone.status, 200);
    assert.equal(undone.data.state.moveCount, 0);
    assert.equal(undone.data.state.undo.remaining, 2 - i);
  }
  await post(`/api/rooms/${id}/move`, { token, from: [7, 1], to: [7, 4] });
  const fourth = await post(`/api/rooms/${id}/undo`, { token, action: 'request' });
  assert.equal(fourth.status, 400);
});

test('multiplayer undo requires opponent approval', async () => {
  const created = await post('/api/rooms', { name: 'red' });
  const id = created.data.roomId;
  const joined = await post(`/api/rooms/${id}/join`, { name: 'black', seat: 'b' });
  const redToken = created.data.token;
  const blackToken = joined.data.token;

  await post(`/api/rooms/${id}/move`, { token: redToken, from: [7, 1], to: [7, 4] });
  await post(`/api/rooms/${id}/move`, { token: blackToken, from: [2, 1], to: [2, 4] });

  const requested = await post(`/api/rooms/${id}/undo`, { token: redToken, action: 'request' });
  assert.equal(requested.status, 200);
  assert.equal(requested.data.state.undo.pending.by, 'r');
  assert.equal(requested.data.state.undo.pending.canRespond, false);

  const rejected = await post(`/api/rooms/${id}/undo`, { token: blackToken, action: 'reject' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.state.moveCount, 2);
  assert.equal(rejected.data.state.undo.pending, null);

  await post(`/api/rooms/${id}/undo`, { token: redToken, action: 'request' });
  const accepted = await post(`/api/rooms/${id}/undo`, { token: blackToken, action: 'accept' });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.state.moveCount, 0);
  assert.equal(accepted.data.state.turn, 'r');
  const redView = await request(`/api/rooms/${id}/sync?token=${redToken}`);
  assert.equal(redView.data.state.undo.remaining, 2);
});

test('a new move cancels a pending undo request', async () => {
  const created = await post('/api/rooms', { name: 'red' });
  const id = created.data.roomId;
  const joined = await post(`/api/rooms/${id}/join`, { name: 'black', seat: 'b' });
  const redToken = created.data.token;
  const blackToken = joined.data.token;

  await post(`/api/rooms/${id}/move`, { token: redToken, from: [7, 1], to: [7, 4] });
  await post(`/api/rooms/${id}/undo`, { token: redToken, action: 'request' });
  const moved = await post(`/api/rooms/${id}/move`, { token: blackToken, from: [2, 1], to: [2, 4] });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.state.undo.pending, null);
});

test('spectator count is bounded', async () => {
  const created = await post('/api/rooms', { name: 'host' });
  const id = created.data.roomId;
  for (let i = 0; i < 50; i += 1) {
    const joined = await post(`/api/rooms/${id}/join`, { name: `s${i}`, seat: 'spec' });
    assert.equal(joined.status, 200);
  }
  const rejected = await post(`/api/rooms/${id}/join`, { name: 'overflow', seat: 'spec' });
  assert.equal(rejected.status, 503);
});

test('seat takeover emits two system messages with distinct chat ids', async () => {
  const created = await post('/api/rooms', { name: 'red' });
  const id = created.data.roomId;
  const black = await post(`/api/rooms/${id}/join`, { name: 'black', seat: 'b' });
  const blackToken = black.data.token;

  // 黑方离线超过 60 秒后被接替：同一请求里会连发两条系统消息
  rooms.get(id).players.b.lastSeen = Date.now() - 61 * 1000;
  const takeover = await post(`/api/rooms/${id}/join`, { name: 'newbie', seat: 'auto' });
  assert.equal(takeover.status, 200);
  assert.equal(takeover.data.role, 'b');

  const sys = takeover.data.state.chat.filter((m) => m.role === 'sys');
  const texts = sys.map((m) => m.text);
  assert.ok(texts.some((t) => t.includes('离线超时') && t.includes('newbie')), '应保留"离线超时，座位由 X 接替"');
  assert.ok(texts.some((t) => t.includes('newbie 执黑入座')), '应保留"X 执黑入座"');
  const ids = sys.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length, '聊天 id 必须唯一');
  for (let i = 1; i < ids.length; i += 1) {
    assert.ok(ids[i] > ids[i - 1], '聊天 id 必须单调递增');
  }

  // 被接替的一方既不是棋手也不是观战者：快照用 myRole=null 告知前端重置身份
  const orphan = await request(`/api/rooms/${id}/sync?token=${blackToken}`);
  assert.equal(orphan.data.state.myRole, null);
  assert.equal(orphan.data.state.myColor, 'spec');
  const host = await request(`/api/rooms/${id}/sync?token=${created.data.token}`);
  assert.equal(host.data.state.myRole, 'r');
});

test('history window exposes absolute move numbers', async () => {
  const created = await post('/api/rooms', { name: 'red' });
  const id = created.data.roomId;
  const room = rooms.get(id);
  const fabricate = (length, moveCount) => {
    room.moves = Array.from({ length }, (_, i) => ({
      from: [0, 0],
      to: [0, 1],
      piece: (i % 2 === 0 ? 'r' : 'b') + 'P',
      captured: null,
      not: 'M' + (i + 1),
    }));
    room.moveCount = moveCount;
  };

  // 251 手：窗口从第 52 手（黑）开始，序号必须接着绝对手数走
  fabricate(251, 251);
  let state = (await request(`/api/rooms/${id}/sync?token=${created.data.token}`)).data.state;
  assert.equal(state.histStart, 51);
  assert.equal(state.history.length, 200);
  assert.equal(state.history[0].n, 52);
  assert.equal(state.history[0].color, 'b');
  assert.equal(state.history[1].n, 53);
  assert.equal(state.history[1].color, 'r');
  assert.equal(state.history[state.history.length - 1].n, 251);

  // moves 被 MAX_MOVES 截断后仍要按 moveCount 反推绝对手数
  fabricate(400, 450);
  state = (await request(`/api/rooms/${id}/sync?token=${created.data.token}`)).data.state;
  assert.equal(state.histStart, 250);
  assert.equal(state.history[0].n, 251);
  assert.equal(state.history[0].color, 'r');
  assert.equal(state.history[state.history.length - 1].n, 450);
});

test('lobby and room agree on online spectators only', async () => {
  const created = await post('/api/rooms', { name: 'host' });
  const id = created.data.roomId;
  const first = await post(`/api/rooms/${id}/join`, { name: 'online-a', seat: 'spec' });
  const second = await post(`/api/rooms/${id}/join`, { name: 'online-b', seat: 'spec' });
  const secondName = rooms.get(id).spectators.get(second.data.token).name;

  const lobby = await request('/api/rooms');
  const listed = lobby.data.rooms.find((r) => r.id === id);
  assert.equal(listed.spectators, 2);

  // 第一位观战者超过在线判定窗口后，大厅与房间内都只应统计另一位
  rooms.get(id).spectators.get(first.data.token).lastSeen = Date.now() - 60 * 1000;
  const lobbyAfter = await request('/api/rooms');
  assert.equal(lobbyAfter.data.rooms.find((r) => r.id === id).spectators, 1);
  const state = (await request(`/api/rooms/${id}/sync?token=${created.data.token}`)).data.state;
  assert.equal(state.spectatorsCount, 1);
  assert.deepStrictEqual(state.spectators, [secondName]);
});

test('cleanup sweep releases the nickname of a removed spectator', async () => {
  const created = await post('/api/rooms', { name: 'host' });
  const id = created.data.roomId;
  const first = await post(`/api/rooms/${id}/join`, { name: 'recycle-me', seat: 'spec' });
  const second = await post(`/api/rooms/${id}/join`, { name: 'recycle-me', seat: 'spec' });
  const firstName = rooms.get(id).spectators.get(first.data.token).name;
  const secondName = rooms.get(id).spectators.get(second.data.token).name;
  assert.notEqual(firstName, secondName, '重名观战者应被分配不同昵称');

  // 观战者 10 分钟无心跳会被清理，此时昵称应归还给名字池
  rooms.get(id).spectators.get(first.data.token).lastSeen = Date.now() - 11 * 60 * 1000;
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.equal(rooms.get(id).spectators.has(first.data.token), false);

  const third = await post(`/api/rooms/${id}/join`, { name: firstName, seat: 'spec' });
  assert.equal(third.status, 200);
  assert.equal(rooms.get(id).spectators.get(third.data.token).name, firstName, '被清理者的昵称应可重新使用');
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { server, startServer, stopServer } = require('../server');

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

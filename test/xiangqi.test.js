'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  rooms,
  newBoard,
  legalMovesFrom,
  positionKey,
  createRoom,
  applyMove,
  undoFor,
} = require('../server');

test.afterEach(() => rooms.clear());

test('initial board rejects moving an opponent piece', () => {
  const board = newBoard();
  assert.deepStrictEqual(legalMovesFrom(board, 'r', 0, 1), []);
  assert.ok(legalMovesFrom(board, 'r', 7, 1).length > 0);
});

test('third repetition of the same position ends in a draw', () => {
  const room = createRoom('repeat', 'red');
  room.players.b = { token: 'black', name: 'black', lastSeen: Date.now() };
  room.status = 'playing';
  room.board = Array.from({ length: 10 }, () => Array(9).fill(null));
  room.board[9][4] = { t: 'K', c: 'r' };
  room.board[0][3] = { t: 'K', c: 'b' };
  room.board[9][0] = { t: 'R', c: 'r' };
  room.board[0][0] = { t: 'R', c: 'b' };
  room.positions = new Map([[positionKey(room.board, room.turn), 1]]);
  room.checkStreak = { r: 0, b: 0 };

  const cycle = [
    ['r', [9, 0], [8, 0]],
    ['b', [0, 0], [1, 0]],
    ['r', [8, 0], [9, 0]],
    ['b', [1, 0], [0, 0]],
  ];
  for (let i = 0; i < 2; i += 1) {
    for (const [color, from, to] of cycle) assert.equal(applyMove(room, color, from, to), null);
  }

  assert.equal(room.status, 'over');
  assert.equal(room.winner, null);
  assert.equal(room.endReason, 'repetition');
  assert.equal(room.moveCount, 8);
});

test('undo rolls back the requester move and the opponent reply', () => {
  const room = createRoom('undo', 'red');
  room.players.b = { token: 'black', name: 'black', lastSeen: Date.now() };
  room.status = 'playing';
  assert.equal(applyMove(room, 'r', [7, 1], [7, 4]), null);
  assert.equal(applyMove(room, 'b', [2, 1], [2, 4]), null);
  assert.equal(room.moveCount, 2);
  assert.equal(room.moves.length, 2);
  assert.equal(room.positions.size, 3);

  assert.equal(undoFor(room, 'r'), null);
  assert.equal(room.moveCount, 0);
  assert.equal(room.moves.length, 0);
  assert.equal(room.turn, 'r');
  assert.equal(room.status, 'playing');
  assert.equal(room.undoUsed.r, 1);
  assert.deepStrictEqual(room.board, newBoard());
  assert.equal(room.positions.size, 1);
});

test('undo rejects a player who has not moved yet', () => {
  const room = createRoom('undo', 'red');
  room.players.b = { token: 'black', name: 'black', lastSeen: Date.now() };
  room.status = 'playing';
  assert.equal(undoFor(room, 'b'), '你还没有走过棋，无法悔棋');
});

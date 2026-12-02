'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { newBoard, findWin, createRoom, applyMove, undoFor } = require('../gomoku');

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

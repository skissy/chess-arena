'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { newBoard, findWin } = require('../gomoku');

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

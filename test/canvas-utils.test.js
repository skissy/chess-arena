'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { drawBackground, drawCenteredSprite } = require('../public/canvas-utils.js');

test('drawBackground draws a DPR=2 cache at the CSS width and height', () => {
  const calls = [];
  const ctx = { drawImage(...args) { calls.push(args); } };
  const cache = { width: 640, height: 480 };

  drawBackground(ctx, cache, 320, 240);

  assert.deepStrictEqual(calls, [[cache, 0, 0, 320, 240]]);
});

test('drawCenteredSprite converts DPR=2 sprite dimensions and preserves its center', () => {
  const calls = [];
  const ctx = { drawImage(...args) { calls.push(args); } };
  const sprite = { width: 96, height: 64 };

  drawCenteredSprite(ctx, sprite, 50, 40, 2);

  assert.deepStrictEqual(calls, [[sprite, 26, 24, 48, 32]]);
  const [, x, y, width, height] = calls[0];
  assert.equal(x + width / 2, 50);
  assert.equal(y + height / 2, 40);
});

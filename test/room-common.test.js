'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createRateLimiter, createLongPollManager } = require('../room-common');

test('rate limiter isolates keys and resets after its window', () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(limiter.consume('a', 100), true);
  assert.equal(limiter.consume('a', 200), true);
  assert.equal(limiter.consume('a', 300), false);
  assert.equal(limiter.consume('b', 300), true);
  assert.equal(limiter.consume('a', 1200), true);
  limiter.sweep(2200);
  assert.equal(limiter.size, 0);
});

test('long poll bump resolves waiters and removes empty room and IP entries', async () => {
  const manager = createLongPollManager({ maxTotal: 1, maxPerRoom: 1, maxPerIp: 1 });
  const room = { id: 'room', seq: 1, lastActive: 0 };
  const waiting = manager.waitForChange(room, 1, 1000, { ip: 'a' });
  assert.deepStrictEqual(manager.stats(), { total: 1, rooms: 1, ips: 1 });
  assert.equal(await manager.waitForChange(room, 1, 1000, { ip: 'b' }), 'limited');
  manager.bump(room);
  assert.equal(await waiting, 'ok');
  assert.equal(room.seq, 2);
  assert.deepStrictEqual(manager.stats(), { total: 0, rooms: 0, ips: 0 });
});

test('long poll room cleanup resolves requests as gone', async () => {
  const manager = createLongPollManager();
  const room = { id: 'expired', seq: 1, lastActive: 0 };
  const waiting = manager.waitForChange(room, 1, 1000);
  manager.clearRoom(room.id);
  assert.equal(await waiting, 'gone');
  assert.deepStrictEqual(manager.stats(), { total: 0, rooms: 0, ips: 0 });
});

test('long poll client disconnect releases capacity', async () => {
  const manager = createLongPollManager({ maxPerIp: 1 });
  const room = { id: 'disconnect', seq: 1, lastActive: 0 };
  const req = new EventEmitter();
  const res = new EventEmitter();
  res.destroyed = false;
  const waiting = manager.waitForChange(room, 1, 1000, { req, res, ip: 'a' });
  res.emit('close');
  assert.equal(await waiting, 'closed');
  assert.deepStrictEqual(manager.stats(), { total: 0, rooms: 0, ips: 0 });
  assert.equal(req.listenerCount('aborted'), 0);
  assert.equal(res.listenerCount('close'), 0);
});

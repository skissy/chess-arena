'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gamehub-stats-'));
process.env.STATS_FILE = path.join(tmpDir, 'stats.json');

const stats = require('../stats');

function roomCollection(rooms) {
  return new Map(rooms.map((r, i) => [String(i), r]));
}

test.beforeEach(() => {
  stats._reset();
  try { fs.unlinkSync(process.env.STATS_FILE); } catch {}
});

test('心跳在线：同一访客重复心跳只算一人，超时后下线', () => {
  const t0 = 1000000;
  stats.touchHeartbeat('visitor-a', t0);
  stats.touchHeartbeat('visitor-a', t0 + 1000);
  assert.strictEqual(stats.heartbeatCount(t0 + 1000), 1);

  stats.touchHeartbeat('visitor-b', t0 + 2000);
  assert.strictEqual(stats.heartbeatCount(t0 + 2000), 2);

  // 超过 30 秒 TTL
  assert.strictEqual(stats.heartbeatCount(t0 + 2000 + stats.HEARTBEAT_TTL_MS + 1), 0);
});

test('历史访问：同一访客 30 分钟内只计一次', () => {
  const t0 = 2000000;
  assert.strictEqual(stats.recordVisit('visitor-a', t0), true);
  assert.strictEqual(stats.recordVisit('visitor-a', t0 + 60 * 1000), false);
  assert.strictEqual(stats.recordVisit('visitor-b', t0 + 1000), true);
  assert.strictEqual(stats.recordVisit('visitor-a', t0 + stats.VISIT_WINDOW_MS + 1), true);

  const result = stats.getStats([], '');
  assert.strictEqual(result.visits, 3);
});

test('棋室在线：玩家与观战者计入，AI 与离线不计', () => {
  const now = Date.now();
  const rooms = [
    {
      players: {
        r: { token: 'p1', lastSeen: now },
        b: { token: 'p2', lastSeen: now - 120 * 1000 }, // 离线
        ai: { token: 'ai1', lastSeen: now, isAI: true }, // AI
      },
      spectators: new Map([
        ['s1', { lastSeen: now }],
        ['s2', { lastSeen: now - 120 * 1000 }],
      ]),
    },
    {
      players: { a: { token: 'p3', lastSeen: now } },
      spectators: new Map(),
    },
  ];

  assert.strictEqual(stats.countRoomOnline([roomCollection(rooms)]), 3);
});

test('getStats：在线 = 首页心跳 + 棋室在线，访问量持久化后可恢复', () => {
  const now = Date.now();
  const rooms = roomCollection([
    { players: { r: { token: 'room-token', lastSeen: now } }, spectators: new Map() },
  ]);

  const first = stats.getStats([rooms], 'visitor-x');
  assert.strictEqual(first.online, 2); // 1 心跳 + 1 棋室
  assert.strictEqual(first.visits, 1);

  // 写入磁盘并可重新加载
  stats.flushStats();
  assert.ok(fs.existsSync(process.env.STATS_FILE));

  stats._reset();
  assert.strictEqual(stats.loadStats(), 1);
  assert.strictEqual(stats.getStats([], '').visits, 1);
});

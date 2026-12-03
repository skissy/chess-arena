'use strict';

/**
 * 全站统计：在线人数 + 历史访问人次。
 *
 * 在线人数 = 首页心跳在线用户 ∪ 各棋室在线玩家/观战者（按 token 去重）
 * 历史访问 = 累计访问人次，同一 visitorId 30 分钟内只计一次，持久化到 data/stats.json
 */

const fs = require('fs');
const path = require('path');

const HEARTBEAT_TTL_MS = 30 * 1000;      // 首页每 10s 心跳，30s 过期
const ROOM_ONLINE_TTL_MS = 60 * 1000;    // 棋室 lastSeen 60s 内视为在线
const VISIT_WINDOW_MS = 30 * 60 * 1000;  // 同一 visitorId 30 分钟只计一次

// 部署运行时应用目录只读，统计文件只能写到临时目录
const FILE = process.env.STATS_FILE
  || path.join(process.env.TMPDIR || '/tmp', 'chess-arena-stats.json');

let totalVisits = 0;
let saveTimer = null;

/** vid -> lastSeen */
const heartbeats = new Map();
/** vid -> 最近一次计访问的时间 */
const visitSeen = new Map();

function loadStats() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const n = Number(raw && raw.totalVisits);
    totalVisits = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    totalVisits = 0;
  }
  return totalVisits;
}

function saveStats() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ totalVisits, updatedAt: Date.now() }, null, 2));
    fs.renameSync(tmp, FILE);
  } catch {
    // 统计落盘失败不影响主流程
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveStats();
  }, 2000);
  if (saveTimer.unref) saveTimer.unref();
}

function flushStats() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saveStats();
}

function pruneHeartbeats(now) {
  for (const [vid, ts] of heartbeats) {
    if (now - ts > HEARTBEAT_TTL_MS) heartbeats.delete(vid);
  }
}

function pruneVisits(now) {
  if (visitSeen.size < 2000) return;
  for (const [vid, ts] of visitSeen) {
    if (now - ts > VISIT_WINDOW_MS) visitSeen.delete(vid);
  }
}

/** 记录一次首页心跳；返回是否会因此多一个在线 */
function touchHeartbeat(vid, now = Date.now()) {
  if (!vid) return false;
  const existed = heartbeats.has(vid) && now - heartbeats.get(vid) <= HEARTBEAT_TTL_MS;
  heartbeats.set(vid, now);
  if (heartbeats.size > 5000) pruneHeartbeats(now);
  return !existed;
}

/** 记录一次访问；30 分钟内同一 visitorId 只计一次 */
function recordVisit(vid, now = Date.now()) {
  if (!vid) return false;
  const last = visitSeen.get(vid) || 0;
  if (now - last < VISIT_WINDOW_MS) return false;
  visitSeen.set(vid, now);
  totalVisits += 1;
  scheduleSave();
  pruneVisits(now);
  return true;
}

function heartbeatCount(now = Date.now()) {
  pruneHeartbeats(now);
  return heartbeats.size;
}

/**
 * 聚合棋室在线人数。兼容各棋类的房间结构：
 *  - players: { r|b|g|y|a: { token, lastSeen, isAI } }
 *  - spectators: Map<token, { lastSeen }>
 * @param {Array<Map<string, any>>} roomCollections
 */
function countRoomOnline(roomCollections, now = Date.now()) {
  const tokens = new Set();

  for (const collection of roomCollections) {
    if (!collection || typeof collection.values !== 'function') continue;
    for (const room of collection.values()) {
      if (!room) continue;
      if (room.players && typeof room.players === 'object') {
        for (const member of Object.values(room.players)) {
          if (!member || member.isAI || !member.token) continue;
          if (now - (member.lastSeen || 0) < ROOM_ONLINE_TTL_MS) tokens.add(member.token);
        }
      }
      if (room.spectators instanceof Map) {
        for (const [token, spec] of room.spectators) {
          if (spec && now - (spec.lastSeen || 0) < ROOM_ONLINE_TTL_MS) tokens.add(token);
        }
      } else if (room.spectators && typeof room.spectators === 'object') {
        for (const [token, spec] of Object.entries(room.spectators)) {
          if (spec && now - (spec.lastSeen || 0) < ROOM_ONLINE_TTL_MS) tokens.add(token);
        }
      }
    }
  }

  return tokens.size;
}

/**
 * 处理一次统计请求。
 * @param {Array<Map<string, any>>} roomCollections
 * @param {string} visitorId 首页心跳 id；传空则只读不更新
 */
function getStats(roomCollections, visitorId) {
  const now = Date.now();
  if (visitorId) {
    touchHeartbeat(visitorId, now);
    recordVisit(visitorId, now);
  }
  return {
    online: heartbeatCount(now) + countRoomOnline(roomCollections, now),
    visits: totalVisits,
  };
}

/** 仅供测试：重置内存状态 */
function _reset() {
  totalVisits = 0;
  heartbeats.clear();
  visitSeen.clear();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

module.exports = {
  loadStats,
  saveStats,
  flushStats,
  touchHeartbeat,
  recordVisit,
  heartbeatCount,
  countRoomOnline,
  getStats,
  _reset,
  HEARTBEAT_TTL_MS,
  ROOM_ONLINE_TTL_MS,
  VISIT_WINDOW_MS,
};

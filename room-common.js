'use strict';

const crypto = require('crypto');

function rid() {
  return crypto.randomBytes(4).toString('hex');
}

function token() {
  return crypto.randomBytes(16).toString('hex');
}

function json(res, code, obj) {
  if (res.destroyed) return;
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 16384) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded) {
      return forwarded.split(',')[0].trim().slice(0, 128) || 'unknown';
    }
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function createRateLimiter({ limit, windowMs, maxKeys = 10000 }) {
  const buckets = new Map();
  let calls = 0;

  function sweep(now = Date.now()) {
    for (const [key, bucket] of buckets) {
      if (now - bucket.startedAt >= windowMs) buckets.delete(key);
    }
  }

  return {
    consume(key, now = Date.now()) {
      calls += 1;
      if (calls % 100 === 0) sweep(now);
      let bucket = buckets.get(key);
      if (!bucket && buckets.size >= maxKeys) {
        sweep(now);
        if (buckets.size >= maxKeys) return false;
      }
      if (!bucket || now - bucket.startedAt >= windowMs) {
        bucket = { startedAt: now, count: 0 };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      return bucket.count <= limit;
    },
    sweep,
    get size() {
      return buckets.size;
    },
  };
}

function createLongPollManager({ maxTotal = 2000, maxPerRoom = 100, maxPerIp = 25, onBump } = {}) {
  const waiters = new Map();
  const ipCounts = new Map();
  let total = 0;

  function changeIp(ip, delta) {
    const next = (ipCounts.get(ip) || 0) + delta;
    if (next > 0) ipCounts.set(ip, next);
    else ipCounts.delete(ip);
  }

  function notify(roomId, result) {
    const set = waiters.get(roomId);
    if (!set) return;
    for (const finish of Array.from(set)) finish(result);
  }

  function bump(room) {
    room.seq += 1;
    room.lastActive = Date.now();
    if (onBump) onBump(room);
    notify(room.id, 'ok');
  }

  function waitForChange(room, since, timeoutMs, { req, res, ip = 'unknown' } = {}) {
    if (res && res.destroyed) return Promise.resolve('closed');
    if (room.seq !== since) return Promise.resolve('ok');
    const existing = waiters.get(room.id);
    if (
      total >= maxTotal
      || (existing && existing.size >= maxPerRoom)
      || (ipCounts.get(ip) || 0) >= maxPerIp
    ) {
      return Promise.resolve('limited');
    }

    return new Promise((resolve) => {
      let set = existing;
      if (!set) {
        set = new Set();
        waiters.set(room.id, set);
      }
      let done = false;
      const finish = (result = 'ok') => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (res) res.off('close', onClose);
        if (req) req.off('aborted', onClose);
        set.delete(finish);
        total -= 1;
        changeIp(ip, -1);
        if (!set.size) waiters.delete(room.id);
        resolve(result);
      };
      const onClose = () => finish('closed');
      const timer = setTimeout(() => finish('ok'), timeoutMs);
      set.add(finish);
      total += 1;
      changeIp(ip, 1);
      if (res) res.once('close', onClose);
      if (req) req.once('aborted', onClose);
    });
  }

  function clearRoom(roomId) {
    notify(roomId, 'gone');
    waiters.delete(roomId);
  }

  function close() {
    for (const roomId of Array.from(waiters.keys())) clearRoom(roomId);
    waiters.clear();
    ipCounts.clear();
    total = 0;
  }

  function stats() {
    return { total, rooms: waiters.size, ips: ipCounts.size };
  }

  return { bump, waitForChange, clearRoom, close, stats };
}

module.exports = {
  rid,
  token,
  json,
  readBody,
  clientIp,
  createRateLimiter,
  createLongPollManager,
};

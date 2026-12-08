'use strict';

/**
 * 五子棋 AI —— 评分系统 + Alpha-Beta + 置换表
 *
 * 难度分级：
 *   easy   贪心 + 40% 随机扰动                      —— 纯新手
 *   normal Alpha-Beta 深度 2，候选 10               —— 基本会下棋
 *   hard   Alpha-Beta 深度 3，候选 14               —— 认真下的玩家
 *   expert Alpha-Beta 深度 4 + 置换表，候选 18      —— 挑战高手
 */

const SIZE = 15;

const LEVEL_CONFIG = {
  easy:   { depth: 0, candidates: 12, randomness: 0.40, useTT: false },
  normal: { depth: 2, candidates: 10, randomness: 0,    useTT: false },
  hard:   { depth: 3, candidates: 14, randomness: 0,    useTT: false },
  expert: { depth: 4, candidates: 18, randomness: 0,    useTT: true  },
};

const SHAPE = {
  FIVE: 1000000,
  LIVE_FOUR: 100000,
  RUSH_FOUR: 10000,
  LIVE_THREE: 5000,
  SLEEP_THREE: 500,
  LIVE_TWO: 200,
  SLEEP_TWO: 50,
  LIVE_ONE: 10,
};

function other(color) {
  return color === 'b' ? 'w' : 'b';
}

function newBoard() {
  return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
}

function cloneBoard(b) {
  return b.map((row) => row.slice());
}

// 置换表键必须带上搜索根视角 me：同一局面、同一落子方，
// 黑方视角与白方视角算出的分数符号相反，混用会让评估完全反掉。
function boardKey(board, turn, me) {
  return me + ':' + turn + ':' + JSON.stringify(board);
}

/* ------------------------------------------------------------------ */
/* 棋型评分                                                             */
/* ------------------------------------------------------------------ */

function pointScore(board, x, y, color) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  let total = 0;
  for (const [dx, dy] of dirs) {
    let count = 1;
    let block1 = false, block2 = false;
    let cx = x + dx, cy = y + dy;
    while (cx >= 0 && cx < SIZE && cy >= 0 && cy < SIZE && board[cy][cx] === color) {
      count++; cx += dx; cy += dy;
    }
    if (cx < 0 || cx >= SIZE || cy < 0 || cy >= SIZE || board[cy][cx] === other(color)) block1 = true;
    cx = x - dx; cy = y - dy;
    while (cx >= 0 && cx < SIZE && cy >= 0 && cy < SIZE && board[cy][cx] === color) {
      count++; cx -= dx; cy -= dy;
    }
    if (cx < 0 || cx >= SIZE || cy < 0 || cy >= SIZE || board[cy][cx] === other(color)) block2 = true;
    total += shapeScore(count, block1, block2);
  }
  return total;
}

function shapeScore(count, block1, block2) {
  if (count >= 5) return SHAPE.FIVE;
  const blocked = (block1 ? 1 : 0) + (block2 ? 1 : 0);
  if (blocked === 2) return 0;
  if (count === 4) return blocked === 0 ? SHAPE.LIVE_FOUR : SHAPE.RUSH_FOUR;
  if (count === 3) return blocked === 0 ? SHAPE.LIVE_THREE : SHAPE.SLEEP_THREE;
  if (count === 2) return blocked === 0 ? SHAPE.LIVE_TWO : SHAPE.SLEEP_TWO;
  if (count === 1) return blocked === 0 ? SHAPE.LIVE_ONE : 0;
  return 0;
}

function evaluate(board, me) {
  const opp = other(me);
  let myScore = 0, oppScore = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const c = board[y][x];
      if (c === me) myScore += pointScore(board, x, y, me);
      else if (c === opp) oppScore += pointScore(board, x, y, opp);
    }
  }
  return myScore - oppScore * 1.1;
}

/* ------------------------------------------------------------------ */
/* 候选点生成                                                           */
/* ------------------------------------------------------------------ */

function candidates(board) {
  const seen = new Set();
  const result = [];
  let hasAny = false;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (board[y][x]) {
        hasAny = true;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
            if (board[ny][nx]) continue;
            const key = ny * SIZE + nx;
            if (!seen.has(key)) { seen.add(key); result.push([nx, ny]); }
          }
        }
      }
    }
  }
  if (!hasAny) return [[7, 7]];
  return result;
}

function rankCandidates(board, color, limit = 12) {
  const cands = candidates(board);
  const opp = other(color);
  const scored = cands.map(([x, y]) => {
    board[y][x] = color;
    const attack = pointScore(board, x, y, color);
    board[y][x] = opp;
    const defend = pointScore(board, x, y, opp);
    board[y][x] = null;
    return { x, y, s: attack + defend * 0.9 };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((p) => [p.x, p.y]);
}

/* ------------------------------------------------------------------ */
/* 胜负判断                                                             */
/* ------------------------------------------------------------------ */

function isWin(board, x, y, color) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (const [dx, dy] of dirs) {
    let count = 1;
    for (let sign of [1, -1]) {
      let cx = x + dx * sign, cy = y + dy * sign;
      while (cx >= 0 && cx < SIZE && cy >= 0 && cy < SIZE && board[cy][cx] === color) {
        count++; cx += dx * sign; cy += dy * sign;
      }
    }
    if (count >= 5) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* 置换表                                                               */
/* ------------------------------------------------------------------ */

const TT_FLAG = { EXACT: 0, LOWER: 1, UPPER: 2 };

class TranspositionTable {
  constructor(maxSize = 60000) {
    this.maxSize = maxSize;
    this.map = new Map();
  }
  get(k) { return this.map.get(k) || null; }
  put(k, score, depth, flag, bestMove) {
    const ex = this.map.get(k);
    if (ex && ex.depth > depth) return;
    this.map.set(k, { score, depth, flag, bestMove });
    if (this.map.size > this.maxSize) {
      const half = this.map.size >> 1;
      let i = 0;
      for (const mk of this.map.keys()) { this.map.delete(mk); if (++i >= half) break; }
    }
  }
  clear() { this.map.clear(); }
}

/* ------------------------------------------------------------------ */
/* Alpha-Beta                                                          */
/* ------------------------------------------------------------------ */

function alphaBeta(board, depth, alpha, beta, color, me, tt, ply) {
  const opp = other(color);
  const isMax = color === me;

  // 先查 TT
  const key = boardKey(board, color, me);
  const ttEntry = tt.get(key);
  if (ttEntry && ttEntry.depth >= depth) {
    if (ttEntry.flag === TT_FLAG.EXACT) return { score: ttEntry.score, move: ttEntry.bestMove };
    if (ttEntry.flag === TT_FLAG.LOWER && ttEntry.score > alpha) alpha = ttEntry.score;
    else if (ttEntry.flag === TT_FLAG.UPPER && ttEntry.score < beta) beta = ttEntry.score;
    if (alpha >= beta) return { score: ttEntry.score, move: ttEntry.bestMove };
  }

  if (depth === 0) {
    return { score: evaluate(board, me), move: null };
  }

  let limit = 10;
  if (depth === 1) limit = 15;
  else if (depth === 2) limit = 10;
  else if (depth === 3) limit = 14;
  else limit = 18;

  let cands = rankCandidates(board, color, limit);
  if (cands.length === 0) {
    return { score: evaluate(board, me), move: null };
  }

  // PV 优化：TT 的最佳走法优先
  if (ttEntry && ttEntry.bestMove) {
    const bm = ttEntry.bestMove;
    const idx = cands.findIndex((p) => p[0] === bm[0] && p[1] === bm[1]);
    if (idx > 0) {
      const m = cands.splice(idx, 1)[0];
      cands.unshift(m);
    }
  }

  let bestMove = null;
  let bestScore = isMax ? -Infinity : Infinity;
  const origAlpha = alpha, origBeta = beta;

  for (const [x, y] of cands) {
    board[y][x] = color;

    // 快速胜负剪枝
    if (isWin(board, x, y, color)) {
      board[y][x] = null;
      const winScore = color === me ? 900000 - ply * 10 : -900000 + ply * 10;
      tt.put(key, winScore, depth, TT_FLAG.EXACT, [x, y]);
      return { score: winScore, move: [x, y] };
    }

    const { score } = alphaBeta(board, depth - 1, alpha, beta, opp, me, tt, ply + 1);
    board[y][x] = null;

    if (isMax) {
      if (score > bestScore) { bestScore = score; bestMove = [x, y]; }
      alpha = Math.max(alpha, score);
    } else {
      if (score < bestScore) { bestScore = score; bestMove = [x, y]; }
      beta = Math.min(beta, score);
    }
    if (alpha >= beta) break;
  }

  let flag;
  if (bestScore <= origAlpha) flag = TT_FLAG.UPPER;
  else if (bestScore >= origBeta) flag = TT_FLAG.LOWER;
  else flag = TT_FLAG.EXACT;
  tt.put(key, bestScore, depth, flag, bestMove);

  return { score: bestScore, move: bestMove };
}

/* ------------------------------------------------------------------ */
/* 贪心（easy 用，带随机扰动）                                           */
/* ------------------------------------------------------------------ */

function greedyMove(board, color, randomness) {
  const opp = other(color);
  const cands = candidates(board);

  // 立即获胜
  for (const [x, y] of cands) {
    board[y][x] = color;
    if (isWin(board, x, y, color)) { board[y][x] = null; return [x, y]; }
    board[y][x] = null;
  }
  // 必须堵对手五连
  for (const [x, y] of cands) {
    board[y][x] = opp;
    if (isWin(board, x, y, opp)) { board[y][x] = null; return [x, y]; }
    board[y][x] = null;
  }

  // 评估所有候选点
  const scored = [];
  for (const [x, y] of cands) {
    board[y][x] = color;
    const s = pointScore(board, x, y, color);
    board[y][x] = null;
    scored.push({ x, y, s });
  }
  scored.sort((a, b) => b.s - a.s);

  const topN = Math.max(1, Math.floor(scored.length * (1 - randomness)));
  const pool = scored.slice(0, topN);
  const picked = pool[Math.floor(Math.random() * pool.length)];
  return [picked.x, picked.y];
}

/* ------------------------------------------------------------------ */
/* 主入口                                                              */
/* ------------------------------------------------------------------ */

const TT = new TranspositionTable(60000);

function chooseMove(board, color, level = 'normal') {
  const cfg = LEVEL_CONFIG[level] || LEVEL_CONFIG.normal;
  const work = cloneBoard(board);

  // 空盘落天元
  let hasAny = false;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (work[y][x]) { hasAny = true; break; }
  if (!hasAny) return [7, 7];

  // 立即获胜
  const cands = candidates(work);
  for (const [x, y] of cands) {
    work[y][x] = color;
    if (isWin(work, x, y, color)) { work[y][x] = null; return [x, y]; }
    work[y][x] = null;
  }
  // 堵对手五连
  const opp = other(color);
  for (const [x, y] of cands) {
    work[y][x] = opp;
    if (isWin(work, x, y, opp)) { work[y][x] = null; return [x, y]; }
    work[y][x] = null;
  }

  if (cfg.depth === 0) return greedyMove(work, color, cfg.randomness);

  if (cfg.useTT) TT.clear();

  const { move } = alphaBeta(work, cfg.depth, -Infinity, Infinity, color, color, TT, 0);
  return move || greedyMove(work, color, 0);
}

module.exports = { chooseMove, evaluate, boardKey, SIZE, newBoard, cloneBoard, LEVEL_CONFIG };

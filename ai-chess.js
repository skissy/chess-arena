'use strict';

/**
 * 中国象棋 AI —— 局面评估 + Alpha-Beta + 置换表 Transposition Table
 * 复用 rules-xiangqi.js 的棋规引擎
 *
 * 难度分级：
 *   easy   贪心 + 40% 随机扰动                      —— 纯新手
 *   normal Alpha-Beta 深度 2，候选 12               —— 基本会下棋
 *   hard   Alpha-Beta 深度 3，候选 16               —— 认真下的玩家
 *   expert Alpha-Beta 深度 4 + 置换表，候选 20      —— 挑战高手
 */

const rules = require('./rules-xiangqi');
const { cloneBoard, legalMovesFrom, positionKey } = rules;

/* ------------------------------------------------------------------ */
/* 难度配置表                                                           */
/* ------------------------------------------------------------------ */

const LEVEL_CONFIG = {
  easy:   { depth: 0, candidates: 20, randomness: 0.40, useTT: false },
  normal: { depth: 2, candidates: 12, randomness: 0,    useTT: false },
  hard:   { depth: 3, candidates: 16, randomness: 0,    useTT: false },
  expert: { depth: 4, candidates: 20, randomness: 0,    useTT: true  },
};

/* ------------------------------------------------------------------ */
/* 棋子价值 & 位置加成                                                  */
/* ------------------------------------------------------------------ */

const PIECE_VALUE = {
  K: 10000,
  R: 900,
  C: 450,
  N: 400,
  B: 200,
  A: 200,
  P: 100,
};

function pawnBonus(r, c, color) {
  const crossed = color === 'r' ? r <= 4 : r >= 5;
  if (!crossed) return 0;
  const advance = color === 'r' ? (9 - r) : r;
  let bonus = advance * 15;
  bonus += (color === 'r' ? r : 9 - r) < 2 ? 30 : 0;
  if (c >= 3 && c <= 5) bonus += 10;
  return bonus;
}

function rookBonus(r, c) {
  let b = 0;
  if (c >= 3 && c <= 5) b += 5;
  if (r <= 4) b += 10;
  return b;
}

function knightBonus(r, c) {
  let b = 0;
  if (c >= 3 && c <= 5) b += 5;
  if (r === 3 || r === 6) b += 8;
  if (r <= 4) b += 12;
  return b;
}

function cannonBonus(r, c) {
  let b = 0;
  if (c >= 3 && c <= 5) b += 6;
  if (r <= 4) b += 8;
  return b;
}

/* ------------------------------------------------------------------ */
/* 将/帅安全度                                                          */
/* ------------------------------------------------------------------ */

function kingPos(board, color) {
  const back = color === 'r' ? 9 : 0;
  for (let dr = 0; dr < 3; dr++) {
    const r = color === 'r' ? back - dr : back + dr;
    for (let c = 3; c <= 5; c++) {
      const p = board[r][c];
      if (p && p.t === 'K' && p.c === color) return [r, c];
    }
  }
  return null;
}

function kingSafety(board, color) {
  const k = kingPos(board, color);
  if (!k) return -1000;
  let safe = 0;
  const palace = color === 'r'
    ? [[7, 3], [7, 4], [7, 5], [8, 3], [8, 4], [8, 5], [9, 3], [9, 4], [9, 5]]
    : [[0, 3], [0, 4], [0, 5], [1, 3], [1, 4], [1, 5], [2, 3], [2, 4], [2, 5]];
  for (const [r, c] of palace) {
    const p = board[r][c];
    if (p && p.c === color && (p.t === 'A' || p.t === 'B')) safe += 20;
  }
  if (k[0] === (color === 'r' ? 8 : 1) && k[1] === 4) safe += 10;
  return safe;
}

/* ------------------------------------------------------------------ */
/* 局面评估                                                             */
/* ------------------------------------------------------------------ */

function evaluate(board, me) {
  const opp = me === 'r' ? 'b' : 'r';
  let score = 0;

  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p) continue;
      let val = PIECE_VALUE[p.t] || 0;
      if (p.t === 'P') val += pawnBonus(r, c, p.c);
      else if (p.t === 'R') val += rookBonus(r, c);
      else if (p.t === 'N') val += knightBonus(r, c);
      else if (p.t === 'C') val += cannonBonus(r, c);
      score += (p.c === me ? val : -val);
    }
  }

  score += kingSafety(board, me);
  score -= kingSafety(board, opp);
  return score;
}

/* ------------------------------------------------------------------ */
/* 走法生成 & 排序                                                      */
/* ------------------------------------------------------------------ */

function generateAllMoves(board, color) {
  const moves = [];
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p || p.c !== color) continue;
      const legal = legalMovesFrom(board, color, r, c);
      for (const to of legal) moves.push([[r, c], to]);
    }
  }
  return moves;
}

function scoreMove(board, move, color) {
  const [from, to] = move;
  const captured = board[to[0]][to[1]];
  let s = 0;
  if (captured) s += (PIECE_VALUE[captured.t] || 0) * 10;
  const piece = board[from[0]][from[1]];
  if (piece) {
    if (piece.t === 'P') s += pawnBonus(to[0], to[1], color);
    else if (piece.t === 'R') s += rookBonus(to[0], to[1]);
    else if (piece.t === 'N') s += knightBonus(to[0], to[1]);
    else if (piece.t === 'C') s += cannonBonus(to[0], to[1]);
  }
  return s;
}

function applyMoveTo(board, move) {
  const nb = cloneBoard(board);
  nb[move[1][0]][move[1][1]] = nb[move[0][0]][move[0][1]];
  nb[move[0][0]][move[0][1]] = null;
  return nb;
}

/* ------------------------------------------------------------------ */
/* 置换表 Transposition Table                                          */
/* ------------------------------------------------------------------ */

// TT 条目：{ score, depth, flag, bestMove }
// flag: 0 = EXACT, 1 = LOWER(alpha 剪枝), 2 = UPPER(beta 剪枝)
const TT_FLAG = { EXACT: 0, LOWER: 1, UPPER: 2 };

class TranspositionTable {
  constructor(maxSize = 80000) {
    this.maxSize = maxSize;
    this.map = new Map();
  }

  get(key) {
    return this.map.get(key) || null;
  }

  put(key, score, depth, flag, bestMove) {
    // 只在深度 >= 已有条目时覆盖（更深的更可靠）
    const existing = this.map.get(key);
    if (existing && existing.depth > depth) return;
    this.map.set(key, { score, depth, flag, bestMove });
    // 超了就删一半
    if (this.map.size > this.maxSize) {
      const half = this.map.size >> 1;
      let i = 0;
      for (const k of this.map.keys()) {
        this.map.delete(k);
        if (++i >= half) break;
      }
    }
  }

  clear() {
    this.map.clear();
  }
}

/* ------------------------------------------------------------------ */
/* Alpha-Beta 搜索（支持置换表）                                        */
/* ------------------------------------------------------------------ */

function alphaBeta(board, depth, alpha, beta, color, me, tt, ply) {
  const opp = color === 'r' ? 'b' : 'r';
  const isMax = color === me;

  // 查置换表
  const key = positionKey(board, color);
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

  let moves = generateAllMoves(board, color);
  if (moves.length === 0) {
    const mateScore = color === me ? -90000 + ply : 90000 - ply;
    return { score: mateScore, move: null };
  }

  // 排序：吃子优先
  moves.sort((a, b) => scoreMove(board, b, color) - scoreMove(board, a, color));

  // TT 命中的最佳走法优先（Principal Variation 优化）
  if (ttEntry && ttEntry.bestMove) {
    const bm = ttEntry.bestMove;
    const idx = moves.findIndex((m) => m[0][0] === bm[0][0] && m[0][1] === bm[0][1] && m[1][0] === bm[1][0] && m[1][1] === bm[1][1]);
    if (idx > 0) {
      const [mv] = moves.splice(idx, 1);
      moves.unshift(mv);
    }
  }

  const originalMoves = moves;
  const candidates = originalMoves.length;

  // 限制候选数
  let limit;
  if (depth === 1) limit = 30;
  else if (depth === 2) limit = 20;
  else if (depth === 3) limit = 16;
  else limit = 20;
  moves = moves.slice(0, limit);

  let bestMove = null;
  let bestScore = isMax ? -Infinity : Infinity;
  const origAlpha = alpha;
  const origBeta = beta;

  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const nb = applyMoveTo(board, move);

    // 将死快速剪枝：深度浅时检查对方有无棋
    if (depth <= 2) {
      const oppMoves = generateAllMoves(nb, opp);
      if (oppMoves.length === 0) {
        const winScore = color === me ? 80000 - ply : -(80000 - ply);
        tt.put(key, winScore, depth, TT_FLAG.EXACT, move);
        return { score: winScore, move };
      }
    }

    const { score } = alphaBeta(nb, depth - 1, alpha, beta, opp, me, tt, ply + 1);

    if (isMax) {
      if (score > bestScore) { bestScore = score; bestMove = move; }
      alpha = Math.max(alpha, score);
    } else {
      if (score < bestScore) { bestScore = score; bestMove = move; }
      beta = Math.min(beta, score);
    }
    if (alpha >= beta) break;
  }

  // 存回置换表
  let flag;
  if (bestScore <= origAlpha) flag = TT_FLAG.UPPER;
  else if (bestScore >= origBeta) flag = TT_FLAG.LOWER;
  else flag = TT_FLAG.EXACT;
  tt.put(key, bestScore, depth, flag, bestMove);

  return { score: bestScore, move: bestMove };
}

/* ------------------------------------------------------------------ */
/* 贪心走法（easy 难度 + 随机扰动）                                      */
/* ------------------------------------------------------------------ */

function greedyMove(board, color, randomness) {
  let moves = generateAllMoves(board, color);
  if (moves.length === 0) return null;

  // 排序：吃子优先
  moves.sort((a, b) => scoreMove(board, b, color) - scoreMove(board, a, color));

  // 评估前 20 步
  const scored = [];
  for (const move of moves.slice(0, 20)) {
    const nb = applyMoveTo(board, move);
    const s = evaluate(nb, color);
    scored.push({ move, score: s });
  }

  // 按分数排序
  scored.sort((a, b) => b.score - a.score);

  // 随机扰动：从 top-N 中随机选一个
  const topN = Math.max(1, Math.floor(scored.length * (1 - randomness)));
  const pool = scored.slice(0, topN);
  const picked = pool[Math.floor(Math.random() * pool.length)];
  return picked.move;
}

/* ------------------------------------------------------------------ */
/* 主入口                                                              */
/* ------------------------------------------------------------------ */

const TT = new TranspositionTable(80000);

/**
 * @param {Array} board - 10x9 棋盘
 * @param {'r'|'b'} color
 * @param {'easy'|'normal'|'hard'|'expert'} level
 * @returns {[[number, number], [number, number]] | null} [from, to]
 */
function chooseMove(board, color, level = 'normal') {
  const cfg = LEVEL_CONFIG[level] || LEVEL_CONFIG.normal;
  const work = cloneBoard(board);

  // 先看能否立即获胜（吃将）
  const allMoves = generateAllMoves(work, color);
  for (const move of allMoves) {
    const target = work[move[1][0]][move[1][1]];
    if (target && target.t === 'K') {
      // 吃掉对方将/帅！
      return move;
    }
  }

  if (cfg.depth === 0) {
    // easy：贪心 + 随机
    return greedyMove(work, color, cfg.randomness);
  }

  if (cfg.useTT) TT.clear(); // 每步清空避免跨局面污染

  const { move } = alphaBeta(work, cfg.depth, -Infinity, Infinity, color, color, TT, 0);
  return move || greedyMove(work, color, 0);
}

module.exports = { chooseMove, evaluate, LEVEL_CONFIG };

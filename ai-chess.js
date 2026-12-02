'use strict';

/**
 * 中国象棋 AI —— 局面评估 + alpha-beta 搜索
 * 复用 rules-xiangqi.js 的棋规引擎（genMoves / legalMovesFrom / cloneBoard）
 * 难度：easy（贪心）/ normal（深度 2）/ hard（深度 3）
 */

const rules = require('./rules-xiangqi');
const { cloneBoard, legalMovesFrom } = rules;

/* ------------------------------------------------------------------ */
/* 棋子价值 & 位置加成                                                  */
/* ------------------------------------------------------------------ */

// 基础棋子价值（兵最小，車最大）
const PIECE_VALUE = {
  K: 10000,  // 将/帅 —— 理论价值
  R: 900,    // 車
  C: 450,    // 炮
  N: 400,    // 馬
  B: 200,    // 相/象
  A: 200,    // 士/仕
  P: 100,    // 兵/卒
};

// 兵/卒位置加分表：过河后价值渐增，越靠对方底线越值钱
// 红方视角，行号 9 在上，0 在下（红方底线是行 9）
function pawnBonus(r, c, color) {
  // 红方过河 = r <= 4，黑方过河 = r >= 5
  const crossed = color === 'r' ? r <= 4 : r >= 5;
  if (!crossed) return 0;
  // 过河兵每多前进一格加 15
  const advance = color === 'r' ? (9 - r) : r;
  let bonus = advance * 15;
  // 靠近对方底线（r 接近对方底线）额外加分
  bonus += (color === 'r' ? r : 9 - r) < 2 ? 30 : 0;
  // 中路的兵价值更高
  if (c >= 3 && c <= 5) bonus += 10;
  return bonus;
}

// 車的位置加分：靠近中心、活跃位置
function rookBonus(r, c) {
  let b = 0;
  // 中路/肋道
  if (c >= 3 && c <= 5) b += 5;
  // 过河（接近对方）
  if (r <= 4) b += 10;
  return b;
}

// 马的位置加分：靠近中心、河界一带
function knightBonus(r, c) {
  let b = 0;
  if (c >= 3 && c <= 5) b += 5;
  // 河界附近（3/6 行）
  if (r === 3 || r === 6) b += 8;
  // 进入对方阵营
  if (r <= 4) b += 12;
  return b;
}

// 炮的位置加分：中路活跃
function cannonBonus(r, c) {
  let b = 0;
  if (c >= 3 && c <= 5) b += 6;
  // 过河活跃
  if (r <= 4) b += 8;
  return b;
}

/* ------------------------------------------------------------------ */
/* 局面评估                                                             */
/* ------------------------------------------------------------------ */

// 将/帅位置坐标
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

// 将/帅安全度：己方九宫格内己方棋子越多越安全
function kingSafety(board, color) {
  const k = kingPos(board, color);
  if (!k) return -1000;
  let safe = 0;
  const palace = color === 'r' ? [[7, 3], [7, 4], [7, 5], [8, 3], [8, 4], [8, 5], [9, 3], [9, 4], [9, 5]]
                               : [[0, 3], [0, 4], [0, 5], [1, 3], [1, 4], [1, 5], [2, 3], [2, 4], [2, 5]];
  for (const [r, c] of palace) {
    const p = board[r][c];
    if (p && p.c === color && (p.t === 'A' || p.t === 'B')) safe += 20;
  }
  // 将/帅在九宫正中加分
  if (k[0] === (color === 'r' ? 8 : 1) && k[1] === 4) safe += 10;
  return safe;
}

// 生成局面总分（正值=好）
function evaluate(board, me) {
  const opp = me === 'r' ? 'b' : 'r';
  let score = 0;

  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const p = board[r][c];
      if (!p) continue;
      let val = PIECE_VALUE[p.t] || 0;

      // 位置加成
      if (p.t === 'P') val += pawnBonus(r, c, p.c);
      else if (p.t === 'R') val += rookBonus(r, c);
      else if (p.t === 'N') val += knightBonus(r, c);
      else if (p.t === 'C') val += cannonBonus(r, c);

      score += (p.c === me ? val : -val);
    }
  }

  // 将/帅安全度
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

// 快速评估一步走法的好坏（用于排序）
function scoreMove(board, move, color) {
  const [from, to] = move;
  const captured = board[to[0]][to[1]];
  let s = 0;
  if (captured) {
    // 吃子：吃什么加什么
    s += (PIECE_VALUE[captured.t] || 0) * 10;
  }
  // 移动的棋子位置加成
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
  const [from, to] = move;
  const nb = cloneBoard(board);
  nb[to[0]][to[1]] = nb[from[0]][from[1]];
  nb[from[0]][from[1]] = null;
  return nb;
}

/* ------------------------------------------------------------------ */
/* Alpha-Beta 搜索                                                     */
/* ------------------------------------------------------------------ */

function alphaBeta(board, depth, alpha, beta, color, me) {
  if (depth === 0) {
    return { score: evaluate(board, me), move: null };
  }

  const opp = color === 'r' ? 'b' : 'r';
  let moves = generateAllMoves(board, color);
  if (moves.length === 0) {
    // 无棋可走：困毙/被将死
    return { score: color === me ? -90000 : 90000, move: null };
  }

  // 排序：吃子优先，靠前评估节省时间
  moves.sort((a, b) => scoreMove(board, b, color) - scoreMove(board, a, color));

  // 候选数限制：hard 取前 15，normal 取前 10
  moves = moves.slice(0, depth >= 3 ? 15 : 10);

  const isMax = color === me;
  let bestMove = null;
  let bestScore = isMax ? -Infinity : Infinity;

  for (const move of moves) {
    const nb = applyMoveTo(board, move);
    // 将死判断：深度 < 4 时剪枝
    if (depth < 4) {
      const oppMoves = generateAllMoves(nb, opp);
      if (oppMoves.length === 0) {
        // 对方无棋可走 = 我将死对方
        const winScore = color === me ? 80000 - (5 - depth) * 100 : -(80000 - (5 - depth) * 100);
        return { score: winScore, move };
      }
    }
    const { score } = alphaBeta(nb, depth - 1, alpha, beta, opp, me);

    if (isMax) {
      if (score > bestScore) { bestScore = score; bestMove = move; }
      alpha = Math.max(alpha, score);
    } else {
      if (score < bestScore) { bestScore = score; bestMove = move; }
      beta = Math.min(beta, score);
    }
    if (alpha >= beta) break;
  }
  return { score: bestScore, move: bestMove };
}

/* ------------------------------------------------------------------ */
/* 贪心走法（easy 难度）                                                */
/* ------------------------------------------------------------------ */

function greedyMove(board, color) {
  let moves = generateAllMoves(board, color);
  if (moves.length === 0) return null;

  // 排序优先吃子
  moves.sort((a, b) => scoreMove(board, b, color) - scoreMove(board, a, color));

  let best = moves[0];
  let bestScore = -Infinity;
  for (const move of moves.slice(0, 20)) {
    const nb = applyMoveTo(board, move);
    const s = evaluate(nb, color);
    if (s > bestScore) { bestScore = s; best = move; }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* 主入口                                                              */
/* ------------------------------------------------------------------ */

/**
 * 选择一步走法
 * @param {Array} board - 10x9 棋盘（与 server.js 同格式）
 * @param {'r'|'b'} color - AI 要走的颜色
 * @param {'easy'|'normal'|'hard'} level
 * @returns {[[number, number], [number, number]] | null} [from, to]
 */
function chooseMove(board, color, level = 'normal') {
  if (level === 'easy') return greedyMove(board, color);

  const depth = level === 'hard' ? 3 : 2;
  const { move } = alphaBeta(cloneBoard(board), depth, -Infinity, Infinity, color, color);
  return move;
}

module.exports = { chooseMove, evaluate };

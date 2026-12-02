'use strict';

/**
 * 五子棋 AI —— 评分系统 + alpha-beta 搜索
 * 零依赖，纯 Node.js 模块
 * 难度：easy（贪心）/ normal（深度 2）/ hard（深度 3）
 */

const SIZE = 15;

// 棋型评分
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

/** 在 board 上 (x,y) 落 color，返回该点的形状分数 */
function pointScore(board, x, y, color) {
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  let total = 0;

  for (const [dx, dy] of dirs) {
    let count = 1;
    let block1 = false;
    let block2 = false;

    // 正方向
    let cx = x + dx, cy = y + dy;
    while (cx >= 0 && cx < SIZE && cy >= 0 && cy < SIZE && board[cy][cx] === color) {
      count++; cx += dx; cy += dy;
    }
    if (cx < 0 || cx >= SIZE || cy < 0 || cy >= SIZE || board[cy][cx] === other(color)) block1 = true;

    // 负方向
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

/** 局面整体评分：己方 - 敌方（带权重） */
function evaluate(board, me) {
  const opp = other(me);
  let myScore = 0;
  let oppScore = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const c = board[y][x];
      if (c === me) myScore += pointScore(board, x, y, me);
      else if (c === opp) oppScore += pointScore(board, x, y, opp);
    }
  }
  // 防守权重略高
  return myScore - oppScore * 1.1;
}

/** 获取候选落子点：仅取已有棋子周围 2 格内的空点 */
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
  if (!hasAny) return [[7, 7]]; // 空盘落天元
  return result;
}

/** 排序候选点：简单评估后取前 N 个 */
function rankCandidates(board, color, limit = 12) {
  const cands = candidates(board);
  const scored = cands.map(([x, y]) => {
    board[y][x] = color;
    const s = pointScore(board, x, y, color);
    board[y][x] = null;
    return { x, y, s };
  });
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((p) => [p.x, p.y]);
}

/** 快速胜负检查 */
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

// Alpha-Beta 搜索
function alphaBeta(board, depth, alpha, beta, color, me) {
  // 终止：搜索深度用完
  if (depth === 0) {
    return { score: evaluate(board, me), move: null };
  }

  const cands = rankCandidates(board, color, 10);
  if (cands.length === 0) {
    return { score: evaluate(board, me), move: null };
  }

  const isMax = color === me;
  let bestMove = null;
  let bestScore = isMax ? -Infinity : Infinity;

  for (const [x, y] of cands) {
    board[y][x] = color;
    // 对手已赢？
    if (depth < 4 && isWin(board, x, y, color)) {
      board[y][x] = null;
      const winScore = color === me ? 900000 : -900000;
      return { score: winScore, move: [x, y] };
    }
    const { score } = alphaBeta(board, depth - 1, alpha, beta, other(color), me);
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
  return { score: bestScore, move: bestMove };
}

/** 贪心：只看当前步，选威胁最大的 */
function greedyMove(board, color) {
  const cands = candidates(board);
  let best = null, bestScore = -Infinity;
  for (const [x, y] of cands) {
    board[y][x] = color;
    // 立即获胜点
    if (isWin(board, x, y, color)) { board[y][x] = null; return [x, y]; }
    const s = pointScore(board, x, y, color);
    board[y][x] = null;
    if (s > bestScore) { bestScore = s; best = [x, y]; }
  }
  // 同时检查对手下一步是否能赢，必须堵
  const opp = other(color);
  for (const [x, y] of cands) {
    board[y][x] = opp;
    if (isWin(board, x, y, opp)) { board[y][x] = null; return [x, y]; }
    board[y][x] = null;
  }
  return best;
}

/** 主入口：返回 AI 走法 [x, y] */
function chooseMove(board, color, level = 'normal') {
  const work = cloneBoard(board);

  // 空盘落天元
  let hasAny = false;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (work[y][x]) { hasAny = true; break; }
  if (!hasAny) return [7, 7];

  // 先看能否立即获胜
  const cands = candidates(work);
  for (const [x, y] of cands) {
    work[y][x] = color;
    if (isWin(work, x, y, color)) { work[y][x] = null; return [x, y]; }
    work[y][x] = null;
  }
  // 必须堵对手成五点
  const opp = other(color);
  for (const [x, y] of cands) {
    work[y][x] = opp;
    if (isWin(work, x, y, opp)) { work[y][x] = null; return [x, y]; }
    work[y][x] = null;
  }

  if (level === 'easy') return greedyMove(work, color);

  const depth = level === 'hard' ? 3 : 2;
  const { move } = alphaBeta(work, depth, -Infinity, Infinity, color, color);
  return move || greedyMove(work, color);
}

module.exports = { chooseMove, evaluate, SIZE, newBoard, cloneBoard };

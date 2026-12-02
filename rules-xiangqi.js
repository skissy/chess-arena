'use strict';

/**
 * 象棋棋规引擎 —— 独立模块
 * 提供棋盘生成、合法走法、将安全度、中式记谱
 * 供 server.js（权威校验）和 ai-chess.js（局面评估）共同使用
 */

const BACK_RANK = ['R', 'N', 'B', 'A', 'K', 'A', 'B', 'N', 'R'];

function newBoard() {
  const b = Array.from({ length: 10 }, () => Array(9).fill(null));
  for (let c = 0; c < 9; c++) {
    b[0][c] = { t: BACK_RANK[c], c: 'b' };
    b[9][c] = { t: BACK_RANK[c], c: 'r' };
  }
  b[2][1] = { t: 'C', c: 'b' };
  b[2][7] = { t: 'C', c: 'b' };
  b[7][1] = { t: 'C', c: 'r' };
  b[7][7] = { t: 'C', c: 'r' };
  for (const c of [0, 2, 4, 6, 8]) {
    b[3][c] = { t: 'P', c: 'b' };
    b[6][c] = { t: 'P', c: 'r' };
  }
  return b;
}

function cloneBoard(b) {
  return b.map((row) => row.map((p) => (p ? { t: p.t, c: p.c } : null)));
}

function inPalace(color, r, c) {
  if (c < 3 || c > 5) return false;
  return color === 'r' ? r >= 7 && r <= 9 : r >= 0 && r <= 2;
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function genMoves(b, r, c) {
  const p = b[r][c];
  if (!p) return [];
  const out = [];
  const push = (rr, cc) => {
    if (rr < 0 || rr > 9 || cc < 0 || cc > 8) return;
    const q = b[rr][cc];
    if (q && q.c === p.c) return;
    out.push([rr, cc]);
  };

  switch (p.t) {
    case 'K': {
      for (const [dr, dc] of DIRS) {
        if (inPalace(p.c, r + dr, c + dc)) push(r + dr, c + dc);
      }
      const dir = p.c === 'r' ? -1 : 1;
      for (let rr = r + dir; rr >= 0 && rr <= 9; rr += dir) {
        const q = b[rr][c];
        if (q) {
          if (q.t === 'K' && q.c !== p.c) out.push([rr, c]);
          break;
        }
      }
      break;
    }
    case 'A': {
      for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (inPalace(p.c, r + dr, c + dc)) push(r + dr, c + dc);
      }
      break;
    }
    case 'B': {
      for (const [dr, dc] of [[2, 2], [2, -2], [-2, 2], [-2, -2]]) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
        if (p.c === 'r' ? rr < 5 : rr > 4) continue;
        if (b[r + dr / 2][c + dc / 2]) continue;
        push(rr, cc);
      }
      break;
    }
    case 'N': {
      for (const [dr, dc] of [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [-1, 2], [1, -2], [-1, -2]]) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || rr > 9 || cc < 0 || cc > 8) continue;
        const lr = r + (Math.abs(dr) === 2 ? dr / 2 : 0);
        const lc = c + (Math.abs(dc) === 2 ? dc / 2 : 0);
        if (b[lr][lc]) continue;
        push(rr, cc);
      }
      break;
    }
    case 'R': {
      for (const [dr, dc] of DIRS) {
        let rr = r + dr, cc = c + dc;
        while (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 8) {
          const q = b[rr][cc];
          if (!q) { out.push([rr, cc]); }
          else { if (q.c !== p.c) out.push([rr, cc]); break; }
          rr += dr; cc += dc;
        }
      }
      break;
    }
    case 'C': {
      for (const [dr, dc] of DIRS) {
        let rr = r + dr, cc = c + dc;
        let screen = false;
        while (rr >= 0 && rr <= 9 && cc >= 0 && cc <= 8) {
          const q = b[rr][cc];
          if (!screen) {
            if (!q) out.push([rr, cc]);
            else screen = true;
          } else if (q) {
            if (q.c !== p.c) out.push([rr, cc]);
            break;
          }
          rr += dr; cc += dc;
        }
      }
      break;
    }
    case 'P': {
      const dir = p.c === 'r' ? -1 : 1;
      push(r + dir, c);
      const crossed = p.c === 'r' ? r <= 4 : r >= 5;
      if (crossed) { push(r, c - 1); push(r, c + 1); }
      break;
    }
  }
  return out;
}

function findKing(b, color) {
  const back = color === 'r' ? 9 : 0;
  for (let dr = 0; dr < 3; dr++) {
    const r = color === 'r' ? back - dr : back + dr;
    for (let c = 3; c <= 5; c++) {
      const p = b[r][c];
      if (p && p.t === 'K' && p.c === color) return [r, c];
    }
  }
  for (let i = 0; i < 10; i++) for (let j = 0; j < 9; j++) {
    const p = b[i][j];
    if (p && p.t === 'K' && p.c === color) return [i, j];
  }
  return null;
}

function attacked(b, r, c, byColor) {
  for (let i = 0; i < 10; i++) for (let j = 0; j < 9; j++) {
    const p = b[i][j];
    if (!p || p.c !== byColor) continue;
    for (const [rr, cc] of genMoves(b, i, j)) {
      if (rr === r && cc === c) return true;
    }
  }
  return false;
}

function kingSafeAfter(b, color, from, to) {
  const nb = cloneBoard(b);
  nb[to[0]][to[1]] = nb[from[0]][from[1]];
  nb[from[0]][from[1]] = null;
  const k = findKing(nb, color);
  if (!k) return null;
  return attacked(nb, k[0], k[1], color === 'r' ? 'b' : 'r') ? null : nb;
}

function legalMovesFrom(b, color, r, c) {
  const p = b[r][c];
  if (!p || p.c !== color) return [];
  const res = [];
  for (const to of genMoves(b, r, c)) {
    if (kingSafeAfter(b, color, [r, c], to)) res.push(to);
  }
  return res;
}

function legalMoveMap(b, color) {
  const map = {};
  for (let i = 0; i < 10; i++) for (let j = 0; j < 9; j++) {
    const p = b[i][j];
    if (!p || p.c !== color) continue;
    const ms = legalMovesFrom(b, color, i, j);
    if (ms.length) map[i + ',' + j] = ms;
  }
  return map;
}

function boardJSON(board) {
  return board.map((row) => row.map((p) => (p ? p.c + p.t : null)));
}

function positionKey(board, turn) {
  return turn + ':' + JSON.stringify(boardJSON(board));
}

// 中式记谱
const PIECE_NAME = {
  r: { K: '帥', A: '仕', B: '相', N: '馬', R: '車', C: '炮', P: '兵' },
  b: { K: '將', A: '士', B: '象', N: '馬', R: '車', C: '砲', P: '卒' },
};
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

function fileOf(color, col) {
  return color === 'r' ? 9 - col : col + 1;
}
function numOf(color, n) {
  return color === 'r' ? CN_NUM[n - 1] || String(n) : String(n);
}

function moveNotation(board, from, to) {
  const [fr, fc] = from;
  const [tr, tc] = to;
  const p = board[fr][fc];
  if (!p) return '';
  const color = p.c;
  const name = PIECE_NAME[color][p.t];

  const sameFile = [];
  for (let r = 0; r < 10; r++) {
    const q = board[r][fc];
    if (q && q.c === color && q.t === p.t) sameFile.push(r);
  }

  let head;
  if (sameFile.length >= 2) {
    const ordered = sameFile.sort((a, b) => (color === 'r' ? a - b : b - a));
    const idx = ordered.indexOf(fr);
    let pos;
    if (ordered.length === 2) pos = idx === 0 ? '前' : '後';
    else if (ordered.length === 3) pos = ['前', '中', '後'][idx];
    else pos = ['前', '二', '三', '四', '後'][idx] || numOf(color, fileOf(color, fc));
    head = pos + name;
  } else {
    head = name + numOf(color, fileOf(color, fc));
  }

  const isDiagonal = p.t === 'N' || p.t === 'B' || p.t === 'A';
  const forward = color === 'r' ? tr < fr : tr > fr;

  if (fc === tc) {
    return head + (forward ? '進' : '退') + numOf(color, Math.abs(tr - fr));
  }
  if (isDiagonal) {
    return head + (forward ? '進' : '退') + numOf(color, fileOf(color, tc));
  }
  return head + '平' + numOf(color, fileOf(color, tc));
}

module.exports = {
  newBoard,
  cloneBoard,
  genMoves,
  findKing,
  attacked,
  kingSafeAfter,
  legalMovesFrom,
  legalMoveMap,
  boardJSON,
  positionKey,
  moveNotation,
};

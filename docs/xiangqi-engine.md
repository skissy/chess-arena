# 象棋棋规引擎与记谱设计

五子棋棋规简单（占位、四方向五子），本节专注象棋的服务端棋规实现。

## 1. 棋盘表示

```js
const board = [
  [null, {t:'R', c:'b'}, {t:'N', c:'b'}, ... ],   // row 0
  ...
  [{t:'P', c:'r'}, null, null, null, null, null, null, null, {t:'P', c:'r'}], // row 6
  ...
  [null, {t:'R', c:'r'}, ... ],                    // row 9
];
```

- 10 行 × 9 列，row 0 在黑方，row 9 在红方
- 棋子类型：`K` 将/帅、`A` 士/仕、`B` 象/相、`N` 马、`R` 车、`C` 炮、`P` 卒/兵
- 颜色：`b`（黑）、`r`（红）
- 空位置：`null`

## 2. 棋规校验两层走法生成

```
genMoves(board, r, c)          // 第一层：生成"伪合法"走法（不考虑自将）
    ↓
legalMovesFrom(board, color, r, c)   // 第二层：过滤掉走后己方被将军的走法
```

### 2.1 genMoves — 各棋子走法

| 棋子 | 代码 | 走法要点 |
|---|---|---|
| 将/帅 K | 王宫 3×3 九宫格内横竖各一步；**白脸将**——同列中间无子可"飞吃"对方将 |
| 士/仕 A | 王宫内斜角一步（四个对角线方向） |
| 象/相 B | 田字走法，斜两步；**象不过河**（红方 rr<5、黑方 rr>4）；**塞象眼**（中心点不能有子） |
| 马 N | 日字走法，8 个方向；**蹩马腿**——如果横向走两格，中间横向邻居不能有子；纵向走两格同理 |
| 车 R | 横竖任意距离，遇子则停（吃或挡） |
| 炮 C | 同车，但**吃子必须隔一枚棋子（炮架）**；不吃子时同车走法 |
| 卒/兵 P | 过河前只能向前一步；**过河后可左右**一步 |

### 2.2 王宫边界

```js
function inPalace(color, r, c) {
  if (c < 3 || c > 5) return false;         // 王宫是中间三列
  return color === 'r' ? r >= 7 && r <= 9   // 红方王宫在 row 7-9
                       : r >= 0 && r <= 2;  // 黑方王宫在 row 0-2
}
```

### 2.3 白脸将的实现技巧

在 `genMoves` 里 K 的走法处理：
```js
// 先处理王宫内的常规四向一步
// 然后额外处理白脸将：
const dir = p.c === 'r' ? -1 : 1;   // 红方往上找（row 减小），黑方往下找
for (let rr = r + dir; rr >= 0 && rr <= 9; rr += dir) {
  const q = b[rr][c];
  if (q) {
    if (q.t === 'K' && q.c !== p.c) out.push([rr, c]);  // 同列对方将，无子阻隔 → 合法
    break;                                               // 遇到任意子就停
  }
}
```

这一步就把"同列无子 + 对方将"的组合判定出来了，不需要额外标记"将军"——只要 genMoves 把这步当成合法走法，后面的 `legalMovesFrom` 会自动处理合法性过滤。

## 3. 将军与自将过滤

### 3.1 kingSafeAfter

```js
function kingSafeAfter(board, color, from, to) {
  // 1. clone 棋盘
  // 2. 执行这步
  // 3. 找己方将
  // 4. 检查对方所有棋子能不能吃到这步将
  // 5. 能吃到 → 返回 null（自将，不合法）
  //    吃不到 → 返回执行后的新棋盘
}
```

这个函数是所有"合法走法"的最终裁决。它把"走后会不会被自己将军"和"能不能主动将军对方"统一处理——因为"对方被将军"只是"对方的将处于被攻击状态"，和"自将"逻辑完全一样。

### 3.2 attacked 全棋盘扫描

```js
function attacked(board, r, c, byColor) {
  // 遍历所有 byColor 方的棋子
  // 每个棋子 genMoves，看返回的目标里有没有 [r, c]
}
```

性能上，这意味着每次走法合法性检查都要遍历整个棋盘（10×9=90 格），每格 genMoves。对于轻量场景（一局几百步、几秒响应）完全够用，但如果要扩展到高并发，可以考虑：

- 预计算合法走法缓存（`legalCache` —— 本项目已经做了，见下文）
- 增量更新（只检查走子附近的棋子）
- 位图表示棋盘（bitboards，专业棋类引擎做法）

## 4. 终局判定

`applyMove` 的末尾：

```js
const oppLegal = legalMoveMap(board, 对方color);  // 对方所有合法走法
const oppKing = findKing(board, 对方color);
room.check = oppKing && attacked(board, oppKing, 当前方);

if (Object.keys(oppLegal).length === 0) {
  room.status = 'over';
  room.winner = 当前方;
  room.endReason = room.check ? 'checkmate' : 'stalemate';
} else {
  // 没被将死也没被困毙，继续检查局面重复
}
```

关键 insight：**用"对方没有任何合法走法"统一判定将死和困毙**，再结合 `check` 标记区分是被将军（checkmate）还是单纯没地方走（stalemate）。

## 5. 重复局面判和

```js
room.positions = Map<positionKey, count>
// positionKey = turn + ':' + JSON.stringify(boardJSON(board))
```

每次走子后：
```js
const key = positionKey(board, turn);
const repetitions = (room.positions.get(key) || 0) + 1;
room.positions.set(key, repetitions);

if (repetitions >= 3) {
  // 同一局面出现三次 → 和棋
  // 但如果重复过程中单方一直在将军 → 长将判负
  const checking = room.check && room.checkStreak[color] >= 2;
  room.winner = checking && !mutualChecking ? 对方 : null;
  room.endReason = checking ? 'repetition-check' : 'repetition';
}
```

**长将判负的规则**：连续将军 2 次以上（`checkStreak >= 2`）的一方，在重复局面出现时判负。双方互长将则和棋。

**不实现**：长捉、一将一捉等完整竞赛细则。本项目定位是轻量娱乐，这些细则太过复杂且边界条件多。

## 6. 合法走法缓存

```js
room.legalCache = { seq, color, map }
```

快照生成时，如果请求者是当前执子方：
```js
if (room.legalCache.seq !== room.seq || room.legalCache.color !== myColor) {
  room.legalCache = {
    seq: room.seq,
    color: myColor,
    map: legalMoveMap(board, myColor)
  };
}
legal = room.legalCache.map;
```

缓存失效条件：
- 任何 bump(room) 都会让 seq +1 → 缓存自然失效
- 象棋有额外的 `onBump` 钩子：`room.legalCache = null`，确保不会意外拿到脏缓存

## 7. 中式记谱生成

### 7.1 纵线编号

红方视角：从右往左数 1 到 9，用中文数字「一、二、三、四、五、六、七、八、九」。
黑方视角：从右往左数 1 到 9，用阿拉伯数字「1、2、3、4、5、6、7、8、9」。

红方在 row 9 看棋盘，它的"右"是 col 8；黑方在 row 0 看棋盘，它的"右"也是 col 8。所以：
```js
function fileOf(color, col) {
  return color === 'r' ? 9 - col : col + 1;
}
```

### 7.2 同列棋子消歧

如果同一纵线上有多个同种棋子（比如两匹马、两炮），不能都写「马二进三」，要区分前后位置。

```js
// 走子前，检查同列有没有同种同色的其他棋子
const sameFile = [];
for (let r = 0; r < 10; r++) {
  const q = board[r][fc];
  if (q && q.c === color && q.t === p.t) sameFile.push(r);
}

// 同列有 2 个 → 前 / 後（红方从上往下，黑方从下往上）
// 同列有 3 个 → 前 / 中 / 後
// 同列有 4+ 个 → 前 / 二 / 三 / 四 / 後
```

### 7.3 平移 / 进退

```
fc === tc（同纵线）→ 进退，步数 = |tr - fr|
斜走子（N/B/A）→ 进/退 + 目标纵线编号
其他（R/C/P）不同纵线 → 平 + 目标纵线编号
```

进退方向：红方 tr < fr 为进（往下走），黑方 tr > fr 为进（往上走）。

### 7.4 记谱示例

| 红方走法 | 代码生成 | 走子 |
|---|---|---|
| 炮二平五 | `head='炮二'` → `平` + `fileOf(r,5)='五'` | 第 2 列的炮走到第 5 列 |
| 马8进7（黑方）| `head='马8'` → `进` + `fileOf(b,6)='7'` | 黑方第 8 列的马走到第 7 列方向 |
| 前车平五 | 同列两炮，前者走到第 5 列 | 消歧用「前」 |
| 後炮进一 | 同列两炮，后者往前进一步 | 消歧用「後」 |
| 中卒平四 | 同列三卒，中间的走到第 4 列 | 消歧用「中」 |

## 8. 与五子棋的设计对比

| 维度 | 象棋 | 五子棋 |
|---|---|---|
| 走法复杂度 | 每个棋子独立规则 + 蹩马腿/塞象眼/白脸将/自将 | 只检查占位 |
| 合法走法预览 | 需要（前端高亮合法落点） | 不需要 |
| 终局判定 | 将死/困毙/重复局面/长将 | 四方向五子/棋盘满 |
| 将军标记 | 需要（前端红色闪烁） | 无此概念 |
| 棋谱格式 | 中文专业记谱（炮二平五） | 坐标格式（H8） |
| 棋盘大小 | 10×9 | 15×15 |
| 回合方 | r（红）先行 | b（黑）先行 |
| 每步限时 | 90 秒 | 60 秒 |

## 9. applyMove 的返回值设计

返回 `null` 表示成功，返回错误字符串表示失败。所有上层 API 直接 `if (err) return 400 err`。

```js
function applyMove(room, color, from, to) {
  if (room.status !== 'playing') return '对局尚未开始或已结束';
  if (room.turn !== color) return '还没轮到你走棋';
  if (!inBounds(from, to)) return '坐标不合法';
  const piece = room.board[fr][fc];
  if (!piece || piece.c !== color) return '请选择自己的棋子';
  
  const legal = legalMovesFrom(room.board, color, fr, fc);
  if (!legal.some(([r,c]) => r === tr && c === tc)) return '这一步不符合棋规';
  
  // 执行走子、更新状态、终局判定、bump
  return null;
}
```

这比抛异常更简洁——异常只留给真正的程序错误，业务错误用返回值。

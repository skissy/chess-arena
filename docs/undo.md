# 悔棋功能设计

## 1. 规则

| 场景 | 行为 |
|---|---|
| 人机对战 | 电脑自动同意，立即回退 |
| 多人对战 | 发起悔棋请求，对手手动「同意 / 拒绝」 |
| 次数 | 每人每局 3 次；成功回退才扣次数，被拒绝不扣 |
| 回退粒度 | 回到请求方回合：撤销自己最近一手；若对手已应手，连对手那一手一起撤销（1~2 手） |
| 时效 | 请求 30 秒内无响应自动失效；期间任意一方落子也立即失效 |
| 限制 | 仅 `status === 'playing'` 可悔棋；观战者不可用 |

## 2. 核心思路：每步快照

在落子前把整盘状态压入快照栈，悔棋时直接恢复「自己最后一手之前」的快照，不做反向推算。

```text
走子前 → push 快照(棋盘, turn, check, lastMove, moveCount, movesLen, checkStreak, positions 增量)
走子   → 正常修改棋盘
悔棋   → 找到栈中最后一条 turn === 我的颜色 的快照
        → 逆序回滚它及其之后各手的 positions 增量
        → 恢复棋盘 / 回合 / 棋谱，截断快照栈
```

粒度天然满足 1~2 手：

- 我刚走、对手未应：栈顶就是我，回退 1 层，回到我的回合；
- 我刚走、对手已应：栈顶是对手，再往前是我，回退 2 层，同时撤销对手应手。

## 3. 数据结构

房间对象新增字段：

```js
undoStack: [],                 // 每步快照，上限 200
undoUsed: { r: 0, b: 0 },      // 已用次数（五子棋为 { b: 0, w: 0 }）
undoRequest: null,             // { by, at, deadline }
```

快照条目：

```js
{
  board,            // 深拷贝棋盘
  turn, check, lastMove, moveCount, movesLen,
  checkStreak,      // 象棋专有
  status, winner, endReason, winLine, turnStartedAt,
  posKey            // 该手对 positions 的增量 key，用于回滚
}
```

`positions` 不整表拷贝（避免 200 份 Map 占内存），只记录本手新增 / 递增的 key，悔棋时逐条减回去。

## 4. 服务端

### 4.1 常量

```js
const UNDO_LIMIT = 3;          // 每人每局次数
const MAX_UNDO = 200;          // 快照上限
const UNDO_WAIT_MS = 30 * 1000; // 多人请求有效期
```

### 4.2 悔棋执行

```js
function undoFor(room, color) {
  // 1. 从栈顶找到最后一条 turn === color，找不到返回「你还没有走过棋，无法悔棋」
  // 2. 从栈顶到该条（含）逆序回滚 positions 增量
  // 3. 恢复快照：board / moves.length / moveCount / turn / check / lastMove / checkStreak
  // 4. status='playing'，winner/endReason/winLine 清空，turnStartedAt=now
  // 5. 截断快照栈，undoUsed[color]++，undoRequest=null
  // 6. 取消 AI 定时器，清 legalCache
}
```

由调用方统一 `bump(room)`。

### 4.3 applyMove

- 校验全部通过、落子之前压快照。
- 更新 `positions` 时把 key 记到刚压入的快照上。
- 落子成功后清空 `undoRequest`（落子让待处理请求失效）。
- 快照超过 200 时从头部淘汰。

### 4.4 snapshot

```js
undo: {
  remaining: 3 - room.undoUsed[myColor],   // 观战者为 0
  canRequest: isPlayer && status==='playing' && remaining>0
              && !room.undoRequest && hasMyMove,
  pending: room.undoRequest && {
    by, at, deadline,
    mine: by === myColor,
    canRespond: isPlayer && by !== myColor
  }
}
```

snapshot 内顺带清理已过期（`now > deadline`）的请求。

### 4.5 resetGame

清空 `undoStack`、`undoUsed`、`undoRequest`。

### 4.6 接口

```
POST /api/rooms/:id/undo              （象棋）
POST /api/gomoku/rooms/:id/undo       （五子棋）
```

请求体：

```json
{ "token": "...", "action": "request" }
```

`action`：

- `request`（缺省）：棋手且对局中、有剩余次数、无挂起请求；人机直接回退，多人创建 30 秒有效的请求并写系统消息。
- `accept` / `reject`：仅 `pending.by` 的对手可操作，检查未过期；同意则回退并扣次数，拒绝只清除请求。两者都写系统消息。

响应沿用 `{ ok, state }` / `{ ok:false, error }`。

## 5. 前端

### 5.1 按钮

两个对局页在「认输」「重新开始」之间新增：

```html
<button id="undoBtn" class="btn btn-ghost btn-sm" disabled>悔棋</button>
```

状态：

| 状态 | 显示 |
|---|---|
| 可悔棋 | `悔棋 (剩 2)` 可点 |
| 已用完 / 无棋可悔 / 观战 | `悔棋` 禁用 |
| 我发出请求 | `等待对方同意…` 禁用 |
| 对方请求中 | 禁用，由弹窗处理 |

### 5.2 交互

- 点击悔棋 → `confirmDialog`（站内深色弹窗，不用浏览器 confirm）确认，再 POST `action: 'request'`。
- 轮询发现 `undo.pending.canRespond` 且 `pending.at` 为新值 → 自动弹窗「同意 / 拒绝」，用 `S.undoPromptAt` 去重。
- `confirmDialog` 增加 `cancelText` 参数（默认「取消」），每次调用重设按钮文案，避免残留。

## 6. 边界

- 首手前悔棋 → 拒绝「你还没有走过棋」。
- 请求挂起时落子 → 请求作废，快照照常压栈。
- 悔棋后 `turnStartedAt = now`，重新给足思考时间。
- 人机悔棋必须取消 AI 定时器，防止 AI 基于旧棋盘落子。
- 悔棋后清 `legalCache`，合法走法立即刷新。
- 认输 / 重开 / 解散 → 清空 `undoRequest`。
- 次数用尽后按钮置灰，服务端仍二次校验。

## 7. 测试

1. 象棋人机：人类走一手 + AI 应一手 → 悔棋 → 棋盘 / moveCount / turn 回到 2 手前，`undoUsed.r === 1`。
2. 连续悔棋 3 次后第 4 次被拒。
3. 多人：A 请求 → pending 出现；B 同意 → 回退；B 拒绝 → 局面不变。
4. 多人：A 请求期间 B 落子 → 请求失效。
5. 五子棋：同样验证 1~2 手回退与次数限制。
6. 象棋重复局面：悔棋后重走同一手，`positions` 计数正确，不误判三次重复。
7. 过期：deadline 设为过去 → sync 后 pending 为 null。

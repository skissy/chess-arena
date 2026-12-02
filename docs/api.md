# API 接口设计

## 1. 约定

- **Base URL**：同一 Origin，没有跨域问题
- **Content-Type**：请求 `application/json`，响应 `application/json; charset=utf-8`
- **错误响应**：统一 `{ "ok": false, "error": "人类可读错误信息" }`
- **成功响应**：`{ "ok": true, ... }`
- **rate limit 响应**：HTTP 429
- **棋室 ID**：8 位十六进制字符串（`crypto.randomBytes(4).toString('hex')`）
- **身份 Token**：32 位十六进制字符串，创建/加入棋室时颁发，后续请求通过 body.token 或 query.token 传递
- **请求体上限**：16384 字节（由 `readBody` 强制限制）

## 2. 象棋 API

### 2.1 大厅列表

```
GET /api/rooms
```

**响应：**
```json
{
  "ok": true,
  "rooms": [
    {
      "id": "a1b2c3d4",
      "name": "中炮对屏风马",
      "status": "playing",          // waiting | playing | over
      "red": "张三",
      "black": "李四",
      "redOnline": true,
      "blackOnline": false,
      "spectators": 3,
      "moveCount": 27,
      "lastActive": 1700000000000
    }
  ],
  "serverNow": 1700000000000
}
```

排序规则：`playing` > `waiting` > `over`，同状态按 lastActive 降序。对局结束 20 分钟后从大厅隐藏（但 room 本身 3 小时后才真正删除）。

### 2.2 创建棋室

```
POST /api/rooms
```

**请求体：**
```json
{
  "roomName": "中炮对屏风马",   // 可选，默认 "无名棋室"
  "name": "红方棋手"            // 可选，默认 "红方棋手"
}
```

**响应：**
```json
{
  "ok": true,
  "roomId": "a1b2c3d4",
  "token": "e7a1f9...",
  "state": { ... }                // 详见 2.8 状态快照
}
```

限流：每 IP 每 10 分钟最多 20 次。全局最多 300 个棋室（超限返回 503）。创建者自动执红先行。

### 2.3 加入棋室

```
POST /api/rooms/:id/join
```

**请求体：**
```json
{
  "token": "e7a1f9...",          // 已有 token 可回归
  "name": "李四",                 // 昵称
  "seat": "auto"                 // "r" | "b" | "auto" | "spec"，默认 "spec"
}
```

**seat 语义：**
- `"r"` / `"b"`：指定座位，被占用则返回 409
- `"auto"`：自动填补空位，空位都被占则变成观战
- `"spec"`：只观战
- 座位被占但持有者 **离线超过 60 秒** → 新玩家可接替，系统发送占位消息到聊天

**老成员回归**：如果带 token 来且原来有座位，直接按原身份进入；改名会释放旧昵称、分配新昵称。

**响应：**
```json
{
  "ok": true,
  "token": "e7a1f9...",          // 新 token 或原 token
  "role": "b",                   // "r" | "b" | "spec"
  "state": { ... }
}
```

限流：每 IP 每 10 分钟最多 120 次。观战席位上限 50 人。

### 2.4 走棋

```
POST /api/rooms/:id/move
```

**请求体：**
```json
{
  "token": "e7a1f9...",
  "from": [4, 4],                // [row, col]，r=0..9, c=0..8
  "to": [2, 4]
}
```

**响应：**
```json
{
  "ok": true,
  "state": { ... }
}
```

失败场景：
- 对局未开始或已结束 → 400 "对局尚未开始或已结束"
- 不是你的回合 → 400 "还没轮到你走棋"
- 坐标越界 → 400 "坐标不合法"
- 没有选中自己的棋子 → 400 "请选择自己的棋子"
- 不合法走法 → 400 "这一步不符合棋规"
- 观战者不能走棋 → 403

### 2.5 聊天

```
POST /api/rooms/:id/chat
```

**请求体：**
```json
{
  "token": "e7a1f9...",
  "text": "好棋！"                 // 最长 60 字，过滤控制字符
}
```

**响应：** `{ "ok": true }`

限流：每 IP 每 10 秒 30 条 + 每成员 700ms 冷却。观战者也能聊天。

### 2.6 认输 / 重开 / 删除

```
POST /api/rooms/:id/resign       认输，对手获胜
POST /api/rooms/:id/rematch     请求重开（双方都请求后重置棋盘）
POST /api/rooms/:id/delete      创建者专属，对局进行中不可删除
```

三者响应格式相同：`{ "ok": true, "state": { ... } }`

### 2.7 同步（长轮询）

```
GET /api/rooms/:id/sync?token=xxx&since=42
```

**参数：**
- `token` 可选：带上后会刷新该成员的 lastSeen（在线判定）
- `since` 可选：客户端持有的最新 seq，见下

**行为：**
- 如果不传 since，或者 since ≠ 当前 room.seq → 立即返回最新快照
- 如果 since 等于当前 seq → **挂起最多 8 秒**，期间房间有任何变更就立即返回；超时也返回当前快照（表示"没有变化"）
- 挂起期间房间被删除 → 返回 404 "棋室不存在或已过期"
- 挂起期间超过限流阈值 → 返回 429

**响应：**
```json
{ "ok": true, "state": { ... } }
```

前端维护一个 `seq` 值，每次 sync 响应后更新为 `state.seq`，下次 sync 带 `since=seq`。这就是长轮询的全部。详见 [sync-and-presence.md](sync-and-presence.md)。

### 2.8 状态快照

所有涉及 room 的 API（join/move/chat/resign/rematch/sync）都会返回 `state` 快照：

```json
{
  "seq": 42,                       // 版本号，每次变更 +1
  "id": "a1b2c3d4",
  "name": "中炮对屏风马",
  "status": "playing",             // waiting | playing | over
  "turn": "r",                     // 当前执子方
  "winner": "b",                   // 胜者，over 时有值
  "endReason": "checkmate",        // checkmate | stalemate | repetition | repetition-check | resign | timeout
  "check": true,                   // 当前将军标志
  "board": [                       // 10×9 棋盘，null 表示空位
    [null, "bR", "bN", "bB", ...],
    ...
    ["rP", null, "rP", ...]
  ],
  "lastMove": { "from": [6, 7], "to": [4, 7], "text": "炮二平五" },
  "history": [                     // 最近 200 手，前端用这个渲染棋谱
    { "n": 1, "color": "r", "text": "炮二平五" },
    { "n": 2, "color": "b", "text": "马8进7" }
  ],
  "moveCount": 27,
  "players": {
    "r": { "name": "张三", "online": true },
    "b": { "name": "李四", "online": false }
  },
  "spectatorsCount": 3,
  "spectators": ["王五", "赵六", "陈七"],   // 在线观战者，最多列 8 个
  "timeLeft": 45200,                // 当前执子方剩余毫秒数
  "limit": 90000,                   // 每步限时
  "chat": [ ... ],                  // 最近 40 条聊天
  "rematch": ["r"],                 // 已请求重开的一方
  "myColor": "r",                   // 当前 token 的角色：r / b / spec
  "legal": {                        // 仅当前执子方有此字段
    "4,4": [[2,4],[2,6],[3,5],[5,5]],
    "7,4": [[6,4]]
  },
  "serverNow": 1700000000000
}
```

## 3. 五子棋 API

与象棋 API 结构完全平行，只是路由前缀和字段名不同：

| 功能 | 象棋 | 五子棋 |
|---|---|---|
| 大厅列表 | `GET /api/rooms` | `GET /api/gomoku/rooms` |
| 创建 | `POST /api/rooms` | `POST /api/gomoku/rooms` |
| 加入 | `POST /api/rooms/:id/join` | `POST /api/gomoku/rooms/:id/join` |
| 走棋 | `POST /api/rooms/:id/move` | `POST /api/gomoku/rooms/:id/move` |
| 聊天 | `POST /api/rooms/:id/chat` | `POST /api/gomoku/rooms/:id/chat` |
| 认输 | `POST /api/rooms/:id/resign` | `POST /api/gomoku/rooms/:id/resign` |
| 重开 | `POST /api/rooms/:id/rematch` | `POST /api/gomoku/rooms/:id/rematch` |
| 同步 | `GET /api/rooms/:id/sync` | `GET /api/gomoku/rooms/:id/sync` |

**五子棋快照差异：**
- `board` 是 15×15 二维数组，值为 `"b"` / `"w"` / `null`
- `turn` 是 `"b"` 或 `"w"`
- 没有 `check`、`legal` 字段（五子棋没有将军和合法走法预览）
- 多了 `winLine`：获胜的五子连线 `[[x,y], [x,y], ...]`
- `timeLeft` 和 `limit` 都是 60000ms（而非象棋 90000ms）
- 走棋接口的请求体用 `x`, `y` 代替 `from`, `to`

## 4. 错误码汇总

| HTTP 状态 | 场景 |
|---|---|
| 200 | 一切 OK |
| 400 | 参数错误、业务校验失败（走棋不合法、对局未开始等） |
| 403 | 权限拒绝（观战者不能走棋、非创建者不能删棋室） |
| 404 | 路由不存在、棋室不存在或已过期 |
| 405 | 非 GET/HEAD 方法访问静态资源 |
| 409 | 座位被占、对局进行中不能删除 |
| 429 | 限流触发（创建棋室太频繁、加入太频繁、聊天太快、同步连接过多） |
| 503 | 棋室总数达上限、观战席已满 |

## 5. 状态机

### 对局状态

```
waiting ──双方入座──→ playing ─────────────────────┐
   ▲                                               │
   │                                               ▼
   └──双方 rematch 都确认─── over ←──认输/超时/和棋─┘
```

- `waiting`：空房或只有一人，棋盘已摆好但不能走棋
- `playing`：双方就位，轮次进行中
- `over`：终局，等双方发起 rematch 或创建者删除

### 成员角色

```
                   指定/自动坐红 → role = "r"
                    ↑
anonymous ──join──→ join? 
                    ↓
                   指定/自动坐黑 → role = "b"
                    ↓
                   只观战 → role = "spec"

spec ──join seat=auto──→ spec 升级为 b 或 w/r
```

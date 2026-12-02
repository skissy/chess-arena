# 实时同步与在线状态设计

## 1. 为什么选长轮询

实时同步有三条路：WebSocket、SSE、HTTP 长轮询。本项目选长轮询，理由：

- **穿透代理**：企业代理、CDN（Cloudflare）、老旧 Nginx 对 WebSocket 支持参差；SSE 和长轮询都是普通 HTTP，几乎没有阻碍。
- **双向够用**：前端 → 服务端靠 POST API（join/move/chat…），服务端 → 前端靠长轮询回包。这个模型对于"偶尔操作、周期性刷新"的棋类对战场景完全够用。
- **零依赖实现**：Node.js 原生 `http` 模块就能做，不需要 socket.io 或 ws 库。

## 2. 长轮询管理器（room-common.js）

`createLongPollManager()` 是核心组件，象棋和五子棋各有一个独立实例。

### 2.1 数据结构

```js
waiters = Map<roomId, Set<resolveFn>>   // 每个房间挂起的 HTTP 请求
ipCounts = Map<ip, number>              // 每个 IP 当前挂起数
total = number                          // 全局挂起总数
```

### 2.2 核心函数

**`waitForChange(room, since, timeoutMs, { req, res, ip })`**

- `since === room.seq` → 需要挂起等待
- `since !== room.seq` → 房间已经变了，立即 resolve('ok')
- 挂起时把一个 resolve 函数塞到 `waiters.get(room.id)` 里，设置 8 秒超时
- 超时 → resolve('ok')（没有变化）
- 客户端断开连接 → `res.once('close')` / `req.once('aborted')` 触发 → resolve('closed')

**`bump(room)`**

- `room.seq += 1`：seq 是单调递增的版本号
- `room.lastActive = Date.now()`：活跃时间戳，用于房间回收
- 遍历 waiter set，全部 resolve('ok') → 它们挂起的 HTTP 请求立即返回

**限流阈值**（象棋和五子棋相同）：
- `maxTotal = 2000`：全局最多同时挂起 2000 个请求
- `maxPerRoom = 100`：单房间最多 100 个观战者挂起
- `maxPerIp = 25`：单 IP 最多 25 个（防一个用户开 N 个标签页刷爆）

### 2.3 完整时序

```
客户端 A                    服务端                       客户端 B
   │                         │                             │
   │── GET sync since=1 ──→  │                             │
   │                         │  seq=1，挂起，Set(A)        │
   │                         │                             │
   │                         │  （8秒内……）                 │
   │                         │←── POST move token=B ──────│
   │                         │  applyMove()                │
   │                         │  bump(room) → seq=2        │
   │                         │  resolve A 的 waiter ──→    │
   │←── { state.seq=2 } ───  │                             │
   │                         │  B 的 move 也返回 state ──→  │
   │                         │                             │
   │── GET sync since=2 ──→  │                             │
   │                         │  seq=2，又挂起              │
   │                         │                             │
   │                         │  （8 秒后超时）              │
   │←── { state.seq=2 } ───  │  timeout, 返回当前快照      │
   │── GET sync since=2 ──→  │  再挂起                     │
   │                         │                             │
```

注意：**超时后客户端必须立刻发起下一次 sync**，形成"挂起 → 回包 → 再挂起"的循环。这个循环保持住，房间的任何变化就能在毫秒级传递。

### 2.4 断线与重连

```
正常：挂起 → 回包 → 立刻再挂起
断线：客户端浏览器关闭 / 切换 Tab / 网络闪断
     → res.close 触发
     → waitForChange 收到 'closed'
     → 从 waiters 和 ipCounts 里清理

重连：客户端重新打开页面
     → 重新 join（用旧 token 可以按原身份回归）
     → token 丢了？那就是新成员，获得新 token
```

## 3. 在线状态检测

### 3.1 lastSeen + PRESENCE_MS

每个成员（红/黑方、观战者）的对象上都有 `lastSeen` 字段。每次：
- 调用 sync 时带上 token → `touch(room, viewer)` → 更新 lastSeen
- 调用 join / move / chat / resign / rematch → 也会 touch

`PRESENCE_MS = 25 秒`：`isOnline(member) = (Date.now() - member.lastSeen < 25000)`

### 3.2 定时维护

每秒执行一次的 maintenance 定时器做三件事：

**① 超时判负**
```
room.status === 'playing'
  && Date.now() - room.turnStartedAt > MOVE_LIMIT_MS
  → turn 方判负，对手胜，endReason = 'timeout'
```
象棋 90 秒，五子棋 60 秒。

**② 房间回收**
```
Date.now() - room.lastActive > ROOM_TTL_MS (3 小时)
  → 从 rooms Map 删除
  → clearRoom() 唤醒所有挂起请求返回 'gone'
  → 释放所有昵称
```

**③ 离线观战者清理**
```
Date.now() - spectator.lastSeen > 10 分钟
  → 从 spectators Map 删除
```

### 3.3 席位被占的接管

加入棋室时，如果指定的 red/black 座位 **持有者离线超过 60 秒**，可以被新玩家接替（`seatFree` 判断）。系统会在聊天里发一条占位消息。

这解决了一个实际问题：玩家 A 打开页面坐红方，然后浏览器崩了；30 秒后玩家 B 来，希望下棋。60 秒的阈值足够区分"只是卡了一下"和"真的走了"。

## 4. 昵称管理

### 4.1 全局唯一 + 引用计数

```js
activeNames = Map<name, count>
```

- 创建棋室、加入棋室、升级席位 → `uniqueName(name)` 加进 activeNames
- 离开棋室、被顶替、房间删除 → `releaseName(name)` 从 activeNames 里减

### 4.2 重名处理

```
"张三" 没人用 → "张三"
"张三" 已被用 → "张三(2)"
"张三(2)" 也被用 → "张三(3)"
连续 99 个还不出来？→ "张三" + 时间戳后 4 位
```

### 4.3 为什么是全局

因为玩家可能同时开两个浏览器标签页，加入两个不同的棋室。昵称要在所有房间之间唯一，而不是每个房间内唯一。

## 5. 限流策略

### 5.1 实现：滑窗桶

`createRateLimiter({ limit, windowMs })` 返回：

```js
consume(key) → true/false   // 调用一次，超限返回 false
sweep(now)                  // 清理过期桶
size                        // 当前桶数量
```

桶的生命周期：
- 新 key → `{ startedAt: now, count: 1 }`
- 同 key 且未过期 → `count += 1`
- 同 key 但已过期 → 创建新桶
- 清理：每 100 次 consume 或桶数超 maxKeys 时 sweep

### 5.2 各限流点

| 限流对象 | Key | limit | windowMs | 位置 |
|---|---|---|---|---|
| 创建棋室 | clientIp | 20 | 10 分钟 | POST /api/rooms |
| 加入棋室 | clientIp | 120 | 10 分钟 | POST /api/rooms/:id/join |
| 聊天（全局） | clientIp | 30 | 10 秒 | POST /api/rooms/:id/chat |
| 聊天（成员级） | viewerToken | 1 条/700ms | - | 同上，room.chatRate |
| 长轮询（全局） | - | 2000 个挂起 | - | waitForChange |
| 长轮询（单房间） | - | 100 个挂起 | - | waitForChange |
| 长轮询（单 IP） | clientIp | 25 个挂起 | - | waitForChange |
| 全局棋室数 | - | 300 | - | 创建时检查 |
| 观战人数 | - | 50 | - | 加入观战位时检查 |

### 5.3 为什么分两层

聊天有两层限流：
- IP 级：防一个 IP 发垃圾
- 成员级 700ms 冷却：防正常用户手滑连点

创建/加入只有 IP 级，因为每个 token 都有唯一身份，且创建后自己就是红方，攻击面有限。

## 6. 清理与重置的边界

维护定时器每秒跑一次，处理两个 Map（rooms 和 spectators）。需要特别注意顺序：

```js
// 正确：先标记超时，再删除房间
for (room of rooms.values()) {
  timeoutCheck(room)
  if (expired) delete room   // 删前先 bump，唤醒 waiter
}

// 错误：先迭代清理，再处理 → 会漏掉"刚被超时判负的房间"
```

`clearRoom()` 会先 `notify(roomId, 'gone')` 让所有挂起请求返回 404，再从 waiters Map 删除。这样客户端不会一直挂着僵尸连接。

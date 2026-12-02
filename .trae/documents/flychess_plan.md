# 飞行棋实现方案

## 一、需求概述

- **游戏类型**：飞行棋（Ludo/Aeroplane Chess）
- **玩家人数**：2-4 人（1 人不能玩）
- **核心机制**：骰子驱动 + 特殊格子效果 + 多人轮流
- **技术风格**：复用现有项目的"零依赖 Node.js + 原生 HTML/JS + 长轮询同步"架构

## 二、为什么做成独立模块

参照五子棋（`gomoku.js`）的做法，飞行棋做成独立模块 `flychess.js`：
- 自己维护 `rooms` Map、长轮询管理器、限流器
- 只共享 `room-common.js` 的工具函数（rid / token / json / readBody / clientIp / createRateLimiter / createLongPollManager）
- 在 `server.js` 中加一行 `handleFlyChessApi` 的路由分发
- 好处：飞行棋的多人逻辑和象棋/五子棋的双人逻辑差异大，隔离后互不影响

## 三、飞行棋规则定义（服务端权威校验）

### 3.1 棋盘布局
标准飞行棋棋盘，每色有 4 架飞机：

```
4 个玩家座位：红(r)、蓝(b)、绿(g)、黄(y)
4 架飞机 / 玩家，共 16 架飞机
棋盘轨道：52 格环形主轨道 + 每色 6 格专属终点跑道
```

**坐标系统**：用线性位置 `0-51` 表示主轨道格子，`-1` 表示"在基地"，`>=52` 表示已到达终点。

### 3.2 回合流程

1. **轮到玩家** → 前端显示"投骰子"按钮
2. **投骰子** → 生成 1-6 的随机数（在服务端生成，防作弊）
3. **移动飞机** → 玩家选择一架飞机移动（只有合法的飞机才能被选中）
4. **检查特殊格子效果**
5. **轮到下一位**（投出 6 可以再投一次；起飞必须投 6）

### 3.3 合法移动判定

- **起飞**：骰子为 6 且该玩家有飞机在基地 → 可以起飞一架到起点
- **普通移动**：骰子数 n → 位置 + n（不超过终点）
- **被吃回基地**：移动后落点已有敌方飞机 → 敌方飞机回基地
- **叠子**：同色多架飞机可停在同一格
- **不可越过终点**：超出则不能移动

### 3.4 特殊效果（简化版，保留核心乐趣）

| 格子类型 | 效果 |
|----------|------|
| 起飞点（每色专属） | 安全格，同色多架可叠 |
| 跳跃格（棋盘上标记） | 走到此格可额外向前跳若干格 |
| 连走格 | 走到此格可再投一次骰子 |

### 3.5 胜利条件

任一玩家的 4 架飞机全部到达终点（位置 >= 52）→ 该玩家获胜，对局结束。

### 3.6 参与人数校验

- 创建房间后，玩家数 < 2 时 status = 'waiting'
- 玩家数 >= 2 且 host 点击"开始游戏"后 → status = 'playing'
- 最多 4 人入座，第 5 个加入成为观战者

## 四、数据结构设计

### 4.1 Player 座位

飞行棋有 4 个座位：`r`（红）、`b`（蓝）、`g`（绿）、`y`（黄）

```js
players: {
  r: { token, name, lastSeen, isAI: false },
  b: null,
  g: null,
  y: null,
}
```

### 4.2 房间状态

```js
room = {
  id, name, createdAt, lastActive,
  status: 'waiting' | 'playing' | 'over',
  numPlayers: 0,           // 当前入座玩家数
  winner: null,            // 获胜者颜色
  endReason: '',
  
  turn: 'r',               // 当前轮到谁（从入座顺序确定）
  diceValue: null,         // 最近一次骰子值
  diceRolled: false,       // 当前回合是否已投骰子
  consecutiveSixes: 0,     // 连续投出 6 的次数（用于"666回基地"惩罚）
  
  planes: {                // 4 架飞机 x 4 玩家
    r: [0, 1, 2, 3],      // 每架飞机的位置，-1=基地，0-51=主轨道，52=终点
    b: [...],
    g: [...],
    y: [...],
  },
  
  // 复用现有字段
  players: { r, b, g, y },   // 玩家信息
  spectators: new Map(),
  chat: [],
  chatRate: new Map(),
  seq: 1,
  hostToken: ...,
  turnStartedAt: Date.now(),
}
```

### 4.3 座位选择

- **入座顺序**：红(r) 是创建者 → 蓝(b) → 绿(g) → 黄(y)
- **加入时自动分配空座**，也可以手动选座
- 如果不指定 seat，自动分配第一个空座

### 4.4 回合轮转

- 按照入座顺序轮流：r → b → g → y → r ...（跳过空位）
- 投出 6 → 可以再投一次
- 连续 3 次 6 → 所有己方飞机回基地（惩罚）

## 五、API 设计

遵循现有模式，前缀用 `/api/flychess/`：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/flychess/rooms` | 大厅房间列表 |
| POST | `/api/flychess/rooms` | 创建房间 |
| GET | `/api/flychess/rooms/:id/sync?token=&since=` | 长轮询同步 |
| POST | `/api/flychess/rooms/:id/join` | 加入房间 |
| POST | `/api/flychess/rooms/:id/start` | 开始游戏（host 操作，人数>=2） |
| POST | `/api/flychess/rooms/:id/roll` | 投骰子（仅当前回合玩家） |
| POST | `/api/flychess/rooms/:id/move` | 选择飞机移动（投骰子后） |
| POST | `/api/flychess/rooms/:id/chat` | 聊天 |
| POST | `/api/flychess/rooms/:id/resign` | 退出（多人：退出后该座位视为AI占位或保留飞机原地） |
| POST | `/api/flychess/rooms/:id/rematch` | 再来一局 |
| POST | `/api/flychess/rooms/:id/delete` | 删除房间（host） |

### 关键接口细节

**POST `/roll`** - 投骰子
```js
// body: { token }
// 服务端生成 1-6，设置 diceValue 和 diceRolled=true
// 如果是 6，consecutiveSixes++，否则 reset
// 连续 3 次 6 → 己方全部飞机回基地，跳过本轮
// 如果无人能移动该骰子值的飞机（如投6但无飞机在基地且无飞机可走）→ 自动跳过
```

**POST `/move`** - 移动飞机
```js
// body: { token, planeIndex }   // planeIndex 0-3
// 校验：diceRolled=true，planeIndex 对应飞机的移动距离合法
// 执行移动 → 吃子 → 检查胜利 → 轮到下一位或继续投骰子
```

**POST `/start`** - 开始游戏
```js
// 仅 host 可操作
// 至少 2 人入座
// 重置 planes 到全 -1（基地）
// turn 设为第一个入座者（r）
// status → 'playing'
```

## 六、snapshot 结构（返回给前端的完整状态）

```js
{
  seq, id, name, status,
  numPlayers: 3,
  turn: 'b',
  diceValue: 6,           // 上一次骰子值（当前回合）
  diceRolled: true,       // 当前回合是否已投骰子
  canRoll: false,         // 当前玩家是否可以投骰子
  canMove: true,          // 当前玩家是否可以选飞机移动
  movablePlanes: [0, 2],  // 合法可移动的飞机索引（仅对当前玩家返回）
  winner: null,
  endReason: '',
  
  planes: {
    r: [-1, -1, 23, -1],
    b: [-1, 5, -1, -1],
    g: [52, 52, 52, 52],  // 全部到终点
    y: null,               // 未入座
  },
  
  players: {
    r: { name, online, isAI },
    b: { name, online, isAI },
    g: { name, online, isAI },
    y: null,
  },
  
  // 复用字段
  spectatorsCount, spectators, chat, myColor, canDelete, timeLeft, limit, serverNow, ...
}
```

## 七、前端设计

### 7.1 新增文件

```
public/flychess.html    飞行棋大厅 + 棋室（含 Canvas 棋盘）
public/flychess.js      前端逻辑（Canvas 绘制 + 轮询同步 + 骰子动画 + 移动交互）
public/flychess.css     飞行棋专属样式
```

### 7.2 首页改动

修改 `public/index.html`，在现有象棋/五子棋卡片下方增加飞行棋卡片：
- 数据请求 `/api/flychess/rooms`
- 显示房间数和进行中局数

### 7.3 棋盘绘制

用 Canvas 2D 绘制：
- **棋盘背景**：中心辐射式四色布局（红、蓝、绿、黄分区）
- **主轨道**：52 个格子的环形，标记跳跃格、连走格
- **终点跑道**：每色专属的 6 格直道
- **飞机**：用三角形或飞机图标表示，按玩家颜色填充
- **基地**：中心的圆形区域，显示尚未起飞的飞机

### 7.4 交互流程

```
等待中 → 投骰子按钮 → 骰子动画（服务端已生成结果，前端只做动画）→ 
显示可移动的飞机（高亮）→ 玩家点击某架飞机 → 飞机沿轨道移动动画 → 
检查吃子/跳跃效果 → 轮到下一位
```

### 7.5 座位显示

棋室顶部显示 4 个玩家槽位，当前回合的玩家高亮：
- 红方：左上
- 蓝方：右上
- 绿方：右下
- 黄方：左下

## 八、后端文件改动清单

| 文件 | 改动 |
|------|------|
| **新建 `flychess.js`** | 完整的飞行棋模块：房间管理、骰子逻辑、移动校验、特殊效果、API Handler、定时维护 |
| **修改 `server.js`** | ① `require('./flychess')` ② 路由分发加 `pathname.startsWith('/api/flychess/')` ③ `startServer` 加 `startFlyChessMaintenance()` ④ 导出 `handleFlyChessApi` 等 |
| **修改 `public/index.html`** | 增加飞行棋游戏卡片 + 大厅统计数据加载 |
| **新建 `public/flychess.html`** | 飞行棋大厅 + 棋室页面 |
| **新建 `public/flychess.js`** | 前端 Canvas 绘制、API 交互、骰子/移动动画 |
| **新建 `public/flychess.css`** | 飞行棋样式（可复用 styles.css 的主题变量） |

## 九、骰子在服务端生成的原因

- 防止作弊：客户端无法篡改骰子结果
- 连续投 6 的惩罚逻辑（3 次 6 回基地）必须服务端计数
- 多客户端无法"协商"出一致的随机结果

## 十、测试

参照现有测试文件的模式：
- **新建 `test/flychess.test.js`**：覆盖棋规逻辑（起飞、移动、吃子、胜利判定、人数校验）、API 端点测试

## 十一、实现顺序

为了能最快跑通并可迭代：

1. **后端核心**：`flychess.js` — 房间 CRUD、4 人入座、骰子 + 移动、胜利判定、完整 API
2. **后端接入**：修改 `server.js` 接入路由和维护定时任务
3. **前端页面**：`flychess.html` + `flychess.css` — 大厅列表、创建/加入房间表单
4. **前端棋盘**：`flychess.js` — Canvas 棋盘绘制、交互、轮询同步
5. **首页集成**：修改 `index.html` 加飞行棋卡片
6. **测试**：`test/flychess.test.js`

## 十二、可选增强（V2，不在本次范围内）

- AI 玩家（可以让 1 人 + 3 AI 玩）
- 断线自动重连保留座位（目前已有 token 机制，基础可用）
- 更丰富的特殊格子（暂停一回合、翻倍骰子等）
- 游戏结束后保留排行榜

---

**总结**：本次实现完全遵循项目现有架构风格，新建一个独立模块 `flychess.js`，前端新建三个文件，改动 `server.js` 和首页。核心工作量在后端棋规引擎（多人回合 + 骰子 + 吃子）和前端 Canvas 棋盘绘制。
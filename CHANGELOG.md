## 0.0.6

### 发布前审查修复

- **`wx_recall_message` 一调用就崩**：工具调用的是不存在的 `runtime.recallMessage`（应为
  `runtime.recall(messageId, requestId, signal)`）。已按原 QQ 版语义补齐：先走 `access.target()`
  限定会话，只允许撤回本账号在该会话发出的、已归档的消息，并校验 120 秒撤回窗口。
- **主动预约的 ping 永远不被消费**：runtime 调用了不存在的 `proactiveScheduler.consumePing`
  （应为 `consume`），可选链把错误静默吞掉，到期的 `reminder` 可能反复触发。已修正两处。
- **发送成功后退避永不清零**：runtime 调用了不存在的 `clearBackoff`；已改为
  `await proactiveScheduler.recordSent(targetKey)`（它同时清 `skipCount` 与 `backoffUntil`）。
- **面板「未闭环话题」的「完结」按钮 500**：ui 路由调用了不存在的 `store.markDone`，
  已改为 `store.markStatus(id, 'resolved')`。
- **`stop()` 漏了三个新 store 的 flush**：补上 `recentState` / `followups` / `proactiveScheduler` 的 flush。
- **权限回归**：`wx_memory_status` / `wx_steam_status` 被放进 `SELF_SCOPED` 后，
  非管理员会话可通过 `peer_id` 查任意人的记忆 / Steam；`wx_read_history` / `wx_search_messages`
  也没有把 `peer_id` 锁在当前会话。现在四者都会经 `access.target()`（或等价校验）限制非管理员只能访问当前会话。
- 提示词里提到的 `your_recent_state` 字段名与微信实际注入的「近期小状态」段落不一致，已统一措辞。
- README 工具数由 28 更新为 29（新增 `wx_schedule_proactive`）。

### 修复（全面审查）

- **P0 `AccessControl` 接口补全**：补上 `bind(agent, info)`（`WeakMap` + 安全写回 `agent.origin`）、实例方法 `originOf(agent)` 和 `isOwner(origin)`，修复建会话（`recordFor`）、`status()`、`wx_emotion_status`、`wx_memory_status`、`wx_memory_save` 抛 `TypeError` 崩溃的问题。
- **P1 权限清单与工具注册 100% 对齐**：移除 `MANAGER_ONLY_TOOLS` 里 7 个已删的 QQ 残留工具，补齐 `wx_emotion_status`、`wx_life_status`、`wx_meme_collect`、`wx_meme_search`、`wx_meme_send`、`wx_memory_status`、`wx_steam_status`。
- **P1 工具发送路径记账**：`reply()` 在 `sentViaTools` 分支不再提前 `return`，改用 `sentTextFromEvents` 继续完成情感、记忆和动态提取记账（仍不重复发送正文）。
- **P1 场景旁白过滤补齐最后两个漏口**：`#retryOnRepeat` 返回值与 `send()` 入口均补上 `stripModelBoilerplate` 兜底，剥空后跳过发送。
- **P1 主动消息上下文优化**：`#tickProactiveInner` 注入 `your_recent_state` 近期小状态，并在 `sharedAgent` 模式下跳过重复的最近聊天摘要。
- **P1 面板活人感列表**：`lib/client.js` 新增「近期小状态」与「未闭环话题」实时列表，支持「完结」与「删除」按钮直连 `/recent-state`、`/followups`。
- **P2 清理与健壮性**：清理 `lib/startup.mjs` 中 NapCat/QQ 残留命名与 `this.qzoneProactive = null`；`lib/wechat-events.mjs` 游标写入增加 Windows `EPERM`/`EBUSY` 退避重试。
- **回归测试**：新增 `tests/audit.test.mjs`，覆盖全部 P0/P1/P2 修复与工具注册一致性校验。

## 0.0.5

### 新增（同步自 dsh-qq-access 1.7.0）

- **活人感三件套**：引入 `lib/recent-state.mjs`（近期小状态）、`lib/followups.mjs`（未闭环话题，含 `detail` 落盘与注入）、`lib/proactive-scheduler.mjs`（主动消息调度、跳过退避、`PROACTIVE_DENSITY_PRESETS` 与 `parseScheduleTime`）。
- **智能主动消息与预约工具**：新增 `wx_schedule_proactive` 工具（`plan` / `reminder` / `await_reply`）；支持「随机窗口 / 模型自主决定」双开关、主动密度预设（克制/适中/积极/自定义）、静默保底唤醒（避开 `00:00–07:30` 与睡觉时段）以及 `[SKIP:原因]` 指数退避；`reminder` 绕过最小间隔，真实入站消息仅取消 `await_reply`。
- **模型自主不回复**：新增 `parseNoReply`，普通回复输出 `[NO_REPLY]` / `[NO_REPLY:原因]` 时安静收尾并写入 `replySettled`（`no-reply`）。
- **后台动态提取**：新增 `recordTurnDynamics()`，每轮回复后自动提取 `recentUpdates`、`followups`（群聊按群号归属）和 `nextPing`。
- **控制面板与接口**：`ui.mjs` 与 `client.js` 新增上述开关、预设、静默保底输入框，以及 `/recent-state`、`/followups` 接口。
- **周更联动**：`virtual-life-generate.mjs` 支持周计划生成时读写 `recentUpdates`。

### 修复

- **场景旁白过滤**（同步自 `dsh-qq-access` 1.6.8）：`lib/util.mjs` 补齐 `stripSceneAsides()`，防止整行括号旁白漏发。
- **归档/拦截会话失联**（同步自 `dsh-qq-access` Issue #5 修复）：`turn/end` 为 `blocked` 时记录警告日志、移除旧句柄，下次自动新建临时会话以免永久失联。

### 未同步项（QQ 专属）

- OneBot 11 拍一拍 `normalizePoke`、群聊 `@` 段空格、NapCat / QQ 空间相关改动。
- 安全默认值不变：`access.privateMode` 与 `access.groupMode` 仍默认为 `allowlist` 且白名单为空。

## 0.0.4

### 修复（同步自 dsh-qq-access 1.6.1 ~ 1.6.4）

- **「还没连上微信」那一屏不会自己刷新**：用户在 agent-wechat 里扫码登录成功、
  或在面板里改好 token 之后，页面仍停在「还没连上」，只能手动重载插件 ——
  而那一刻插件其实已经连上了，只是这一屏没有重新拉状态。
  现在未连接期间每 3 秒自动轮询一次。轮询的依赖是布尔值而不是整个 `state`
  对象，避免 `load()` 每次 setState 新对象把定时器清掉重建、永远等不到到点。

- **Windows 上保存设置偶发失败**：`rename` 会被杀毒 / 索引 / 另一个句柄瞬时占用，
  报 `EPERM` / `EBUSY`。以前一次失败就判定为「保存失败」，而文件可能已经写好了。
  现在退避重试 3 次（50 / 100 ms）。

### 已确认无需同步的项

对照 dsh-qq-access 1.6.1~1.6.4 逐条核查，以下修复在分叉时已包含或不适用：

- 情感分析 / 长期记忆的模型调用（`ctx.agents.create`）：已包含
- 工具发送后仍记录念头 / 情感 / 记忆：已包含（`sentTextFromEvents`）
- 同会话回复串行（`inflightReplies`）：已包含
- `publicState` 暴露 `groupGate` 统计：已包含
- `ownerHarnessTools` 热同步：已包含
- Steam 解绑按钮 `[object Object]`：已包含
- 私聊范围下拉框初始化：已包含
- `memes.autoSend` 面板开关 / 待审核缩略图：已包含
- 内容级去重与 caption 参与去重：已包含
- 脏标记在服务端确认后清、`memeFolder` 保留：已包含
- 事件端口回退、端口错误中文化、NapCat 扫码页 token：**不适用**（微信版没有本地上报端口，也没有 NapCat）

## 0.0.3

### 安全修复

- `access.privateMode` 与 `access.groupMode` 的默认值从 `all` 改为 `allowlist`，
  且白名单默认为空。装上插件后**没有任何人或群会触发回复**，
  必须显式把对方加进 `privateIds` / `groupIds` 才会启用。
- 新增两条单测锁定这个默认拒绝行为，防止回退。
- 示例配置同步改为默认拒绝。
- README 补充「访问控制」小节说明两道门的关系。

此改动来自插件市场 PR #20617 的审查意见。

## 0.0.2

### 改进

- 首次配置屏新增「还没装 agent-wechat？先做这四步」引导卡，
  直接给出 [Releases 下载入口](https://github.com/thisnick/agent-wechat/releases)
  和 `wx tokens create` 完整命令。
- 未连接屏新增 agent-wechat 下载入口。
- README 补充桌面端 / 命令行两种安装方式。

原 QQ 版的「插件自动下载 NapCat（约 118 MB）」逻辑已彻底移除：
这个插件不会下载或启动任何客户端，需要用户自己先把 agent-wechat 跑起来。

# 更新日志

## 0.0.1

首个版本。从 dsh-qq-access 分叉，接入方式从 NapCat 换成
[agent-wechat](https://github.com/thisnick/agent-wechat)。

### 新增

- `lib/wechat-client.mjs`：agent-wechat `/v1` HTTP 客户端，覆盖身份、会话、
  消息、联系人、群、媒体、发送和撤回。
- `lib/wechat-events.mjs`：SSE 事件流消费，带游标持久化和断线重连。
- `lib/normalize.mjs`：微信消息 → 内部统一结构，含引用、@、图片和卡片。
- 28 个 `wx_*` 工具。
- 面板与教程改写为微信口径。

### 保留自 dsh-qq-access

人格、长期记忆、情感关系、内分泌、虚拟人生、群聊回复闸门、表情包、
Steam 绑定、天气、联网搜索、生图。

### 移除

QQ 空间（6 个工具及其 1000 余行实现）、戳一戳、名片点赞、群精华、
禁言成员、QQ 系统表情、复读消息、改他人群昵称，
以及 NapCat 托管与安装逻辑、本地上报事件服务器。

### 修复

- 发送轮询里 `setTimeout(...).unref()` 导致 `await` 永久挂起：
  `unref` 的句柄不会把事件循环从等待中唤醒，在没有其它活跃句柄时
  表现为「发送卡死、不报错」。
- 事件流首次连接不带游标会从第 1 号事件开始回放几千条历史：
  改为先取 `?newest=true&limit=1` 定位当前位置。
- token 校验先 `trim()` 再查换行，等于永远查不到：改为先验原文。
- 微信身份 ID 不再沿用「5–12 位纯数字」，改为 `wxid_xxx` / 微信号 /
  `xxx@chatroom` / `filehelper`。
- 面板 id 与 QQ 版冲突（都用 `qq-access`），导致后加载的覆盖前一个、
  面板不显示：已改为 `wechat-access`。
- `client.js` 里 `useEffect` 依赖数组残留已删除的 `loadQzone`，
  渲染时抛 `ReferenceError` 导致面板空白。
- Steam 绑定表用 `^\d{5,12}$` 校验 QQ 号，微信 ID 无法通过：
  改为微信号格式。

## 0.0.6

同步 dsh-qq-access 1.7.0 的「活人感」能力，并在发布前做了一轮审查修复。

## 新增（同步自 dsh-qq-access 1.7.0）

- **近期小状态**（`lib/recent-state.mjs`）：跨天追踪「在推的游戏 / 番」「最近烦的事」「迷上的东西」，聊天时自然带到，不必每句都念。
- **未闭环话题**（`lib/followups.mjs`）：记住对方提到的「明天面试」「晚点修 bug」等事，到点由主动消息自然追问。
- **主动调度器**（`lib/proactive-scheduler.mjs`）：预约主动消息、`[SKIP:原因]` 指数退避、静默保底唤醒、密度预设（克制 / 均衡 / 热情）。
- **`wx_schedule_proactive` 工具**：支持 `plan` / `reminder` / `await_reply`，可按 `at` 或 `after_minutes` 预约或取消。
- **`[NO_REPLY]`**：普通回复可输出 `[NO_REPLY]` / `[NO_REPLY:原因]`，安静收尾不发送。
- 后台动态提取 `recordTurnDynamics()`：每轮回复后提取近期状态 / 未闭环话题 / 下次预约。
- 控制面板新增上述开关、预设、静默保底时长，以及「近期小状态」「未闭环话题」列表（可完结 / 删除）。
- 周更联动：虚拟人生生成时可读写 `recentUpdates`。
- 场景旁白过滤补齐：`stripSceneAsides()` 防整行括号旁白漏发；`send()` 入口兜底。

## 修复（发布前审查）

- **`AccessControl` 接口补全**：补上 `bind` / 实例 `originOf` / `isOwner` 等，修复 0.0.4 里建会话、`wx_status`、`wx_emotion_status`、`wx_memory_*` 抛 `TypeError` 崩溃的问题。
- **`wx_recall_message` 一调用就崩**：原实现调用不存在的 `runtime.recallMessage`。现改为先走 `access.target()` 限定会话，只允许撤回本账号在该会话发出且已归档的消息，并校验 120 秒窗口。
- **主动预约的 ping 永远不被消费**：修正 `consumePing` → `consume`，避免到期的 `reminder` 反复触发。
- **发送成功后退避永不清零**：修正 `clearBackoff` → `await recordSent(targetKey)`。
- **面板「未闭环话题 · 完结」按钮报 500**：`store.markDone` → `store.markStatus(id, 'resolved')`。
- **`stop()` 漏 flush 三个新 store**：补上 `recentState` / `followups` / `proactiveScheduler` 的 flush。
- **权限收紧**：`wx_memory_status` / `wx_steam_status` / `wx_read_history` / `wx_search_messages` 现在都会把非管理员限制在当前会话，不能再传 `peer_id` 去读别人的记忆、Steam 或历史。
- 提示词 `your_recent_state` 措辞与微信实际注入的「近期小状态」段对齐。
- README 工具数 28 → 29（新增 `wx_schedule_proactive`）。

## 安全默认值不变

`access.privateMode` 与 `access.groupMode` 仍默认为 `allowlist` 且白名单为空：装上后默认不会回应任何私聊或群聊，需要手动把会话加进白名单。

## 已知限制

- 语音、视频只存占位符，不转写、不下载。
- 群昵称读不到（微信没有对应接口暴露）。
- `@全体成员` 只有群主/管理员能用。
- 只能读 agent-wechat 本地 profile 里已有的历史。

## 后续更新方向可能如下：

- 语音消息转写
- 支持 WhatsApp、Bilibili 等更多平台
- 语音 / 视频通话
- 更完善的贴纸发送支持
- 面板支持多账号切换

## 许可

GPL-3.0-or-later。

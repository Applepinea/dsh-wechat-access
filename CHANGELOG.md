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

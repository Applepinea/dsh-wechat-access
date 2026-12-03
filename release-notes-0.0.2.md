## 这是预览版本

功能可用，但还没经过长期使用验证。

## 本次更新（0.0.2）

针对首次配置做了一处重要补强：

**之前**：面板只说「先把 agent-wechat 跑起来」，但没告诉用户去哪下载。
QQ 版那套「插件自动下载 NapCat（约 118 MB）」删掉之后，新手会在配置页卡住。

**现在**：

1. 首次配置屏新增「还没装 agent-wechat？先做这四步」引导卡，直接给出：
   - [Releases 下载入口](https://github.com/thisnick/agent-wechat/releases)
   - 桌面端 / npm 两种安装方式
   - `wx tokens create` 的完整命令
2. 未连接屏也加了下载入口，随时能点开。
3. README 补了桌面端和命令行两套安装步骤。

## 0.0.1 已有内容

### 更新内容：

1. 接入 agent-wechat `/v1` HTTP API，替换掉 QQ 版的 NapCat 方案。
2. 用 SSE 事件流收消息，带游标持久化和断线重连，不再需要本地 HTTP 上报端口。
3. 发送走异步 job + `Idempotency-Key`，网络重试不会重复发消息。
4. 新增 28 个 `wx_*` 工具。
5. 保留人格、长期记忆、情感关系、内分泌、虚拟人生、群聊回复闸门、表情包、Steam、天气、联网搜索、生图。
6. 移除 QQ 空间、戳一戳、名片点赞、群精华、禁言成员、QQ 系统表情——微信没有这些能力。
7. 面板与使用教程全部改写为微信口径。

## 安装

```bash
# 1. 下载并安装 agent-wechat（桌面端，或 npm i -g @agent-wechat/cli）
#    下载地址：https://github.com/thisnick/agent-wechat/releases

# 2. 启动并扫码登录
wx serve
wx auth login

# 3. 建一个插件专用 token（不需要 admin）
wx tokens create dsh-wechat-access \
  --accounts '*' \
  --scopes read --scopes send --scopes media --scopes read-state

# 4. 装插件
dsh plugin add dsh-wechat-access
```

然后在面板里填服务地址和 token，重载插件。

详细步骤见 [README](https://github.com/Applepinea/dsh-wechat-access#readme)。

## 已知限制

- 语音、视频只存占位符，不转写、不下载。
- 群昵称读不到（微信没有对应接口暴露）。
- `@全体成员` 只有群主/管理员能用。
- 只能读 agent-wechat 本地 profile 里已有的历史。
- 贴纸发送能力待实测确认。

## 后续更新方向可能如下：

- 语音消息转写
- 支持 WhatsApp、Bilibili 等更多平台
- 语音 / 视频通话
- 「正在思考」的输入状态提示
- 更完善的贴纸发送支持
- 面板支持多账号切换

## 许可

GPL-3.0-or-later。

内分泌模块移植自 [dsh-fatfish-endocrine](https://github.com/shiliman/dsh-fatfish-endocrine)（MIT，与 GPL-3.0 兼容）。

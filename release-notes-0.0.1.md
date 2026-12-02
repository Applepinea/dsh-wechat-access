## 这是首个预览版本

功能可用，但还没有经过长期使用验证。接口、配置项、工具名都可能在后续版本里调整。

## 这个插件是什么

把 DeepSeek Harness 接到微信。

它不自己实现微信协议，而是连本机运行的 [agent-wechat](https://github.com/thisnick/agent-wechat) 守护进程：
对方负责登录、收发和媒体传输，这个插件负责人格、记忆、情绪、内分泌、虚拟生活和群聊判断。

## 更新内容：

1. 接入 agent-wechat `/v1` HTTP API，替换掉 QQ 版的 NapCat 方案。
2. 用 SSE 事件流收消息，带游标持久化和断线重连，不再需要本地 HTTP 上报端口。
3. 发送走异步 job + `Idempotency-Key`，网络重试不会重复发消息。
4. 新增 28 个 `wx_*` 工具。
5. 保留人格、长期记忆、情感关系、内分泌、虚拟人生、群聊回复闸门、表情包、Steam、天气、联网搜索、生图。
6. 移除 QQ 空间、戳一戳、名片点赞、群精华、禁言成员、QQ 系统表情——微信没有这些能力。
7. 面板与使用教程全部改写为微信口径。

## 修掉的坑：

1. `setTimeout(...).unref()` 让 `await` 永久挂起，表现为「发送卡死但不报错」。
2. 事件流首次连接不带游标会从第 1 号事件开始回放几千条历史，把插件淹没。
3. token 校验先 `trim()` 再查换行，等于永远查不到。
4. 微信身份 ID 沿用了 QQ 的「5–12 位纯数字」规则，合法的 `wxid_xxx` 全被拒。
5. 面板 id 与 QQ 版冲突（都用 `qq-access`），后加载的覆盖前一个，面板不显示。
6. `useEffect` 依赖数组残留已删除的 `loadQzone`，渲染时抛 `ReferenceError` 导致面板空白。
7. Steam 绑定表用 QQ 号规则校验微信 ID，绑定必失败。

## 安装

```bash
# 1. 先把 agent-wechat 跑起来并扫码登录
wx serve
wx auth login

# 2. 建一个插件专用 token（不需要 admin）
wx tokens create dsh-wechat-access \
  --accounts '*' \
  --scopes read --scopes send --scopes media --scopes read-state

# 3. 装插件
dsh plugin add dsh-wechat-access
```

然后在面板里填服务地址和 token，重载插件。

详细步骤、排错表、配置说明见 [README](https://github.com/Applepinea/dsh-wechat-access#readme)。

## 已知限制

- 语音、视频只存占位符，不转写、不下载。
- 群昵称读不到（微信没有对应接口暴露）。
- `@全体成员` 只有群主/管理员能用。
- 只能读 agent-wechat 本地 profile 里已有的历史，拉不到服务端更早的记录。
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

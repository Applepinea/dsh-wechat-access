## 安全修复版本

插件市场 PR #20617 的审查发现：access.privateMode 与 access.groupMode 默认都是 all，
意味着装上插件后任何人的私聊、任何群的消息都可能触发回复，但条目描述没有披露。

按审查意见采用路径 A：开箱默认拒绝。

## 改了什么

- access.privateMode / access.groupMode 默认值从 all 改为 allowlist，且白名单默认为空。
- 装上后没有任何人或群会触发回复，必须在面板里把具体的人或群加进白名单。
- 新增两条单测锁定默认拒绝行为。
- 示例配置与 README 同步更新，补充「访问控制」小节。

### 升级后需要注意

如果你之前已经在使用 0.0.1 / 0.0.2，且 config.json 里没有显式写
access.privateMode / groupMode，升级后会变成默认拒绝，需要手动把会话加进白名单才会继续回复。
这是安全修复的预期行为。

如果确实想恢复原来的全开放行为，把配置改成：

```json
{
  "access": { "privateMode": "all", "groupMode": "all" }
}
```

## 本版本仍然包含 0.0.2 的内容

- 首次配置屏的 agent-wechat 下载引导卡（Releases 链接 + wx tokens create 命令）
- 未连接屏下载入口
- 桌面端 / 命令行两种安装说明

## 已知限制

- 语音、视频只存占位符，不转写、不下载。
- 群昵称读不到（微信没有对应接口暴露）。
- @全体成员 只有群主/管理员能用。
- 只能读 agent-wechat 本地 profile 里已有的历史。

## 后续更新方向可能如下：

- 语音消息转写
- 支持 WhatsApp、Bilibili 等更多平台
- 语音 / 视频通话
- 「正在思考」的输入状态提示
- 更完善的贴纸发送支持
- 面板支持多账号切换

## 许可

GPL-3.0-or-later。

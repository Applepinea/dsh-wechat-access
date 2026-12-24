/**
 * 适配层单测：不碰网络，只验证「真实接口形状 → 内部结构」的转换。
 *
 * 这些用例的样本都是从本机 agent-wechat v3.7.0 的真实响应里抄下来的，
 * 不是照文档编的——文档和实测有出入（事件参数 cursor→after、
 * 事件名 message.received→message.committed），照文档写会全部测绿但线上全挂。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWechatMessage, outboundRecord, parseRichText, conversationKey } from '../lib/normalize.mjs';
import { peerId, isGroupId } from '../lib/util.mjs';
import { parseSseChunk } from '../lib/wechat-events.mjs';

const SELF = 'wxid_testsender0000001';
const GROUP = '12345678@chatroom';

/** 真实文本消息的形状。 */
const textMsg = {
  accountId: 'account-11111111111111111111',
  appMessageType: null,
  body: 'a3',
  createdAt: '2026-12-01T12:27:58+00:00',
  direction: 'incoming',
  id: 'msg_abc',
  link: null,
  media: [],
  mentions: { all: false, self: false, source: 'msgsource.atuserlist', state: 'known', userIds: [] },
  peerId: GROUP,
  quote: null,
  senderId: 'wxid_testmember000001',
  serverId: '8324081876991026000',
  threadId: GROUP,
  type: 1,
};

test('群文本消息 → 内部结构', () => {
  const m = normalizeWechatMessage(textMsg, SELF);
  assert.ok(m);
  assert.equal(m.kind, 'group');
  assert.equal(m.peerId, GROUP);
  assert.equal(m.senderId, 'wxid_testmember000001');
  assert.equal(m.text, 'a3');
  assert.equal(m.serverId, '8324081876991026000');
  assert.equal(m.mentioned, false);
  assert.equal(m.images.length, 0);
});

test('单聊 peerId 取 senderId，不是 threadId', () => {
  const m = normalizeWechatMessage({ ...textMsg, threadId: 'wxid_alice', peerId: 'wxid_alice', senderId: 'wxid_alice' }, SELF);
  assert.ok(m);
  assert.equal(m.kind, 'private');
  assert.equal(m.peerId, 'wxid_alice');
});

test('图片消息：body 为 null，但给出可下载坐标', () => {
  const m = normalizeWechatMessage({ ...textMsg, type: 3, body: null }, SELF);
  assert.ok(m);
  assert.equal(m.text, '[图片]');
  assert.equal(m.images.length, 1);
  assert.equal(m.images[0].messageId, 'msg_abc');
  assert.equal(m.images[0].threadId, GROUP);
});

test('系统消息 10000 被丢弃', () => {
  assert.equal(normalizeWechatMessage({ ...textMsg, type: 10000, body: '撤回了一条消息' }, SELF), null);
});

test('自己发的消息被丢弃（避免重复归档）', () => {
  assert.equal(normalizeWechatMessage({ ...textMsg, senderId: SELF }, SELF), null);
});

test('outgoing 方向被丢弃', () => {
  assert.equal(normalizeWechatMessage({ ...textMsg, direction: 'outgoing' }, SELF), null);
});

test('缺 threadId / senderId / id 时返回 null', () => {
  assert.equal(normalizeWechatMessage({ ...textMsg, threadId: '', peerId: '' }, SELF), null);
  assert.equal(normalizeWechatMessage({ ...textMsg, senderId: '' }, SELF), null);
  assert.equal(normalizeWechatMessage({ ...textMsg, id: '' }, SELF), null);
});

test('@我 与 @全体 都算被点名', () => {
  const self = normalizeWechatMessage({ ...textMsg, mentions: { self: true, all: false } }, SELF);
  assert.equal(self.mentioned, true);
  const all = normalizeWechatMessage({ ...textMsg, mentions: { self: false, all: true } }, SELF);
  assert.equal(all.mentioned, true);
});

test('引用回复带上 messageId 和 serverId 两个值', () => {
  const m = normalizeWechatMessage({
    ...textMsg,
    quote: { messageId: 'msg_q', serverId: '999' },
    body: '同意',
  }, SELF);
  assert.ok(m);
  assert.equal(m.replyId, 'msg_q');
  assert.equal(m.replyServerId, '999');
  assert.equal(m.text, '同意');
});

test('49 号卡片：有 link 时给出可读文本', () => {
  const m = normalizeWechatMessage({
    ...textMsg, type: 49, body: null,
    link: { title: '一篇文章', url: 'https://example.com/a' },
  }, SELF);
  assert.ok(m);
  assert.match(m.text, /一篇文章/);
});

test('语音/视频给占位符而不是空正文', () => {
  assert.equal(normalizeWechatMessage({ ...textMsg, type: 34, body: null }, SELF).text, '[语音]');
  assert.equal(normalizeWechatMessage({ ...textMsg, type: 43, body: null }, SELF).text, '[视频]');
});

test('出站归档记录保留 serverId', () => {
  const r = outboundRecord({ selfId: SELF, kind: 'private', peerId: 'filehelper', messageId: 'msg_x', serverId: '123', text: '你好' });
  assert.equal(r.direction, 'out');
  assert.equal(r.serverId, '123');
  assert.equal(r.messageId, 'msg_x');
});

test('conversationKey 与 QQ 版本保持同一格式', () => {
  assert.equal(conversationKey('group', GROUP), `group:${GROUP}`);
  assert.equal(conversationKey('private', 'wxid_a'), 'private:wxid_a');
});

test('parseRichText：纯文字不产生图片片段', () => {
  const parts = parseRichText('就在楼下，马上到');
  assert.equal(parts.length, 1);
  assert.equal(parts[0].type, 'text');
});

test('parseRichText：markdown 图片被拆出来', () => {
  const parts = parseRichText('看这个 ![x](https://e.com/a.png) 好看吗');
  assert.equal(parts.filter(p => p.type === 'image').length, 1);
  assert.equal(parts.filter(p => p.type === 'text').length, 2);
  assert.equal(parts[1].data.file, 'https://e.com/a.png');
});

test('parseRichText：裸图片 URL 与本地路径都识别', () => {
  assert.equal(parseRichText('https://e.com/b.jpg').filter(p => p.type === 'image').length, 1);
  assert.equal(parseRichText('C:\\pics\\c.png').filter(p => p.type === 'image').length, 1);
});

test('parseRichText：遗留 CQ 图片码仍能识别', () => {
  const parts = parseRichText('[CQ:image,file=abc.image]');
  assert.equal(parts.filter(p => p.type === 'image').length, 1);
});

test('parseRichText：顺序被保留', () => {
  const parts = parseRichText('前 ![a](https://e.com/1.png) 后');
  assert.deepEqual(parts.map(p => p.type), ['text', 'image', 'text']);
});

test('微信 ID 形状', () => {
  for (const ok of ['wxid_testsender0000001', 'gjchen7', GROUP, 'filehelper', 'gh_abc123']) {
    assert.doesNotThrow(() => peerId(ok), ok);
  }
  for (const bad of ['', 'a', '@chatroom', 'has space', 'wxid_', 'gh_']) {
    assert.throws(() => peerId(bad), bad);
  }
  assert.equal(isGroupId(GROUP), true);
  assert.equal(isGroupId('wxid_a'), false);
});

test('SSE 帧解析：注释行被忽略，data 被解析', () => {
  const frame = ': connected\nid: 42\ndata: {"cursor":"42","kind":"message.committed","data":{"threadId":"x"}}';
  const [ev] = parseSseChunk(frame);
  assert.equal(ev.id, '42');
  assert.equal(ev.event.kind, 'message.committed');
  assert.equal(ev.event.data.threadId, 'x');
});

test('SSE 帧解析：坏 JSON 被跳过而不是抛出', () => {
  assert.deepEqual(parseSseChunk('id: 1\ndata: {bad json'), []);
});

// ── 开箱默认拒绝 ──────────────────────────────────────────────────────────
// 市场 PR 的审查意见：默认 all/all 意味着装上就会回应所有私聊和群聊，
// 这必须在代码里被锁住，不能只靠面板文案。
test('默认配置拒绝所有会话，白名单为空', async () => {
  const { allowConversation, normalizeConfig, bootstrapConfig } = await import('../lib/config.mjs');
  const raw = bootstrapConfig({});
  raw.wechat.token = 'a'.repeat(64);
  const cfg = normalizeConfig(raw, 'C:\\t\\c.json');
  assert.equal(cfg.access.privateMode, 'allowlist');
  assert.equal(cfg.access.groupMode, 'allowlist');
  assert.deepEqual(cfg.access.privateIds, []);
  assert.deepEqual(cfg.access.groupIds, []);
  assert.equal(allowConversation(cfg, 'private', 'wxid_stranger', 'wxid_sender'), false);
  assert.equal(allowConversation(cfg, 'group', '12345@chatroom', 'wxid_sender'), false);
});

test('把会话加进白名单后才放行', async () => {
  const { allowConversation, normalizeConfig, bootstrapConfig } = await import('../lib/config.mjs');
  const raw = bootstrapConfig({});
  raw.wechat.token = 'a'.repeat(64);
  const cfg = normalizeConfig(raw, 'C:\\t\\c.json');
  cfg.access.privateIds = ['wxid_friend'];
  cfg.access.groupIds = ['99999@chatroom'];
  assert.equal(allowConversation(cfg, 'private', 'wxid_friend', 'wxid_sender'), true);
  assert.equal(allowConversation(cfg, 'group', '99999@chatroom', 'wxid_sender'), true);
});

// ── 轮询配置归一 ────────────────────────────────────────────────────────
test('配置 poll：缺省开启，默认 60 秒', async () => {
  const { normalizeConfig, bootstrapConfig } = await import('../lib/config.mjs');
  const raw = bootstrapConfig({});
  raw.wechat.token = 'a'.repeat(64);
  const cfg = normalizeConfig(raw, 'C:\\t\\c.json');
  assert.deepEqual(cfg.poll, { enabled: true, intervalMs: 60_000 });
});

test('配置 poll：显式值原样归一，未使用的 count 不进入结果', async () => {
  const { normalizeConfig, bootstrapConfig } = await import('../lib/config.mjs');
  const raw = bootstrapConfig({});
  raw.wechat.token = 'a'.repeat(64);
  raw.poll = { enabled: false, intervalMs: 15_000, count: 3 };
  const cfg = normalizeConfig(raw, 'C:\\t\\c.json');
  assert.deepEqual(cfg.poll, { enabled: false, intervalMs: 15_000 });
  raw.poll = { enabled: true, intervalMs: 3_600_000 };
  assert.deepEqual(normalizeConfig(raw, 'C:\\t\\c.json').poll, { enabled: true, intervalMs: 3_600_000 });
});

test('配置 poll：非法 enabled / intervalMs 被拒绝', async () => {
  const { normalizeConfig, bootstrapConfig } = await import('../lib/config.mjs');
  const raw = () => {
    const value = bootstrapConfig({});
    value.wechat.token = 'a'.repeat(64);
    return value;
  };
  for (const enabled of ['true', 1, {}, []]) {
    const config = raw();
    config.poll = { enabled };
    assert.throws(() => normalizeConfig(config, 'C:\\t\\c.json'), /poll\.enabled 必须为布尔值/);
  }
  for (const intervalMs of ['60000', 60_000.5, 14_999, 3_600_001, null]) {
    const config = raw();
    config.poll = { intervalMs };
    assert.throws(() => normalizeConfig(config, 'C:\\t\\c.json'), /轮询间隔必须是 15000–3600000 的整数/);
  }
});

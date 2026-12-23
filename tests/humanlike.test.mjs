import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RecentStateStore, renderRecentStateBlock } from '../lib/recent-state.mjs';
import { FollowupStore, renderFollowupHint } from '../lib/followups.mjs';
import { ProactiveScheduler, parseProactiveSkip, parseScheduleTime, PROACTIVE_DENSITY_PRESETS } from '../lib/proactive-scheduler.mjs';
import { parseNoReply, stripModelBoilerplate, stripSceneAsides } from '../lib/util.mjs';
import { normalizeConfig } from '../lib/config.mjs';
import { makeTools } from '../lib/tools.mjs';
import { AccessControl } from '../lib/access.mjs';

test('parseNoReply 识别 [NO_REPLY] / [NO_REPLY:原因] / [SKIP]', () => {
  assert.deepEqual(parseNoReply('[NO_REPLY]'), { skip: true, reason: '无需回复' });
  assert.deepEqual(parseNoReply('[NO_REPLY:双方已晚安]'), { skip: true, reason: '双方已晚安' });
  assert.deepEqual(parseNoReply('[SKIP:收尾]'), { skip: true, reason: '收尾' });
  assert.equal(parseNoReply('好呀，晚安'), null);
});

test('stripSceneAsides 过滤整段场景旁白，保留白名单动作词', () => {
  assert.equal(stripSceneAsides('（私聊）'), '');
  assert.equal(stripSceneAsides('（笑）'), '（笑）');
  assert.equal(stripModelBoilerplate('好的（这条是私聊）'), '好的');
});

test('RecentStateStore 新增、推进与渲染', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wx-rs-'));
  try {
    const store = new RecentStateStore({ dataDir: dir, maxPerKind: 2 });
    await store.init();
    const item = await store.add({ kind: 'media', title: '空洞骑士', progress: '打到泪水之城' });
    assert.ok(item?.id);
    const block = renderRecentStateBlock({ items: store.listActive() });
    assert.match(block, /空洞骑士/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('FollowupStore 保留 detail 并渲染背景', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wx-fu-'));
  try {
    const store = new FollowupStore({ dataDir: dir });
    await store.init();
    const item = await store.add({
      kind: 'group',
      peerId: '123456@chatroom',
      personId: '123456@chatroom',
      topic: '周五演示',
      detail: '紧张准备 PPT',
      dueAt: Date.now() - 1000,
    });
    assert.equal(item.detail, '紧张准备 PPT');
    const dues = store.listDue({ kind: 'group', peerId: '123456@chatroom' });
    assert.equal(dues.length, 1);
    assert.match(renderFollowupHint(dues[0]), /背景：紧张准备 PPT/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ProactiveScheduler 预设、时间解析、退避与按源取消', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wx-ps-'));
  try {
    assert.ok(PROACTIVE_DENSITY_PRESETS.restrained && PROACTIVE_DENSITY_PRESETS.balanced && PROACTIVE_DENSITY_PRESETS.active);
    const base = new Date(2026, 11, 22, 10, 0, 0).getTime();
    assert.ok(parseScheduleTime('22:30', base) > base);
    assert.ok(parseScheduleTime('08:00', base) > base + 12 * 3600_000);
    assert.equal(parseProactiveSkip('[SKIP:他在忙]').reason, '他在忙');

    const sched = new ProactiveScheduler({ dataDir: dir });
    await sched.init();
    await sched.schedule({ targetKey: 'private:wxid_test1', afterMinutes: 30, reason: '等回复', source: 'await_reply' });
    await sched.schedule({ targetKey: 'private:wxid_test1', afterMinutes: 60, reason: '叫我', source: 'reminder', explicit: true });
    assert.equal(sched.hasPending('private:wxid_test1'), true);
    const removed = await sched.cancelBySource('private:wxid_test1', ['await_reply']);
    assert.equal(removed, 1);
    assert.equal(sched.hasPending('private:wxid_test1'), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('wx_schedule_proactive 工具已注册且尊重权限/开关', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wx-tool-'));
  try {
    const cfg = normalizeConfig({
      wechat: { token: '1234567890abcdef1234' },
      dataDir: dir,
      life: { proactive: true, proactivePrivate: true, proactiveGroup: false },
    }, join(dir, 'config.json'));
    const sched = new ProactiveScheduler({ dataDir: dir });
    await sched.init();
    const rt = {
      config: cfg,
      access: new AccessControl(cfg),
      proactiveScheduler: sched,
      shutdown: new AbortController(),
      runTool: (fn) => fn(),
    };
    const tools = makeTools(rt);
    const t = tools.find((d) => d.name === 'wx_schedule_proactive');
    assert.ok(t, 'wx_schedule_proactive should exist');
    const res = await t.execute({ action: 'set', kind: 'reminder', after_minutes: 45, reason: '提醒喝水' }, {
      agent: { origin: { kind: 'private', peerId: 'wxid_alice', isManager: false } },
      signal: new AbortController().signal,
    });
    assert.equal(res.ok, true);
    assert.equal(res.explicit, true);
    await assert.rejects(() => t.execute({
      action: 'set', target_kind: 'private', target_id: 'wxid_bob', after_minutes: 10,
    }, { agent: { origin: { kind: 'private', peerId: 'wxid_alice', isManager: false } }, signal: new AbortController().signal }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

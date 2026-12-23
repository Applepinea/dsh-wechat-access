import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AccessControl, SELF_SCOPED, MANAGER_ONLY_TOOLS } from '../lib/access.mjs';
import { describeStartupError } from '../lib/startup.mjs';
import { makeTools } from '../lib/tools.mjs';
import { MemoryStore } from '../lib/memory.mjs';
import { EmotionStore } from '../lib/emotion-store.mjs';
import { normalizeConfig } from '../lib/config.mjs';

test('AccessControl.bind / originOf / isOwner 完整可用', () => {
  const ac = new AccessControl({ ownerIds: ['wxid_owner1'] });
  const ownerAgent = {};
  const guestAgent = {};
  const frozenAgent = Object.freeze({});

  ac.bind(ownerAgent, { kind: 'private', peerId: 'wxid_owner1' });
  ac.bind(guestAgent, { kind: 'private', peerId: 'wxid_guest1' });
  ac.bind(frozenAgent, { kind: 'group', peerId: '123456@chatroom', senderId: 'wxid_owner1' });

  const o1 = ac.originOf(ownerAgent);
  assert.equal(o1.isManager, true);
  assert.equal(ac.isOwner(o1), true);
  assert.equal(ac.guard({ agent: ownerAgent, name: 'wx_emotion_status', args: {} }), undefined);

  const o2 = ac.originOf(guestAgent);
  assert.equal(o2.isManager, false);
  assert.equal(ac.isOwner(o2), false);
  assert.ok(ac.guard({ agent: guestAgent, name: 'wx_emotion_status', args: {} }));
  assert.equal(ac.guard({ agent: guestAgent, name: 'wx_life_status', args: {} }), undefined);

  const o3 = ac.originOf(frozenAgent);
  assert.equal(o3.kind, 'group');
  assert.equal(o3.senderId, 'wxid_owner1');
  assert.equal(ac.isOwner(o3), false);
});

test('tools.mjs / access.mjs / capabilities.mjs 100% 一致', async () => {
  const toolsSrc = await readFile('lib/tools.mjs', 'utf8');
  const capsSrc = await readFile('lib/capabilities.mjs', 'utf8');
  const reg = new Set([...toolsSrc.matchAll(/tool\('(wx_[a-z0-9_]+)'/g)].map((m) => m[1]));
  const accessAll = new Set([...SELF_SCOPED, ...MANAGER_ONLY_TOOLS]);
  const caps = new Set([...capsSrc.matchAll(/'(wx_[a-z0-9_]+)'/g)].map((m) => m[1]));

  assert.deepEqual([...reg].filter((t) => !accessAll.has(t)), []);
  assert.deepEqual([...accessAll].filter((t) => !reg.has(t)), []);
  assert.deepEqual([...reg].filter((t) => !caps.has(t)), []);
  assert.deepEqual([...caps].filter((t) => !reg.has(t)), []);
  assert.deepEqual([...SELF_SCOPED].filter((t) => MANAGER_ONLY_TOOLS.has(t)), []);
});

test('wx_emotion_status / wx_memory_status / wx_memory_save 不再因 originOf 或 isOwner 崩溃', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wx-audit-'));
  try {
    const cfg = normalizeConfig({
      wechat: { token: '1234567890abcdef1234' },
      ownerIds: ['wxid_owner1'],
      dataDir: dir,
    }, join(dir, 'config.json'));
    const ac = new AccessControl(cfg);
    const memory = new MemoryStore({ dataDir: dir });
    const emotion = new EmotionStore({ dataDir: dir });
    await memory.init();
    await emotion.init();

    const rt = {
      config: cfg,
      access: ac,
      memory,
      emotion,
      shutdown: new AbortController(),
      runTool: (fn) => fn(),
    };
    const tools = makeTools(rt);
    const byName = (n) => tools.find((t) => t.name === n);
    const ownerAgent = {};
    ac.bind(ownerAgent, { kind: 'private', peerId: 'wxid_owner1' });
    const sig = new AbortController().signal;

    const saved = await byName('wx_memory_save').execute(
      { text: '喜欢喝冰美式', kind: 'fact' },
      { agent: ownerAgent, signal: sig },
    );
    assert.equal(saved.saved, true);

    const memStatus = await byName('wx_memory_status').execute(
      { query: '美式' },
      { agent: ownerAgent, signal: sig },
    );
    assert.equal(memStatus.total, 1);

    const emoStatus = await byName('wx_emotion_status').execute(
      {},
      { agent: ownerAgent, signal: sig },
    );
    assert.equal(emoStatus.peer_id, 'wxid_owner1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('startup.mjs 不再残留 NapCat 错误码', () => {
  const info = describeStartupError(new Error('boom'), 'manager-start');
  assert.equal(info.code, 'MANAGER_START');
});

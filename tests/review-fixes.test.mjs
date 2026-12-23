import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { AccessControl } from '../lib/access.mjs';
import { makeTools } from '../lib/tools.mjs';
import { FollowupStore } from '../lib/followups.mjs';

const cfg = { ownerIds: [], endocrine: {}, image: {}, memes: {}, life: {}, steam: {}, search: {} };
const sig = new AbortController().signal;

test('wx_recall_message 走 runtime.recall 并校验撤回窗口', async () => {
  const seen = [];
  const rt = {
    config: cfg,
    access: new AccessControl({ ownerIds: [] }),
    shutdown: new AbortController(),
    runTool: (fn) => fn(),
    recall: async (id, rid) => { seen.push([id, rid]); return { status: 'sent', messageId: id }; },
    findLatestOwnMessage: async () => ({ messageId: 'msg_1', time: Math.floor(Date.now() / 1000) - 10 }),
    findOwnMessage: async () => null,
  };
  const tool = makeTools(rt).find((d) => d.name === 'wx_recall_message');
  const res = await tool.execute(
    { kind: 'private', peer_id: 'wxid_test0001', request_id: 'req-recall-0001' },
    { agent: null, signal: sig },
  );
  assert.equal(res.messageId, 'msg_1');
  assert.deepEqual(seen[0][0], 'msg_1');

  await assert.rejects(
    () => tool.execute({ kind: 'private', peer_id: 'wxid_test0001', message_id: 'msg_x', request_id: 'req-recall-0002' }, { agent: null, signal: sig }),
    /只能撤回本账号/,
  );
});

test('非管理员不能借 peer_id 读别人的记忆 / 历史', async () => {
  const ac = new AccessControl({ ownerIds: ['wxid_owner'] });
  const guest = {};
  ac.bind(guest, { kind: 'group', peerId: '123456@chatroom', senderId: 'wxid_guest' });
  const rt = {
    config: cfg,
    access: ac,
    shutdown: new AbortController(),
    runTool: (fn) => fn(),
    memory: { init: async () => {}, recall: () => ({ facts: [], events: [] }), list: () => [] },
    store: { query: async () => ({ messages: [] }), search: async () => ({}) },
  };
  const tools = makeTools(rt);
  const mem = tools.find((d) => d.name === 'wx_memory_status');
  await assert.rejects(
    () => mem.execute({ peer_id: 'wxid_someone_else' }, { agent: guest, signal: sig }),
    /只能查询当前会话/,
  );
  const rh = tools.find((d) => d.name === 'wx_read_history');
  await assert.rejects(
    () => rh.execute({ kind: 'private', peer_id: 'wxid_someone_else' }, { agent: guest, signal: sig }),
    /只能操作当前会话/,
  );
});

test('FollowupStore 用 markStatus 完结，ui 不再调用不存在的 markDone', async () => {
  assert.equal(typeof FollowupStore.prototype.markStatus, 'function');
  assert.equal(typeof FollowupStore.prototype.markDone, 'undefined');
  const ui = await readFile('lib/ui.mjs', 'utf8');
  assert.equal(ui.includes('markDone'), false);
  assert.match(ui, /markStatus\(String\(body\.id \?\? ''\), 'resolved'\)/);
});

test('runtime 调用的主动调度器方法都存在', async () => {
  const rt = await readFile('lib/runtime.mjs', 'utf8');
  assert.equal(rt.includes('consumePing'), false);
  assert.equal(rt.includes('clearBackoff'), false);
  assert.match(rt, /proactiveScheduler\?\.consume\?\./);
  assert.match(rt, /proactiveScheduler\?\.recordSent\?\./);
  // stop() 必须 flush 三个新 store
  assert.match(rt, /recentState\?\.flush\?\.\(\)/);
  assert.match(rt, /followups\?\.flush\?\.\(\)/);
  assert.match(rt, /proactiveScheduler\?\.flush\?\.\(\)/);
});

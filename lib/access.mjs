/**
 * 会话级权限。
 *
 * 规则和 QQ 版本一致，只有两处为了微信改动：
 *
 *   1. 工具名从 qq_* 换成 wx_*。
 *   2. 群/人的标识是字符串（wxid_xxx / xxx@chatroom），不再有「5–12 位数字」假设。
 *
 * 设计意图没变：模型在 A 会话里能读到 B 会话的内容，是隐私事故；
 * 但「读自己的历史」「撤回自己发的消息」不涉及别人，任何会话都可以。
 */

import { assert, peerId as toPeerId } from './util.mjs';

/** 允许在普通会话里调用、且不触及其他人的工具。 */
export const SELF_SCOPED = new Set([
  'wx_status',
  'wx_read_history',
  'wx_search_messages',
  'wx_recall_message',
  'wx_schedule_proactive',
  'wx_life_status',
  'wx_meme_search',
  'wx_meme_send',
  'wx_meme_collect',
  'wx_memory_status',
  'wx_steam_status',
]);

/** 只有本机 Harness / 管理员私聊才能用的工具（跨会话、跨人）。 */
export const MANAGER_ONLY_TOOLS = new Set([
  'wx_list_contacts',
  'wx_list_conversations',
  'wx_send_message',
  'wx_send_image',
  'wx_group_member_info',
  'wx_get_group_members',
  'wx_get_user_info',
  'wx_get_avatar',
  'wx_get_message',
  'wx_generate_image',
  'wx_life_generate',
  'wx_emotion_status',
  'wx_emotion_adjust',
  'wx_endocrine',
  'wx_memory_save',
  'wx_web_search',
  'wx_web_extract',
  'wx_web_batch',
]);

export class AccessControl {
  #bindings = new WeakMap();

  constructor(config) { this.config = config; }

  /** agent 上下文里能否拿到插件自己的会话信息。 */
  static originOf(agent) {
    const origin = agent?.origin;
    if (!origin) return null;
    return {
      kind: origin.kind === 'group' ? 'group' : 'private',
      peerId: String(origin.peerId ?? ''),
      senderId: origin.senderId ? String(origin.senderId) : '',
      isManager: origin.isManager === true,
    };
  }

  /** 将会话来源绑定到 agent 实例上（同时写入 WeakMap 防止只读对象报错）。 */
  bind(agent, info) {
    if (!agent || !info) return null;
    const kind = info.kind === 'group' ? 'group' : 'private';
    const peerId = String(info.peerId ?? '');
    const senderId = info.senderId ? String(info.senderId) : '';
    const owners = Array.isArray(this.config?.ownerIds) ? this.config.ownerIds.map(String) : [];
    const isManager = typeof info.isManager === 'boolean'
      ? info.isManager
      : (kind === 'private' && owners.includes(peerId));
    const origin = { kind, peerId, senderId, isManager };
    this.#bindings.set(agent, origin);
    try {
      if (Object.isExtensible(agent)) agent.origin = origin;
    } catch { /* ignore read-only host proxy */ }
    return origin;
  }

  /** 实例级 originOf：优先读 bind() 记录，再回退到 agent.origin。 */
  originOf(agent) {
    if (agent && this.#bindings.has(agent)) return this.#bindings.get(agent);
    return AccessControl.originOf(agent);
  }

  /** 判断来源是否为管理员私聊。 */
  isOwner(origin) {
    if (!origin) return false;
    if (origin.isManager === true) return true;
    const owners = Array.isArray(this.config?.ownerIds) ? this.config.ownerIds.map(String) : [];
    return origin.kind === 'private' && owners.includes(String(origin.peerId ?? ''));
  }

  guard(exec) {
    const origin = this.originOf(exec?.agent);
    // 没有 origin = 本机 Harness（面板/CLI），不受会话限制。
    if (!origin) return undefined;
    if (this.isOwner(origin)) return undefined;
    // 只读自己的东西：任何来源都放行。
    if (SELF_SCOPED.has(exec.name)) return undefined;
    if (MANAGER_ONLY_TOOLS.has(exec.name)) {
      return '这个操作会触及其他会话或其他人，只能在本机 Harness 或管理员私聊里执行。';
    }
    const target = exec?.args?.peer_id;
    if (target !== undefined) {
      let normalized;
      try { normalized = toPeerId(target); }
      catch { return '会话 ID 格式不正确。'; }
      if (normalized !== origin.peerId) {
        return '只能操作当前会话；跨会话请在本机 Harness 或管理员私聊中执行。';
      }
    }
    return undefined;
  }

  /**
   * 解析工具参数里的发送目标。
   *
   * 管理场景（面板/管理员私聊）可以指定任意会话；普通会话里只能发给
   * 「当前这个会话」，否则模型一句 `peer_id: 别人的wxid` 就能把消息发出去。
   */
  target(args, agent, { management = false } = {}) {
    const kind = args?.kind === 'group' ? 'group' : 'private';
    const raw = args?.peer_id;
    const peerIdValue = toPeerId(raw);
    if (kind === 'group' && !peerIdValue.endsWith('@chatroom')) {
      throw new Error('kind=group 时 peer_id 必须是 xxx@chatroom');
    }
    if (kind === 'private' && peerIdValue.endsWith('@chatroom')) {
      throw new Error('kind=private 时 peer_id 不能是群 ID');
    }
    const origin = this.originOf(agent);
    if (!origin) return { kind, peerId: peerIdValue };          // 本机 Harness
    if (this.isOwner(origin) && management) return { kind, peerId: peerIdValue };
    if (peerIdValue !== origin.peerId || kind !== origin.kind) {
      throw new Error('只能操作当前会话；跨会话请在本机 Harness 或管理员私聊中执行。');
    }
    return { kind, peerId: peerIdValue };
  }

  /** 当前会话本身（工具没给 peer_id 时用）。 */
  context(agent) {
    return this.originOf(agent);
  }

  requireManager(agent) {
    const origin = this.originOf(agent);
    // 本机 Harness 视为管理员。
    if (!origin) return;
    assert(this.isOwner(origin), '这个操作只能在管理员私聊里使用。');
  }
}

/** 打包成 ctx.tools.guard 需要的形状。 */
export function pluginToolNames(definitions) {
  return definitions.map((d) => d.name);
}

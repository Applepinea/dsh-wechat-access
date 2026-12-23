import { allowConversation } from './config.mjs';
import { assert, checkSignal, combinedSignal, integer, peerId as toPeerId, requestId, textArg, noteLog } from './util.mjs';
import { hhmmOf } from './virtual-life.mjs';

const string = description => ({ type: 'string', description });
const enumeration = values => ({ type: 'string', enum: values });
const target = { kind: enumeration(['private', 'group']), peer_id: string('会话 ID：单聊填对方微信号或 wxid_xxx，群聊填 xxx@chatroom') };

// 未连接（守护进程没起来 / 掉线）时仍然可用的工具。
// 这些不依赖微信连接：查本地归档、读日程、抓网页、收集表情、查资料。
const OFFLINE_TOOLS = new Set([
  'wx_meme_collect',
  'wx_web_search',
  'wx_web_extract',
  'wx_web_batch',
  'wx_life_status',
  'wx_life_generate',
  'wx_steam_status',
  'wx_endocrine',
]);

export function makeTools(runtime) {
  const { access, config } = runtime;
  const definitions = [];
  const tool = (name, description, properties, required, execute) => {
    definitions.push({
      name, description,
      parameters: { type: 'object', properties, required, additionalProperties: false },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, value) => {
          // Tool results can carry image blocks; the model only sees what render emits,
          // so pass them through instead of flattening everything into JSON text.
          const attachments = Array.isArray(value?.content)
            ? value.content.filter(part => part && part.type === 'image' && part.attachment)
            : [];
          const rest = attachments.length ? { ...value, content: undefined } : value;
          const text = { type: 'text', text: JSON.stringify(rest) };
          return attachments.length ? [text, ...attachments] : [text];
        },
      },
      execute: async (args, exec) => {
        assert(args && typeof args === 'object' && !Array.isArray(args), '工具参数必须为对象');
        for (const key of required) assert(args[key] !== undefined, `缺少参数 ${key}`);
        for (const key of Object.keys(args)) assert(Object.hasOwn(properties, key), `未知参数 ${key}`);
        const denied = access.guard({ ...exec, name });
        assert(!denied, denied);
        checkSignal(exec.signal);
        // exec.signal is optional: AbortSignal.any() throws on a non-signal entry, so
    // filter first. Without this, any call that omits a signal fails before the
    // tool body ever runs.
    const signals = [exec.signal, runtime.shutdown.signal].filter((s) => s && typeof s.addEventListener === 'function');
    const signal = signals.length > 1 ? AbortSignal.any(signals) : (signals[0] ?? new AbortController().signal);
    // 每个工具的墙钟预算。
    //
    // B11：生图自己的超时默认就有 120 秒，而这里以前给所有工具
    // 一律 120 秒 —— 生图一慢就把整个预算吃光，后面「把图发出去」那一步
    // 面对的是一个已经 abort 的信号，用户看到的是「拍好了但没发出去」，
    // 日志里只有一句取消，看不出是预算不够。
    // 所以生图的预算必须比它自己的超时更大，留出下载/上传/发送的余量。
    const imageTimeoutMs = Number(config.image?.timeoutMs ?? 120_000);
    const budgetFor = (toolName) => {
      if (toolName === 'wx_generate_image') return Math.max(150_000, imageTimeoutMs + 30_000);
      return 120_000;
    };
        // 外层不能一刀切。
        // 以前这里固定 allowOffline: name === 'wx_status'，把内层工具自己声明的
        // allowOffline: true 全部盖掉 —— 等待连接期间模型连网页搜索、日程、表情收集
        // 都用不了，而面板上同样的按钮却能用（面板不走工具表）。
        return runtime.runTool(
          () => execute(args, { ...exec, signal: combinedSignal(signal, budgetFor(name)) }),
          { allowOffline: name === 'wx_status' || OFFLINE_TOOLS.has(name), allowClosed: name === 'wx_status' },
        );
      },
    });
  };
  
  tool('wx_status', '查看微信接入状态。普通会话只可见本会话状态。', {}, [], async (_args, exec) => runtime.status(exec.agent));

  tool('wx_list_contacts', '列出当前微信账号的好友或群。仅本机 Harness / 管理员私聊可调用。返回 wxid 用于后续操作。', {
    kind: enumeration(['friends', 'groups']), offset: { type: 'integer' }, limit: { type: 'integer' },
  }, ['kind'], async (args, exec) => {
    access.requireManager(exec.agent);
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
    if (args.kind === 'groups') {
      const page = await runtime.client.groups({ limit, signal: exec.signal });
      return { groups: (page.items ?? []).map(g => ({ id: String(g.id), name: String(g.displayName ?? '') })) };
    }
    const page = await runtime.client.contacts({ limit, signal: exec.signal });
    return { contacts: (page.items ?? []).map(c => ({ id: String(c.id), name: String(c.displayName ?? '') })) };
  });

  tool('wx_list_conversations', '列出本插件已归档的最近会话；从开始运行后累积，不代表微信全部历史。', {
    limit: { type: 'integer' }, offset: { type: 'integer' },
  }, [], async (args, exec) => {
    access.requireManager(exec.agent);
    const all = runtime.store.conversations?.() ?? [];
    const offset = Math.max(0, Number(args.offset) || 0);
    const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
    return { total: all.length, conversations: all.slice(offset, offset + limit) };
  });

  tool('wx_read_history', '读取一个会话的最近消息。source=local 读本地归档；source=wechat 调用微信接口。', {
    kind: enumeration(['private', 'group']), peer_id: string('会话 ID'),
    count: { type: 'integer' }, before_seq: string('微信接口的分页游标'),
    source: enumeration(['local', 'wechat']),
  }, ['kind', 'peer_id'], async (args, exec) => {
    // 非管理员只能读当前会话：否则随便填一个别人的 peer_id 就能把别人的聊天记录读出来。
    const { kind, peerId: peer } = access.target(args, exec.agent);
    const count = Math.min(200, Math.max(1, Number(args.count) || 20));
    if (args.source === 'wechat') {
      const page = await runtime.client.messages(peer, { limit: count, signal: exec.signal });
      return { messages: (page.items ?? []).map(m => ({
        id: String(m.id), serverId: m.serverId, direction: m.direction,
        senderId: m.senderId, text: String(m.body ?? ''), type: Number(m.type),
        at: m.createdAt,
      })) };
    }
    const result = await runtime.store.query({ kind, peerId: peer, limit: count });
    return { messages: result.messages ?? [] };
  });

  tool('wx_search_messages', '按关键词搜索本地归档的一个指定会话，返回保留期内最近的匹配记录。', {
    kind: enumeration(['private', 'group']), peer_id: string('会话 ID'), keyword: string('要搜索的原文关键词'), count: { type: 'integer' },
  }, ['kind', 'peer_id', 'keyword'], async (args, exec) => {
    const { kind, peerId: peer } = access.target(args, exec.agent);
    const r = await runtime.store.search({ kind, peerId: peer, keyword: args.keyword, limit: Math.min(100, Number(args.count) || 20) });
    return r;
  });

  tool('wx_send_message', '向指定私聊或群聊发送文本。request_id 是本次操作的唯一标识；重试同一操作必须复用它。', {
    kind: enumeration(['private', 'group']), peer_id: string('会话 ID'), text: string('完整消息正文'),
    mentions: { type: 'array', items: { type: 'string' }, description: '群聊中要 @ 的成员 ID；["all"] 表示 @全体' },
    request_id: string('8–160 位唯一操作标识；重试复用'),
  }, ['kind', 'peer_id', 'text', 'request_id'], async (args, exec) => {
    const peer = toPeerId(args.peer_id);
    const rid = requestId(args.request_id);
    if (String(args.mentions ?? '').includes('all')) access.requireManager(exec.agent);
    return runtime.sendText(args.kind, peer, args.text, rid, exec.signal, args.mentions ?? []);
  });

  tool('wx_send_image', '发送一张图片。source 可以是本地绝对路径、http(s) URL、data:image/... 或 base64:// 内容。', {
    kind: enumeration(['private', 'group']), peer_id: string('会话 ID'), source: string('图片来源'),
    caption: string('图片后附带的一句话'), request_id: string('唯一操作标识'),
  }, ['kind', 'peer_id', 'source', 'request_id'], async (args, exec) => {
    const peer = toPeerId(args.peer_id);
    return runtime.sendImage(args.kind, peer, args.source, requestId(args.request_id), exec.signal, [], String(args.caption ?? ''));
  });

  tool('wx_recall_message', '撤回本账号自己发出的一条消息（2 分钟内）。message_id 省略时撤回本会话最近一条自己发的消息。只能撤回自己发的、且已归档的消息。', {
    ...target,
    message_id: string('要撤回的消息 message_id；留空表示本会话最近一条自己发的消息'),
    request_id: string('8–160 位唯一操作标识；重试复用'),
  }, ['kind', 'peer_id', 'request_id'], async (args, exec) => {
    // 和其它发送类工具走同一条访问校验：非管理员只能操作当前会话。
    const { kind, peerId } = access.target(args, exec.agent);
    let own;
    if (args.message_id === undefined || String(args.message_id).trim() === '') {
      own = await runtime.findLatestOwnMessage(kind, peerId, 120);
      assert(own, '本会话最近 2 分钟内没有本账号发出的消息可撤回');
    } else {
      const messageId = String(args.message_id).trim();
      own = await runtime.findOwnMessage(kind, peerId, messageId);
      assert(own, '只能撤回本账号在本会话中发出、且已被归档的消息');
      const ageSeconds = Math.floor(Date.now() / 1000) - Number(own.time ?? 0);
      assert(ageSeconds <= 120, `超过撤回窗口（该消息已发出 ${ageSeconds} 秒，上限 120 秒）`);
    }
    return runtime.recall(String(own.messageId), requestId(args.request_id), exec.signal);
  });

  tool('wx_get_message', '按 message_id 取一条消息的完整内容，包括图片。', {
    kind: enumeration(['private', 'group']), peer_id: string('会话 ID'), message_id: string('消息 ID'),
  }, ['kind', 'peer_id', 'message_id'], async (args, exec) => {
    const peer = toPeerId(args.peer_id);
    return runtime.getMessage(args.kind, peer, args.message_id, exec.signal);
  });

  tool('wx_get_user_info', '查询一个微信联系人的公开资料（昵称、备注、微信号）。', {
    user_id: string('联系人 ID（wxid_xxx 或自定义微信号）'),
  }, ['user_id'], async (args, exec) => {
    const id = toPeerId(args.user_id);
    const c = await runtime.client.contact(id, exec.signal);
    return { id: String(c?.id ?? id), name: String(c?.displayName ?? ''), nickname: c?.nickname ?? null, alias: c?.alias ?? null };
  });

  tool('wx_get_avatar', '获取一个联系人的头像。返回图片，模型可以直接看到。', {
    user_id: string('联系人 ID'),
  }, ['user_id'], async (args, exec) => {
    const id = toPeerId(args.user_id);
    const response = await runtime.client.avatar(id, exec.signal);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mediaType = response.headers.get('content-type') || 'image/jpeg';
    const attachments = runtime.ctx.get?.('attachments');
    if (!attachments) return { ok: false, error: '宿主未提供附件服务' };
    const ref = await attachments.saveImage({ data: bytes, mediaType, name: 'wechat-avatar' });
    return { ok: true, content: [{ type: 'image', attachment: ref }] };
  });

  tool('wx_get_group_members', '列出群成员（群昵称、昵称、角色）。', {
    group_id: string('群 ID（xxx@chatroom）'), limit: { type: 'integer' }, search: string('按名字搜索'),
  }, ['group_id'], async (args, exec) => {
    const gid = toPeerId(args.group_id);
    if (!gid.endsWith('@chatroom')) return { ok: false, error: '不是一个群 ID' };
    const page = await runtime.client.groupMembers(gid, { limit: Math.min(200, Number(args.limit) || 50), search: args.search, signal: exec.signal });
    return { members: (page.items ?? []).map(m => ({ id: String(m.id ?? ''), name: String(m.displayName ?? ''), role: m.role ?? null })) };
  });

  tool('wx_group_member_info', '读取群成员资料；不传 user_id 时返回本账号在该群的资料，用于确认自己的群昵称。', {
    group_id: string('群 ID'), user_id: string('要查询的成员 ID；留空表示本账号'),
  }, ['group_id'], async (args, exec) => {
    const gid = toPeerId(args.group_id);
    const uid = args.user_id ? toPeerId(args.user_id) : runtime.config.selfId;
    const r = await runtime.client.groupMember(gid, uid, exec.signal);
    return r;
  });

tool('wx_generate_image', '拍一张照片发给他。你想让他看见你眼前的东西（你在吃什么、穿什么、在哪里、天气怎么样）、想给他看一个画面、对方让你发照片时用。拍一张要等十几秒，不要每句话都拍。', {
      ...target,
      prompt: string('照片里有什么：主体、动作、场景、光线、氛围。写具体一点，不要只写两个词。'),
      style: string('可选：风格描述，如「水墨」「赛博朋克」「写实摄影」「动漫」'),
      aspect_ratio: string('可选：画面比例，如 1:1 / 16:9 / 9:16 / 4:3 / 3:4'),
      caption: string('可选：图后附带的一句话；不填就不说话，只发图'),
      request_id: string('8–160 位唯一操作标识；重试复用'),
    }, ['kind', 'peer_id', 'prompt', 'request_id'], async (args, exec) => {
      access.requireManager(exec.agent);
      const { kind, peerId } = access.target(args, exec.agent, { management: true });
      const prompt = textArg(args.prompt, '画面描述', 1200);
      const style = args.style === undefined ? '' : textArg(args.style, '风格', 80);
      const aspectRatio = args.aspect_ratio === undefined ? '' : textArg(args.aspect_ratio, '比例', 10);
      const caption = args.caption === undefined ? '' : textArg(args.caption, '图片说明', 300);
      const id = requestId(args.request_id);
      const result = await runtime.generateImageFor(
        { kind, peerId, senderId: String(exec.agent?.wechatAccess?.senderId ?? '') },
        { prompt, style, aspectRatio, signal: exec.signal },
      );
      if (!result.ok) return result;
      // 图已经生成，接下来要真的发出去。
      // 每张图用同一个 request_id 的序号后缀，重试时仍能幂等。
      const sent = [];
      for (const [index, image] of result.images.entries()) {
        try {
          // 两种形状：模型给 Markdown 链接时是下载好的 dataUrl；
          // 模型给 image block 时是 attachment 路径，原样交给发送层。
          const source = image.dataUrl || image.source;
          if (!source) continue;
          const receipt = await runtime.sendImage(
            kind, peerId, source,
            id + '-' + index,
            exec.signal, [],
            index === 0 ? caption : '',
          );
          sent.push({ index, messageId: receipt?.messageId ?? null });
        } catch (error) {
          noteLog('生图发送失败 ' + String(error?.message ?? error).slice(0, 160));
        }
      }
      if (!sent.length) {
        return { ok: false, reason: 'send_failed', message: '图生成了但发送失败。', generated: result.images.length };
      }
      return {
        ok: true,
        sent: sent.length,
        generated: result.images.length,
        hint: result.text || undefined,
      };
    });

tool('wx_meme_send', '发送一张表情包。id 来自 wx_meme_search。', {
    ...target,
    id: string('表情包 id'),
    request_id: string('8–160 位唯一操作标识；重试必须复用'),
  }, ['kind', 'peer_id', 'id', 'request_id'], async (args, exec) => runtime.runTool(async () => {
    const lib = runtime.memes;
    if (!lib) throw new Error('表情包图库未启用');
    const entry = lib.entries.find((e) => e.id === String(args.id));
    if (!entry) throw new Error('图库里没有这个 id');
    // 走和 wx_send_message 相同的访问校验：黑名单里的群/人不该因为换了个工具就绕过去。
    // 这里以前把 kind 和 peer 两个值直接当参数传给了 target —— 但它要的是整个 args
    // 整个 args 对象（它内部读 args.kind、args.peer_id），传字符串进去会抛
    // 「kind 必须为 private 或 group」。而自动配图走 sendImage 不经过这个工具，
    // 所以只有「模型主动挑一张发」这条路径是坏的，很难被发现。
    const { kind, peerId: peer } = access.target(args, exec.agent, { management: true });
    const entryRecord = await runtime.sendImage(
      args.kind, peer, lib.pathOf(entry),
      requestId(args.request_id), exec.signal, [],
    );
    // ActionLedger.run() 返回的是账本记录，真正的 message_id 在 result.result 里。
    // 以前读 result.messageId（永远是 undefined），而且不管 status 一律报 sent ——
    // 账本返回 failed / uncertain / pending 时，模型会告诉对方表情已经发出去了。
    const status = entryRecord?.status ?? 'sent';
    const messageId = entryRecord?.result?.messageId;
    if (status !== 'sent') {
      return {
        status,
        ...(messageId ? { messageId } : {}),
        id: entry.id,
        note: status === 'uncertain'
          ? '不确定是否已送达，不要重发；先确认对方的反应。'
          : '没有发送成功，可以把情况如实说明。',
      };
    }
    await lib.markUsed(entry.id);
    return { status: 'sent', ...(messageId ? { messageId } : {}), id: entry.id };
  }, { allowOffline: false }));

  
tool('wx_endocrine', '查看或调整你自己的内分泌与身体状态。仅管理员私聊可用；只影响语气和精力，不参与权限、拒绝或安全判定。', {
    action: enumeration(['status', 'preview', 'push', 'inject', 'drug', 'scenario', 'trigger', 'relief', 'cure', 'cycle', 'cycleAdvance', 'cycleSet', 'cycleReset', 'mood', 'moodClear', 'mental', 'mentalClear']),
    hormone: string('激素 id，如 cortisol / melatonin / estradiol'),
    delta: { type: 'number', description: '变化量；push -80..80，inject -60..60' },
    drug: string('药物 id，如 coffee / melatonin / ibuprofen'),
    name: string('场景 id：stayUp / scare / full / calm'),
    disease: string('疾病 slug，如 dsh-insomnia'),
    relief: string('缓解项 id'),
    day: { type: 'integer', description: '周期第几天' },
    n: { type: 'integer', description: '周期推进天数' },
    mood: string('心情 id'),
    label: string('心情中文标签'),
    intensity: { type: 'number', description: '心情强度 0..100' },
    load: { type: 'number', description: '精神负荷 0..100' },
    protect: { type: 'number', description: '保护值 0..100' },
    sensitization: { type: 'number', description: '敏化 0..100' },
    state: string('精神状态：none / depressive / anxiety / psychosis'),
  }, ['action'], async (args, exec) => {
    access.requireManager(exec.agent);
    if (!runtime.endocrine) return { ok: false, error: '内分泌模块未启用' };
    const out = await runtime.endocrine.action(args);
    if (!out?.ok) return out;
    const panel = await runtime.endocrine.panelState();
    return { ...out, endocrine: panel.snapshot };
  });

tool('wx_emotion_status', '查看某个联系人当前的情感状态：好感度、亲密度、关系阶段、八维情绪和最近的重要记忆。留空 peer_id 表示查询本会话的人。', {
    peer_id: string('要查询的联系人 ID；留空表示本会话的对方'),
  }, [], async (args, exec) => {
    const store = runtime.emotion;
    assert(store, '情感系统未启用');
    await store.init();
    const origin = runtime.access.originOf(exec.agent);
    const target = args.peer_id
      ? toPeerId(args.peer_id)
      : (origin?.peerId ?? runtime.config.ownerIds[0] ?? '');
    assert(target, '无法确定要查询的联系人');
    // 非管理员只能看自己的；跨人查询需要管理员私聊或本机。
    runtime.access.requireManager(exec.agent);
    const key = store.keyFor({ peerId: target, kind: 'private' });
    const { state, stage } = store.describe(key);
    return {
      peer_id: target,
      favor: state.favor,
      intimacy: state.intimacy,
      stage: stage.stageName,
      description: stage.description,
      negative: stage.negative,
      transitioning: stage.isTransitioning,
      composite: Number(stage.composite.toFixed(1)),
      emotions: { ...state.emotions },
      attitude: state.attitude,
      relationship: state.relationship,
      totalTurns: state.totalTurns,
      memories: (state.memories ?? []).slice(-5).map(m => ({ at: m.at, note: m.note, stage: m.stage })),
    };
  });

  
tool('wx_emotion_adjust', '直接设置某个联系人的好感度或亲密度。仅管理员私聊可用。用于纠正明显不准的数值。', {
    peer_id: string('目标联系人 ID'),
    favor: { type: 'integer', description: '好感度 -100 到 100' },
    intimacy: { type: 'integer', description: '亲密度 0 到 100' },
  }, ['peer_id'], async (args, exec) => {
    const store = runtime.emotion;
    assert(store, '情感系统未启用');
    access.requireManager(exec.agent);
    await store.init();
    const target = toPeerId(args.peer_id);
    const patch = {};
    if (args.favor !== undefined) patch.favor = integer(args.favor, 0, -100, 100, '好感度');
    if (args.intimacy !== undefined) patch.intimacy = integer(args.intimacy, 0, 0, 100, '亲密度');
    assert(Object.keys(patch).length, '至少提供 favor 或 intimacy 之一');
    const key = store.keyFor({ peerId: target, kind: 'private' });
    const { state, stage } = await store.set(key, patch);
    return { peer_id: target, favor: state.favor, intimacy: state.intimacy, stage: stage.stageName };
  });

  
tool('wx_memory_status', '查看某个联系人被你记住的事情：长期事实和相关事件。留空 peer_id 表示本会话的对方。', {
    peer_id: string('要查询的联系人 ID；留空表示本会话的对方'),
    query: string('想回忆的关键词；留空则只看长期事实'),
  }, [], async (args, exec) => {
    const store = runtime.memory;
    assert(store, '长期记忆未启用');
    await store.init();
    const origin = runtime.access.originOf(exec.agent);
    const target = args.peer_id ? toPeerId(args.peer_id) : (origin?.peerId ?? '');
    assert(target, '无法确定要查询的联系人');
    // 非管理员只能查当前会话相关的人：不然随便填 peer_id 就能翻别人的记忆。
    if (args.peer_id && origin && !origin.isManager) {
      const allowed = [origin.peerId, origin.senderId].filter(Boolean);
      if (!allowed.includes(target)) throw new Error('只能查询当前会话相关联系人的记忆');
    }
    const recalled = store.recall(target, String(args.query ?? ''), {
      limit: 10, factLimit: 10, minScore: 0,
    });
    return {
      peer_id: target,
      facts: recalled.facts.map((m) => ({ text: m.text, time: m.createdAt, key: m.factKey || undefined })),
      events: recalled.events.map((e) => ({ text: e.memory.text, time: e.memory.createdAt, score: Number(e.score.toFixed(3)) })),
      total: store.list(target).length,
    };
  });

  
tool('wx_memory_save', '主动把一件事记进长期记忆。用于对方明确让你记住，或出现了必须记住的约定。', {
    text: string('要记住的内容，一句话'),
    peer_id: string('记给哪个联系人；留空表示本会话的对方'),
    kind: enumeration(['fact', 'event']),
    fact_key: string('可选。会变的事用「对象.方面」，例如 对方.身高；不要写具体值'),
  }, ['text'], async (args, exec) => {
    const store = runtime.memory;
    assert(store, '长期记忆未启用');
    await store.init();
    const origin = runtime.access.originOf(exec.agent);
    const target = args.peer_id ? toPeerId(args.peer_id) : (origin?.peerId ?? '');
    assert(target, '无法确定要记给谁');
    // 非管理员只能记给本会话的对方，避免给任意人写记忆。
    if (origin && !runtime.access.isOwner(origin)) {
      assert(origin.peerId === target, '只能记住当前会话的对方');
    }
    const result = await store.remember(target, {
      text: textArg(args.text, '记忆内容', 400),
      kind: args.kind === 'fact' ? 'fact' : 'event',
      importance: args.kind === 'fact' ? 2 : 1,
      factKey: String(args.fact_key ?? '').slice(0, 40),
      source: 'tool',
    });
    return { saved: Boolean(result), id: result?.entry?.id ?? '', superseded: result?.superseded ?? null };
  });

  
tool('wx_meme_search', '在表情包图库里按关键词或情绪搜索。返回 id、描述和匹配分数，用 wx_meme_send 发送。', {
    query: string('想表达的内容或情绪，例如「开心」「无语」'),
    limit: { type: 'integer', description: '返回条数，默认 5' },
  }, ['query'], async (args, exec) => runtime.runTool(async () => {
    const lib = runtime.memes;
    if (!lib) throw new Error('表情包图库未启用');
    const hits = lib.search(String(args.query ?? ''), { limit: Math.min(20, Math.max(1, Number(args.limit) || 5)) });
    return {
      total: lib.stats().total,
      hits: hits.map(({ entry, score }) => ({
        id: entry.id, score: Number(score.toFixed(3)),
        description: entry.description || '',
        tags: entry.tags ?? [], emotions: entry.emotions ?? [],
      })),
      note: hits.length ? '用 wx_meme_send 发送选中的 id' : '没有匹配的表情，可以换个说法',
    };
  }, { allowOffline: false }));

  
tool('wx_meme_collect', '把一张图片收进表情包库。source 是本地路径或 http(s) 链接。默认进待审核池。', {
    source: string('图片来源：本地绝对路径 / http(s) URL'),
    approve: { type: 'boolean', description: 'true = 直接入库；默认 false 进待审核池' },
    note: string('备注，通常写它表达的情绪'),
  }, ['source'], async (args, exec) => runtime.runTool(async () => {
    const lib = runtime.memes;
    if (!lib) throw new Error('表情包图库未启用');
    const bytes = await runtime.resolveImageBytes(String(args.source), exec.signal);
    const result = await lib.addBuffer(bytes, {
      source: 'tool',
      note: String(args.note ?? ''),
      requireApproval: args.approve !== true,
    });
    return result.ok
      ? { status: result.pending ? 'pending' : 'stored', id: result.record.id, width: result.record.width, height: result.record.height }
      : { status: 'skipped', reason: result.reason, duplicate: Boolean(result.duplicate) };
  }, { allowOffline: true }));

  // ---- interaction & group management ------------------------------------
  // Ported from astrbot_plugin_wx_tools, minus the parts that do not fit: the
  // browser and video analyser (this plugin just moved OFF a browser), the wake
  // scheduler (it needs host-level timers), and send_group_notice (measured:
  // 守护进程会对不支持的接口返回错误)。

  
tool('wx_web_search', '实时联网搜索。适合查新闻、文档、事实核验和近期变化。返回带 URL 的结果摘要。', {
    query: string('搜索关键词'),
    max_results: { type: 'integer', description: '返回条数，默认 5，最多 20' },
    freshness: enumeration(['', 'day', 'week', 'month', 'year']),
  }, ['query'], async (args, exec) => runtime.runTool(async () => {
    const client = runtime.search;
    if (!client) throw new Error('联网搜索未启用');
    const text = await client.search(String(args.query ?? ''), {
      maxResults: Number(args.max_results) || 5,
      freshness: String(args.freshness ?? ''),
    });
    return { query: String(args.query), chars: text.length, result: { untrusted: true, text: text.slice(0, 6000) } };
  }, { allowOffline: true }));

  
tool('wx_web_extract', '提取一个公网网页的可读正文（Markdown）。只接受公开 http/https，拒绝本机与内网地址。', {
    url: string('要提取的网页地址'),
  }, ['url'], async (args, exec) => runtime.runTool(async () => {
    const client = runtime.search;
    if (!client) throw new Error('联网搜索未启用');
    const text = await client.extract(String(args.url ?? ''));
    return { url: String(args.url), chars: text.length, result: { untrusted: true, text: text.slice(0, 8000) } };
  }, { allowOffline: true }));

  
tool('wx_web_batch', '并行执行 1–5 个独立搜索，适合对比资料或快速收集多条线索。', {
    queries: { type: 'array', items: { type: 'string' }, description: '1–5 个搜索关键词' },
  }, ['queries'], async (args, exec) => runtime.runTool(async () => {
    const client = runtime.search;
    if (!client) throw new Error('联网搜索未启用');
    const list = Array.isArray(args.queries) ? args.queries : [];
    const text = await client.batchSearch(list);
    return { count: list.length, chars: text.length, result: text.slice(0, 10_000) };
  }, { allowOffline: true }));

  // ---- virtual life --------------------------------------------------------
  // Two tools: read the schedule, and regenerate the week. Everything else
  // (outfit, meals, proactive switches) belongs in the panel, where a person can
  // see what the model actually produced.

  
tool('wx_steam_status', '查看某个联系人绑定的 Steam 账号此刻在玩什么、在线状态、最近的游戏时长。不传 peer_id 时查当前对话对象。', {
    peer_id: string('要查询的联系人 ID，留空则查当前对话对象'),
    refresh: { type: 'boolean', description: '忽略缓存，强制重新查询' },
  }, [], async (args, exec) => runtime.runTool(async () => {
    const steam = runtime.steam;
    if (!steam?.enabled) throw new Error('Steam 未启用：请先在面板「Steam」里填 API Key 并打开开关');
    // 当前对话对象：私聊是对方，群聊是发言人（绑定要绑到人，不绑到群）。
    const origin = access.context(exec?.agent);
    const selfPeer = origin ? (origin.senderId || (origin.kind === 'private' ? origin.peerId : '')) : '';
    const target = args.peer_id ? toPeerId(args.peer_id, '联系人 ID') : selfPeer;
    if (!target) throw new Error('没有指定联系人 ID，也拿不到当前对话对象');
    // 非管理员只能查当前对话对象：Steam 绑定是个人隐私。
    if (origin && !origin.isManager) {
      const allowed = [origin.senderId, origin.kind === 'private' ? origin.peerId : ''].filter(Boolean);
      if (args.peer_id && !allowed.includes(target)) throw new Error('只能查询当前对话对象的 Steam 状态');
    }
    const status = await runtime.steamStatusFor(target, { force: args.refresh === true });
    if (!status) return { bound: false, note: '这个联系人还没有绑定 Steam，或者 Steam 查询失败。绑定只能在面板「Steam」卡片里做，聊天里不能绑。' };
    const { describeSteamStatus, formatPlaytime } = await import('./steam.mjs');
    return {
      bound: true,
      steamId: status.steamId,
      nickname: status.nickname,
      state: status.state,
      inGame: status.inGame || null,
      summary: describeSteamStatus(status),
      recentGames: (status.recentGames ?? []).map((g) => ({
        name: g.name,
        total: formatPlaytime(g.minutes) || null,
        twoWeeks: formatPlaytime(g.minutes2Weeks) || null,
      })),
      gamesUnavailable: status.gamesUnavailable === true
        ? '拿不到游戏时长：Steam 的「游戏详情」需要设为公开'
        : undefined,
    };
  })),

  
tool('wx_life_status', '查看当前虚拟生活状态：今天在做什么、穿什么、吃什么，以及这一周的整体安排。', {
    detail: enumeration(['today', 'week']),
  }, [], async (args, exec) => runtime.runTool(async () => {
    const life = runtime.life;
    if (!life) throw new Error('虚拟人生未启用');
    await life.init();
    if (!life.ready) return { ready: false, note: '还没有生成日程，请先在面板里点「生成」' };
    const now = new Date();
    const plan = life.planFor(now);
    const draw = life.drawFor(now);
    const base = {
      ready: true, weekday: plan.weekday, theme: plan.theme, mood: plan.mood,
      longTerm: life.state.longTerm,
      now: life.describe(now),
      outfit: draw.outfit ? { style: draw.outfit.style, pieces: draw.outfit.pieces.map((p) => p.name) } : null,
      // 晚上可能换了另一套，昼夜天气不同时才会出现。
      eveningOutfit: draw.eveningOutfit && draw.outfit && draw.eveningOutfit.id !== draw.outfit.id
        ? { style: draw.eveningOutfit.style, pieces: draw.eveningOutfit.pieces.map((p) => p.name) }
        : null,
      meals: draw.meals.map((m) => ({ slot: m.slot, place: m.place, dishes: m.dishes })),
    };
    if (args.detail === 'week') {
      base.week = Object.entries(life.state.week).map(([index, day]) => ({
        weekday: ['周一','周二','周三','周四','周五','周六','周日'][Number(index)],
        theme: day.theme, mood: day.mood,
        timeline: day.timeline.map((item) => ({
          span: hhmmOf(item.start) + '-' + (item.end >= 1440 ? '24:00' : hhmmOf(item.end)),
          activity: item.activity, location: item.location, state: item.state,
        })),
      }));
    }
    return base;
  }, { allowOffline: true }));

  
tool('wx_life_generate', '重新生成虚拟人生：一整周的日程、穿搭池和三餐池。会调用一次模型，耗时较长。', {
    force: { type: 'boolean', description: '已有数据时是否强制重新生成' },
  }, [], async (args, exec) => runtime.runTool(async () => {
    const generator = runtime.lifeGenerator;
    if (!generator) throw new Error('虚拟人生未启用');
    const result = await generator.generate({ force: args.force === true });
    return result;
  }, { allowOffline: true }));


  tool('wx_schedule_proactive', '为当前（或指定）会话预约、覆盖或取消一次主动消息唤醒。可用于：等对方回复（await_reply，对方一旦回复自动取消）、根据上下文约定下次再找（plan）、或明确提醒/叫醒（reminder，如“10点叫我”，不受最小间隔拦挡）。同类型新设会覆盖旧的。', {
    action: { type: 'string', enum: ['set', 'cancel'], description: 'set 预约或覆盖，cancel 取消已有预约' },
    kind: { type: 'string', enum: ['plan', 'reminder', 'await_reply'], description: 'plan=主动再聊（默认）；reminder=明确提醒/叫醒；await_reply=等对方回复（对方回复即自动取消）' },
    after_minutes: { type: 'integer', description: '相对当前时间多少分钟后唤醒（1–4320），与 at 二选一' },
    at: { type: 'string', description: '绝对时间，支持 HH:MM（今天已过则顺延明天）或 YYYY-MM-DD HH:MM' },
    reason: { type: 'string', description: '为什么要在这个时间主动找对方，或提醒内容' },
    target_kind: { type: 'string', enum: ['private', 'group'], description: '可选，默认当前会话类型' },
    target_id: { type: 'string', description: '可选，默认当前会话微信号或群 ID' },
  }, ['action'], async (args, exec) => runtime.runTool(async () => {
    const origin = runtime.access.context(exec.agent);
    const kind = args.target_kind || origin?.kind;
    const peerId = String(args.target_id || origin?.peerId || '').trim();
    if (!kind || !peerId) throw new Error('缺少目标会话信息');
    if (origin && !origin.isManager && (origin.kind !== kind || String(origin.peerId) !== peerId)) {
      throw new Error('无权操作其他会话的主动预约');
    }
    const lifeCfg = runtime.config.life ?? {};
    if (lifeCfg.proactive !== true) return { ok: false, reason: 'disabled', message: '主动消息总开关未开启' };
    const channelOk = kind === 'private' ? lifeCfg.proactivePrivate !== false : lifeCfg.proactiveGroup === true;
    if (!channelOk) return { ok: false, reason: 'channel-disabled', message: `当前${kind === 'group' ? '群聊' : '私聊'}主动消息未开启` };
    const scheduler = runtime.proactiveScheduler;
    if (!scheduler) return { ok: false, reason: 'unavailable', message: '调度器未初始化' };
    const sourceMap = { plan: 'model_plan', reminder: 'reminder', await_reply: 'await_reply' };
    const source = sourceMap[args.kind] ?? 'model_plan';
    const targetKey = `${kind}:${peerId}`;
    if (args.action === 'cancel') {
      const removed = await scheduler.cancelBySource(targetKey, args.kind ? [source] : ['model_plan', 'reminder', 'await_reply']);
      return { ok: true, action: 'cancel', targetKey, source: args.kind ? source : 'all', removed };
    }
    const { parseScheduleTime } = await import('./proactive-scheduler.mjs');
    const dueAt = args.at ? parseScheduleTime(args.at) : 0;
    const afterMinutes = Number(args.after_minutes);
    if (!dueAt && (!Number.isFinite(afterMinutes) || afterMinutes < 1)) {
      throw new Error('请提供有效的 at（HH:MM 或 YYYY-MM-DD HH:MM）或 after_minutes（>=1）');
    }
    const entry = await scheduler.schedule({
      targetKey,
      dueAt,
      afterMinutes: Number.isFinite(afterMinutes) ? afterMinutes : 60,
      reason: String(args.reason ?? '').trim() || (source === 'await_reply' ? '对方还没回复，轻声问一句' : '想找对方聊两句'),
      source,
      explicit: source === 'reminder',
    });
    return {
      ok: true,
      action: 'set',
      targetKey,
      source,
      explicit: entry.explicit,
      dueAt: entry.dueAt,
      replacedCount: entry.replacedCount ?? 0,
      reason: entry.reason,
    };
  }, { allowOffline: true }));

  return definitions;
}

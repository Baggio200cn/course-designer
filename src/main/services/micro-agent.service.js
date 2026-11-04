'use strict';
const fs = require('fs'), path = require('path');
const { createTools, tools, SKILLS, planSections } = require('./micro-agent-tools');
const { makeCancelledError } = require('../api/request-utils');
const LIMITS = Object.freeze({ modelCalls: 8, toolCalls: 24, outputTokens: 24000, wallMs: 240000, contextChars: 180000 });
async function run({ state, message, durationSec, currentPlan, client, mode, draft, runtime = {}, validatePlan, sampleStyle }) {
  if (typeof client.chatAgent !== 'function') throw Error('当前模型客户端不支持策划工具协议，请检查配置');
  const saved = state.session?.content || {};
  const oldDraft = draft || (saved.draft?.sourceVersion === state.sourceVersion && saved.draft?.targetVersion === state.targetVersion ? saved.draft : null);
  const work = structuredClone(oldDraft || { revision: 0, sections: currentPlan ? planSections(currentPlan) : {}, plan: currentPlan || null, evidence: [] });
  if (currentPlan && !draft && oldDraft?.plan) { work.plan = currentPlan; work.sections = planSections(currentPlan); }
  const teacherMessages = [...(saved.messages || []).filter(m => m.role === 'user').map(m => m.text), message];
  const kit = createTools({ state, durationSec, draft: work, preferences: structuredClone(saved.preferences || {}), teacherMessages, validatePlan });
  const system = require('../agent/prompt-assembler').assemble([{ meta: { type: 'product_default', id: 'micro-agent', priority: 50, source: 'prompts/micro-agent.md', lifetime: 'task', scope: 'global' }, content: fs.readFileSync(path.join(__dirname, '../../../prompts/micro-agent.md'), 'utf8') }]);
  const messages = [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify({ kind: 'workspace-data', course: state.notebook.name,
    lessonNumber: state.lessonNumber, durationSec, skillCatalog: SKILLS, teacherPreferences: kit.preferences, draft: work, allowedEdit: kit.scope,
    task: mode === 'plan' ? '本次明确要求完整制作包，按本节来源完成候选' : '自然对话；只执行老师本条消息要求的工作',
    sourceSummary: state.sources.map(({ content, ...rest }) => rest), sampleStyle: sampleStyle || null }) },
    ...(saved.messages || []).slice(-24).map(m => ({ role: m.role, content: String(m.text).slice(0, 10000) })), { role: 'user', content: message }];
  const controller = new AbortController(), started = Date.now(), events = [], calls = [];
  let timedOut = false, toolCount = 0, tokens = 0, reply = '', repeated = new Set();
  const report = async (phase, text) => { const event = { phase, text, at: new Date().toISOString() }; events.push(event); await runtime.progress?.({ ...event, calls: calls.length, tokensOut: tokens, events: events.slice(-12) }); };
  const checkCancel = async () => { if (await runtime.cancelled?.()) { controller.abort(); throw makeCancelledError(); } if (Date.now() - started >= LIMITS.wallMs) { timedOut = true; controller.abort(); throw Error('本轮已达到4分钟上限，已有草稿保留'); } };
  const interval = setInterval(() => { checkCancel().catch(() => {}); }, 750);
  try {
    for (let step = 0; step < LIMITS.modelCalls; step++) {
      await checkCancel();
      if (tokens >= LIMITS.outputTokens || JSON.stringify(messages).length > LIMITS.contextChars) throw Error('本轮达到调用/上下文预算，已有草稿保留；请缩小本轮任务');
      await report('model', `正在等待${client.endpointId === 'kimi-k3' ? ' Kimi ' : '策划模型'}回复`);
      const available = kit.scope ? tools.filter(t => !['write_section','set_plan','patch_plan','patch_section'].includes(t.function.name) || t.function.name === kit.scope.tool) : tools;
      const assistant = await client.chatAgent({ messages, tools: available, maxTokens: Math.min(8000, LIMITS.outputTokens - tokens), timeoutMs: Math.min(120000, LIMITS.wallMs - (Date.now() - started)), signal: controller.signal });
      calls.push({ ...client.lastMeta }); tokens += Number(client.lastMeta?.tokensOut) || 0;
      await checkCancel(); messages.push(assistant); // Preserve native tool_calls AND reasoning_content for MoMA continuation.
      if (!assistant.tool_calls?.length) { reply = String(assistant.content || '').trim(); break; }
      for (const call of assistant.tool_calls) {
        await checkCancel(); if (++toolCount > LIMITS.toolCalls) throw Error('本轮工具次数已达上限，已有草稿保留');
        let result;
        const name = call.function?.name;
        try {
          if (typeof call.id !== 'string' || typeof call.function?.arguments !== 'string' || call.function.arguments.length > 70000) throw Error('工具调用结构无效');
          const a = JSON.parse(call.function.arguments);
          if (name === 'redirect_to_lesson' && a && typeof a === 'object' && !Array.isArray(a) && !Object.keys(a).length) {
            if (mode === 'plan') throw Error('本节批量任务需要本节来源及制作要求');
            await report('saving', '正在保存本节策划范围的提醒');
            return { reply: `我是 JOJO，负责和您一起策划第${state.lessonNumber}节微课片头。这个问题超出了我的工作范围。如果您想把这个话题用作课堂开场，可以告诉我它要引出哪个知识点；也可以让我先看看本节的课件和讲稿。`,
              draft: oldDraft || { sections:{}, revision:0 }, edited:false, preferences: saved.preferences || {},
              receipt:{ outcome:'off_topic', model:client.endpointId, provider:client.lastMeta?.provider, calls, toolCount, tokensOut:tokens, ms:Date.now()-started, skills:[], events, budget:LIMITS } };
          }
          const sourceLabel = state.sources.find(s => s.usable && s.id != null && String(s.id) === String(a?.id))?.label || '资料';
          const section = ({concept:'开场构思',narration:'教师口播',storyboard:'分镜',prompts:'镜头提示词',handoff:'制作交接'})[a?.section] || '草稿';
          const target = Number.isInteger(a?.shotId) && a.shotId > 0 && a.shotId <= 15 ? `第 ${a.shotId} 个镜头` : '片头方案';
          const label = ({list_sources:'核对本节资料状态',read_source:'查阅本节'+sourceLabel,load_skill:'查阅'+(SKILLS[a?.name] || '策划')+'方法',remember_preference:'记录老师的要求',write_section:'修订'+section,patch_section:'修订'+section,set_plan:'整理完整制作包',patch_plan:'修改'+target,check_draft:'检查草稿'})[name] || '核对工具请求';
          await report('tool', '正在'+label);
          result = { ok: true, data: await kit.execute(name, a) };
          await report('action', name === 'read_source' ? (result.data.found === false ? '本节'+sourceLabel+'中未找到检索词' : result.data.excerpt ? '已查阅本节'+sourceLabel+'原文片段' : '本节'+sourceLabel+'未返回正文片段') : '已'+label);
        } catch (e) {
          const key = JSON.stringify([name, call.function?.arguments]);
          if (repeated.has(key)) throw Error(`工具重复失败，已停止：${e.message}`);
          repeated.add(key); result = { ok: false, error: e.message }; await report('warning', '本次操作未完成，正在将原因返回给助手');
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    if (!reply) throw Error('助手在本轮预算内未完成回复，已有对话和草稿保留');
    if (kit.scope && !kit.edited) throw Error('助手未完成指定的局部修改，原稿保留');
    if (mode === 'plan' && !kit.draft.plan) throw Error('批量候选尚未形成完整制作包；已有内容保留，等待单节讨论');
    await checkCancel(); await report('saving', kit.edited ? '正在保存对话与本轮草稿' : '正在保存回复');
    return { reply, draft: kit.finalize(), edited: kit.edited, preferences: kit.preferences,
      receipt: { model: client.endpointId, provider: client.lastMeta?.provider, calls, toolCount, tokensOut: tokens, ms: Date.now() - started, skills: [...kit.loaded], events, check: kit.check(), budget: LIMITS } };
  } catch (e) { if (timedOut) throw Error('本轮已达到4分钟上限，已有草稿保留'); throw e; }
  finally { clearInterval(interval); }
}
module.exports = { run, LIMITS };

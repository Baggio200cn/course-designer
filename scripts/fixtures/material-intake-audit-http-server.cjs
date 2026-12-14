'use strict';
const fs = require('node:fs'), path = require('node:path');
const provider = require('../../src/main/api/provider-config');
provider.createAiClientByConfig = () => ({ chatJson: async ({ userPrompt }) => {
  const input = JSON.parse(userPrompt);
  if (input.teacher && input.evidence) return {reply:'请核对备课稿',materialDraft:'练习核对原文并填写验收记录。',
    draft:{audience:'测试班客户经理',goal:'核对原文并填写验收记录。',boundaries:'仅用已上传的合成教学材料。',totalHours:1,hoursPerSession:1,minutesPerHour:45},
    purposeSuggestions:input.evidence.map(row=>({id:row.id,purposes:['content'],reason:'依据合成原文'}))};
  if (Array.isArray(input.fragments)) return { summary: '已读取素材。',
    refs: [{ n: input.fragments[0].n, quote: input.fragments[0].text.slice(0, 60) }] };
  fs.appendFileSync(path.join(process.env.YUKE_DATA_ROOT, 'intake-mock-calls.jsonl'), JSON.stringify({ phase: input.phase || 'audit' }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 250));
  if (input.phase) return { suggestions: input.materials.map(item => ({ materialId: item.materialId, purposes: item.chunks.length ? ['content'] : [],
    lessonScope: item.chunks.length ? item.allowedLessons.slice(0, 1) : [], evidenceRole: item.chunks.length ? 'primary-source' : 'unresolved',
    reason: item.chunks.length ? '按这份实际正文登记内容。' : '本份尚无可读正文。', citations: item.chunks.slice(0, 1), signals: [] })), conflicts: [] };
  const junk = input.materials.find(item => item.citations[0]?.excerpt.includes('煎鱼'));
  const good = input.materials.find(item => item.citations[0]?.excerpt.includes('客户问题'));
  return { existing: [{ topic: '已有客户问题和证据记录的方法', citations: good.citations.slice(0, 1) }],
    missing: [{ need: '客户确认的验收标准原文', reason: '已有材料讲方法，没有提供实际客户已经确认的标准。', goalExcerpt: '客户验收标准' }],
    irrelevant: junk ? [{ materialId: junk.materialId, reason: '正文讲煎鱼和烘焙，与核对AI客户资料不一致。', goalExcerpt: '核对AI项目资料', citations: junk.citations.slice(0, 1) }] : [], links: [] };
} });
global.fetch = async () => { throw Error('External fetch forbidden in intake audit fixture'); };
require('../../src/server/server');

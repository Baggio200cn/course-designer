'use strict';
const fs = require('node:fs');
const path = require('node:path');
const calls = path.join(process.env.YUKE_DATA_ROOT, 'synthetic-model-calls.jsonl');
const provider = require('../../src/main/api/provider-config');
provider.resolveProviderConfig = async () => ({ provider: 'moma' });
provider.createAiClientByConfig = () => ({ chatJson: async ({ userPrompt }) => {
  const input = JSON.parse(userPrompt);
  const previous = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  fs.appendFileSync(calls, JSON.stringify({ lessonNumber: input.lessonNumber, audience: input.audience }) + '\n');
  await new Promise(resolve => setTimeout(resolve, 250));
  if (input.lessonNumber === 2 && !previous.some(item => item.lessonNumber === 2)) throw Error('合成测试：第二节临时失败，请单独重试。');
  const paragraph = '先看任务，再看证据。我们今天要帮助老师找到学生能完成哪一项任务，而不是让工具猜测学生能力。你把课程要求交给工具，先让它列出一条任务和对应材料，再亲自打开材料核对。可以把能力地图想成有证据的任务清单：清单上的每一项都要说明依据在哪里。这个类比只说明对应关系，不代表真实能力已经得到认证。';
  return { body: '# 从具体任务理解能力地图\n\n' + paragraph.repeat(3), diagnosis: ['先给具体任务，再解释能力地图；明确输入、操作和证据。'],
    citations: [input.sources[0]], decisions: input.lessonNumber === 1 && !input.teacherDecisions.length ? ['是否删除原稿中没有原始依据的效果数字？'] : [] };
} });
require('../../src/server/server');

'use strict';
// Pure arithmetic. No evaluation of model code, no network and no rendering.
function costs(costFen, attempts, successes) {
  if (![costFen, attempts, successes].every(Number.isSafeInteger) ||
      costFen < 0 || attempts <= 0 || successes < 0 || successes > attempts)
    throw Error('请核对实验参数，调用次数须为正整数，成功次数不能超出调用次数。');
  return { costFen, attempts, successes, perCall: costFen / attempts,
    perSuccess: successes === 0 ? null : costFen / successes };
}

function experiment(input) {
  const {costFen, attempts, successes}=costs(input.costFen,input.attempts,input.successes);
  return {
    engine:'cost-per-success/v1',initial:{costFen,attempts,successes},
    goal:'比较成功次数变化对两类成本的影响',
    fixed:'总调用次数 '+attempts+' 次，总费用 '+costFen+' 分。失败调用计费仅为本课假设。',
    variable:'拖动成功次数滑块，从 0 到 '+attempts+' 次，步长 1 次。',
    rule:'每次调用成本＝总费用÷总调用次数。每次成功成本＝总费用÷成功次数，零成功时不可计算。',
    task:'先预测，再调整成功次数，记录两类成本。比较全部成功、部分成功、零成功三种情形，解释两个分母的含义。',
    acceptance:'能用记录说明总费用和调用次数固定时，每次调用成本不变；费用为正且成功次数大于零时，成功次数越少，每次成功成本越高。能说明除数不能为零。',
  };
}

function manifest(activity, courseId, lesson, revision, sourceRevision) {
  const lab=activity.experiment;
  if(lab?.engine!=='cost-per-success/v1' || !activity.synthetic || !sourceRevision) return null;
  const {costFen,attempts,successes}=lab.initial;
  const checks=[...new Set([successes,attempts,0,...activity.cases.map(c=>c.successes)])].map(n=>({
    input:{costFen,attempts,successes:n},expectedFen:costs(costFen,attempts,n).perSuccess,absoluteToleranceFen:0.001
  }));
  return {protocol:'yuke-learning-lab/v1',packageId:'lab-'+courseId+'-'+lesson,revision,lesson,sourceRevision,
    goal:lab.goal,studentTask:lab.variable+lab.task+lab.acceptance,misconception:'两类成本都除以总调用次数',
    simplifications:[lab.fixed,'课堂合成数据，非实测结果。'],dataKind:'synthetic',engine:lab.engine,initial:lab.initial,checks};
}

function fromRecord(base,contrast) {
  const tidy=x=>x.normalize('NFKC').replace(/\s/g,'');
  const record=tidy(base), change=tidy(contrast);
  if(/(?:\d[.,]\d+|[-负]\d+)(?:次|分)/.test(record+' '+change))throw Error('实验记录须用非负整数，不支持带小数或分隔符的参数。');
  const attempts=Number(record.match(/(\d+)次调用/)?.[1]);
  const costFen=Number(record.match(/(?:共计|总费用|费用为|花费)(\d+)分/)?.[1]);
  const successes=Number(record.match(/成功(?:调用)?(\d+)次/)?.[1]);
  if(!/失败(?:调用)?(?:也|仍)?计费/.test(record) || !/不变/.test(change) || !/成功/.test(change))
    throw Error('缺少失败计费假设或对照练习的固定条件，请核对原文。');
  const others=[...change.slice(change.indexOf('成功')).matchAll(/(\d+)次/g)].map(m=>Number(m[1]));
  if(!others.includes(0) || !others.some(n=>n>0 && n!==successes))throw Error('对照记录需要包含非零、零成功两种情形。');
  const result=[...new Set([successes,...others])].map(n=>costs(costFen,attempts,n));
  if(result.length>28)throw Error('对照情形过多，请分组核对。');
  return result;
}
function answer(c) {
  const {costFen:f,attempts:a,successes:s,perCall,perSuccess}=c;
  return '成功 '+s+' 次。每次调用成本 '+f+'分÷'+a+'次='+perCall+'分/次。每次成功成本 '+
    (s===0?'不可计算，成功次数为零，不能作除数。':f+'分÷'+s+'次='+perSuccess+'分/次。');
}
module.exports={costs,experiment,manifest,fromRecord,answer};

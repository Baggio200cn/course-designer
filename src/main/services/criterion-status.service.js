'use strict';
// The threshold and whether it counts are independent. Replay changes
// per metric and per document. A repeated number is not a reinstatement.
const {canonical}=require('./learner-vocabulary.service');
// First isolate what the decision does. Do not decide the status by
// matching a single word such as "计分": its polarity and time frame matter.
const scoring=/[计给得打总扣加]分|评[分价判定估测]|总评|成绩|考[核查察]|分值|权重|核算|计[入作点]|(?:只|仅|不|免)评|作(?:为|硬性)?要求/;
const removeVerb=/取消|撤[销回]|删[除去]|废止|作废|停用|弃用|剔除|排除|移[除出]|豁免|免[评考]|退出|摘除/;
const exclusive=/(?:只|仅|单独|限于|仅限)(?:对|将|把|考[查核察]|评|计|纳入|作为|看|保留|检查)?/;
const advisory=/(?:仅|只|单纯|作为|用作|降为|改为|供).{0,12}(?:参考|备查|反馈|指导|观察|记录|练习|提示|建议|自查|展示|说明|诊断)|(?:参考|观察|反馈|记录)(?:用|项|而已)$/;
const negator=/(?:没有|不能|不可|尚未|并非|禁止|严禁|不得|不应|不予|并未|未曾|无需|不再|未|勿|不)(?:予以|随意|任意|擅自|单独|直接|私自|自行)?$/;
const negative=/不(?:再|予|必|作|用|需|参加|纳|计|参|评|考|列|算|用于|对|含|占|进|包|把|将|应|得[纳评计]|恢复|设|是|属)|未(?:予|纳入|恢复|计入|参与)|无须|无需|之外|除外/;
const zeroWeight=/(?:权重|分值)(?:降至|调整为|为|是|=|:)?0(?:\.0+)?%?$/;
const discontinued=/不适用|不生效|无效|不再(?:要求|采用|核对|检查|实施|执行|使用)|不作(?:硬性)?要求/;
const suspended=/暂停|暂缓|缓评|暂不|暂未|备选|暂列|尚待|待定|待讨论|待商议|存疑|待.{0,8}(?:确认|审批|核准|批准|恢复|决定|确定)|另(?:行|议|定)|有待|是否|尚未|未定|未确定|拟(?:将|恢复|列入|重新|纳入)|计划恢复|准备恢复|(?:获批|审批|批准|审核|确认|核准|同意)(?:之)?后|(?:如果|假如|若|仅在|除非|一旦).{1,30}(?:才|恢复|纳入|计分)/;
const resumed=/恢复|重新(?:开始|启用|纳入|计入|列入|采用|考核|执行|生效|评|打|计)|再次(?:纳入|计入|列入|采用|生效)|已正式(?:纳入|启用|计入)|现已(?:纳入|计入|启用)/;
const past=/^(?:在)?(?:原来|原先|此前|以往|曾经|过去|旧(?:稿|版|规定|要求|标准)|上(?:次|版|轮|期|学期|一轮|一次|一版))/;
const future=/以后|之后才|今后|后续课|下(?:节|一节|一课|课时|学期|次|轮)|将来|未来|明年/;
const conditional=/(?:如果|假如|若|仅在|除非|一旦|待.{0,12}(?:批|准|同意|确定|审核|确认)|尚未|批准后|获批后|须经|需要先|未(?:获|能|予|通过)|不(?:同意|批准)|申请|建议恢复|将要|计划|拟于|方可|[？?])/;
const unchanged=/保持|不(?:作)?(?:调整|变|修改|更改|改变)|无需(?:改|变|调)|照常|保留|维持|仍按原/;
const scopeAll=/^(?:评分|考核|评价)(?:范围|指标|标准)|(?:上述|前述|以上)(?:[一二三四五六七八九十两\d]*[条项个]|要求|标准|规则|规定|全部|内容)|全部|所有|各项|每项|两项均/;
const deictic=/^(?:此|该|这一?|上一?|前一)(?:条|项|个|款)/;
const changes=/调整|变更|改变|替换|例外|改为|降为|转为|酌情|可选|自选|自行决定|仅限|忽略|另订|仅供/;
const statusLabels={
 excluded:'已撤销或不计分',reference:'仅供参考，未作为评分依据',paused:'暂缓执行或尚待确认',
 unclear:'适用范围或生效情况待核',outside:'不在本次列明的评分范围内'
};
function effect(t,conditionalFrame){
  if(!t||past.test(t)||future.test(t))return null;
  // Remove numerical negation before reading any decision on effectiveness.
  const text=t.replace(/(?:不(?:得|可|能|应)?(?:低于|高于|大于|小于|超过|少于)|至少|最多|至多|以上|以下)(?=[+-]?\d)/g,'');
  const rating=scoring.test(text);
  const verb=removeVerb.exec(text),advice=advisory.exec(text);
  // Negating a withdrawal preserves the prior state; it cannot restore a
  // previously withdrawn condition without an explicit valid decision.
  if([verb,advice].some(hit=>hit&&negator.test(text.slice(0,hit.index))))return null;
  if(suspended.test(text)||conditionalFrame&&(resumed.test(text)||rating))return 'paused';
  if(verb||zeroWeight.test(text)||discontinued.test(text))return 'excluded';
  if(unchanged.test(text)&&!advice&&!/不(?:计分|参与|考核|纳入|作为|评分)/.test(text))return null;
  if(rating&&negative.test(text))return 'excluded';
  if(advice)return 'reference';
  if(resumed.test(text))return 'resumed';
  if(exclusive.test(text)&&(rating||/只看|仅看|只保留|仅检查/.test(text)))return 'only';
  if(changes.test(text))return 'unclear';
  return null;
}
const lexical=t=>canonical(t).replace(/[\s“”「」的]/g,'');
// Extract a short indicator between introductory words and the decision.
// Keep the object intact: a different sample must not match on "误差".
const lead=/^(?:这(?:一)?项|本(?:轮|次起?|节|课|期|学期|稿)|目前|现已|当前|从现在起|暂时?|仍然|已经?|重新|一律|不再|取消|撤销|暂停|暂缓|不将|不把|只对|仅对|不对|恢复|不再以|移除|剔除|撤回|免除|将|把|从|对|以|本项|评分标准|要求|只评|仅评|考核|评分|评估|计分|仅|只|评)/u;
const boundary=/这(?:一)?项|现已|当前|本(?:次|项|轮|期|学期|节)|目前|不|暂|尚|只|需|仅|评分|分数|得分|标准|要求|纳入|作为|参加|计分|计入|考核|考查|免|排除|已|限[制定]|恢复|被|待定|另行|允许|应|仍|维持|备选|取消|撤销|重新|降为|一项|条件|暂停|变更|不再|均|[：:]/u;
function subject(t){
  let topic=t;
  // Peel only introductory tokens, never every instance of a character
  // inside the name of a measure (such as 水分 and 成分).
  for(let n=0;n<12&&lead.test(topic);n++)topic=topic.replace(lead,'');
  return topic.split(boundary,1)[0];
}
function targets(raw,keys,last){
  const t=lexical(raw);
  if(scopeAll.test(t))return {names:keys,explicit:true};
  const ordinal=t.match(/^(?:第([一二三四五六七八九十]|\d+)|([前后首末])一?)项/);
  if(ordinal){
    const index=ordinal[1]?Number(ordinal[1])||' 一二三四五六七八九十'.indexOf(ordinal[1]):/[后末]/.test(ordinal[2])?keys.length:1;
    return {names:keys.slice(index-1,index),explicit:index<=keys.length&&index>0};
  }
  const labels=keys.map(key=>[key,lexical(key)]);
  const direct=labels.filter(([,name])=>t.includes(name)).map(([key])=>key);
  if(direct.length)return {names:direct,explicit:true};
  if(deictic.test(t))return {names:last.length?last:keys,explicit:false};
  const topic=subject(t);
  // A short target can bind to a longer metric, not vice versa. A
  // different named object with a shared suffix must remain distinct.
  const partial=labels.filter(([,name])=>topic.length>=2&&name.includes(topic)).map(([key])=>key);
  if(partial.length)return {names:partial,explicit:partial.length===1};
  if(topic.length<2)return {names:last.length?last:keys,explicit:false};
  return {names:[],explicit:false};
}
function statusOf(keys,raw,pieces){
  const inactive=new Map();
  let last=[];
  for(const text of raw){
    // A preceding condition can limit a later restoration, even when
    // separated by a comma. It cannot affect the following sentence.
    let conditionalFrame=false;
    if(typeof text!=='string'||text.length>4096)return new Map(keys.map(k=>[k,'unclear']));
    for(const clause of pieces(text).flatMap(t=>t.split(/但是|但(?!凡)|然而|不过(?=[\u4e00-\u9fff])/u)).filter(Boolean)){
      conditionalFrame ||= conditional.test(clause);
      const binding=targets(clause,keys,last);
      const state=effect(clause,conditionalFrame);
      if(!state){
        if(binding.explicit)last=binding.names;
        continue;
      }
      let {names,explicit}=binding;
      if(state==='only'){
        names=keys.filter(k=>!names.includes(k));
        for(const key of names)inactive.set(key,'outside');
        continue;
      }
      if(state==='resumed'){
        // A qualification in another lesson, a vague pronoun or a future
        // permission cannot reactivate a previously withdrawn criterion.
        if(explicit)for(const key of names)inactive.delete(key);
      }else for(const key of names)inactive.set(key,state);
      if(explicit)last=names;
    }
  }
  return inactive;
}
function checkStatus(conditions,sources,pieces){
  const keys=[...new Set([...conditions.values.keys(),...conditions.qualitative])].filter(Boolean);
  if(!keys.length)return;
  for(const [source,raw] of sources){
    const inactive=statusOf(keys,raw,pieces);
    if(inactive.size){
      const selected=[...inactive].slice(0,4).map(([key,state])=>{
        const metric=/^[\u4e00-\u9fffa-z、]{1,48}$/u.test(key)?'「'+key+'」':'该要求';
        return metric+statusLabels[state];
      });
      return source+'中'+selected.join('，')+(inactive.size>4?'等 '+inactive.size+' 项':'')+'。请核对当前生效的评分要求。';
    }
  }
}
module.exports={checkStatus};

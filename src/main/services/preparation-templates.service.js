'use strict';

const crypto = require('node:crypto');

function requestsTemplates(message) {
  return /(?:卡片|卡)模[版板]|(?:可填写|空白|填写)模板|模板.{0,12}(?:生成|制作|放入|放置)|(?:生成|制作|提供).{0,16}模板/.test(message);
}

function readPacket(data, message) {
  const text = v => typeof v === 'string' ? v.trim() : '';
  const cards = Array.isArray(data?.cards) ? data.cards : [];
  if (!cards.length || cards.length > 24) throw Error('本轮未返回可预览的卡片模板。');
  const names = new Set();
  const items = cards.map(card => {
    const title = text(card?.title), purpose = text(card?.purpose);
    const fields = Array.isArray(card?.fields) ? card.fields : [];
    if (!title || names.has(title) || !purpose || fields.length < 2 ||
        fields.some(f => !text(f?.label) || !text(f?.guide))) throw Error('卡片缺少标题、用途或可填写字段。');
    names.add(title);
    return {kind:'模板',title,text:purpose+'\n\n'+fields.map(f => text(f.label)+'：＿＿＿＿\n填写提示：'+text(f.guide)).join('\n\n')};
  });
  const requested = [...message.matchAll(/《([^》]{1,80})》\s*[（(]\s*[A-Za-zＡ-Ｚ]卡/g)].map(m => m[1]);
  for (const title of requested) if (!items.some(i=>i.title.includes(title))) throw Error('缺少老师指定的模板：'+title);
  const count = message.match(/([1-9一二两三四五六七八九])\s*(?:类|张|个|份|种)(?:核心)?(?:卡片|可填写|空白|模板)/);
  if (count && items.length < (Number(count[1]) || '一二三四五六七八九'.indexOf(count[1].replace('两','二'))+1)) throw Error('模板数量少于老师指定的数量。');
  const extras = Array.isArray(data.supplements) ? data.supplements : [];
  if (/建议.{0,12}(?:补充|放入|加入)|(?:补充|添加).{0,12}建议/.test(message) && !extras.some(x=>x?.kind==='建议')) throw Error('本轮缺少建议正文。');
  for (const kind of ['建议','案例']) {
    const match=message.match(new RegExp('([1-9一二两三四五六七八九])(?:项|条|类|个|份|种)(?:课程落地|教学|补充)?'+kind));
    const required=match && (Number(match[1]) || '一二三四五六七八九'.indexOf(match[1].replace('两','二'))+1);
    if (required && new Set(extras.filter(x=>x?.kind===kind).map(x=>text(x.title))).size<required)
      throw Error(kind+'数量少于老师指定的数量。');
  }
  for (const extra of extras) {
    if (!['建议','案例'].includes(extra?.kind) || !text(extra.title) || !text(extra.text)) throw Error('补充素材缺少标题或正文。');
    items.push({kind:extra.kind,title:text(extra.title),text:text(extra.text)});
  }
  return items;
}

function asMaterial(item) {
  const id='prep_generated_'+crypto.createHash('sha256').update(JSON.stringify(item)).digest('hex');
  return {id,fileName:item.title,kind:'其他',tags:['content'],text:item.text,generatedPrepKind:item.kind};
}

module.exports={requestsTemplates,readPacket,asMaterial};

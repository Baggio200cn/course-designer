'use strict';
// Only an explicit rate rejection can be retried as an unaccepted image order.
const RETRYABLE = /\b429\b|too many requests|rate limit|明确未受理.{0,12}限流/i;
function pauseReason(result) {
  const s = String(result?.error || result?.message || result || '');
  if (/quota|余额|券额|额度|billing|insufficient|配额|欠费/i.test(s)) return '可用额度需核对，请检查平台账单后继续';
  if (/短时请求过多|突发保护|request burst/i.test(s)) return '平台启用了短时请求保护，请稍后再试';
  if (/timeout|timed out|超时|ECONN|ETIMEDOUT|断网|network|fetch failed|\b50[0234]\b|暂时不可用|网关|请求中断/i.test(s)) return '请求受理状态不明，请先核对平台订单';
  return '';
}
function freshImageReceipt(response, target, start) {
  const data=response?.data, timestamp=Date.parse(data?.updatedAt);
  return !!(response?.success && data?.imagePath && Number.isFinite(timestamp) && timestamp>=start
    && data.pageId===String(target.id) && Number(data.lessonNumber)===Number(target._lessonNumber));
}
module.exports={RETRYABLE,pauseReason,freshImageReceipt};

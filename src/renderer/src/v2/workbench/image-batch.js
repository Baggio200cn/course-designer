/**
 * image-batch.js — 配图批量的页面端小件（2026-09-27 服务端托管化第二块）
 *
 * ① normalizeBatchImagePage：批量配图时一页送去出图前的提示词归一（封面 / 路线图没有老师自定义就强制重生、
 *    剥掉旧版烘焙的安全后缀、按模板补全）。页面端循环（桌面版）与服务器端运行单（Web 版提交前）用同一份。
 * ② Web 版有任务台时：startServerImageRun 把整批交给服务器（v2:imageBatchRun），watchServerImageRun 盯进度。
 * 单独成文件的原因：V2App 行数阈值只许降不许升（F101）。
 */
import visualReview from '../../../../shared/ppt-visual-review';
import { ensurePptImagePromptForPage, stripBakedImageSafety } from '../stage-helpers';

export function normalizeBatchImagePage(page, { courseName, template, imageQuality }) {
  if (page.visualReview) return visualReview.clearNonAiPrompt(page);
  // 吕老师反馈(2026-06)：封面/路线图仅当老师【没有】实质自定义提示词时才强制重生；老师有自定义(剥离规则后≥12字)则尊重
  const userScene = stripBakedImageSafety(String(page.imagePrompt || '').trim());
  const forceRegenerate = (page.pageType === '封面' || page.pageType === '路线图') && userScene.length < 12;
  const pageForPrompt = forceRegenerate ? { ...page, imagePrompt: '' } : { ...page, imagePrompt: userScene };
  return ensurePptImagePromptForPage(pageForPrompt, {
    courseName: courseName || '课程',
    template,
    imageAspect: page.imageAspect || '16:9',
    imageQuality: page.imageQuality || imageQuality || 'medium',
  });
}

export const isServerImageRun = (api) => typeof window !== 'undefined' && Boolean(window.__YUKE_WEB__) && typeof api?.imageBatchRunStartV2 === 'function' && typeof api?.imageBatchRunStatusV2 === 'function';

/** 提交一批配图。返回 { handled:false } 表示本环境没有任务台（调用方走页面端循环）。 */
export async function startServerImageRun(api, { notebookId, pages = [], templateKey, template, courseName, globalImageStyle, scope, resumeRunId = null }) {
  if (!isServerImageRun(api)) return { handled: false };
  const r = await api.imageBatchRunStartV2({ notebookId, pages, templateKey, template, courseName, globalImageStyle, scope, resumeRunId });
  if (r && r.code === 'NO_SERVER_BATCH') return { handled: false };
  if (!r || !r.success) return { handled: true, error: (r && r.error) || '配图批量没能提交' };
  return { handled: true, runId: r.data.runId, reused: Boolean(r.data.reused), total: Number(r.data.total) || pages.length };
}

/**
 * 盯这门课的配图运行单：在跑时每 3 秒、空闲时每 20 秒看一次。
 * onUpdate(data) 每次都调；onFinish(data) 只在"本页看到它在跑、然后结束"时调一次。返回停止函数。
 */
export function watchServerImageRun(api, notebookId, { onUpdate, onFinish } = {}) {
  if (!isServerImageRun(api) || !notebookId) return () => {};
  let alive = true; let timer = null; let seenLive = false; let lastRunId = 0;
  const tick = async () => {
    let live = false;
    try {
      const st = await api.imageBatchRunStatusV2({ notebookId });
      const d = st && st.success ? st.data : null;
      if (alive && d) {
        live = d.status === 'queued' || d.status === 'running';
        if (d.runId !== lastRunId) { lastRunId = d.runId; if (!live) seenLive = false; }
        if (typeof onUpdate === 'function') onUpdate(d);
        if (live) seenLive = true;
        else if (seenLive) { seenLive = false; if (typeof onFinish === 'function') onFinish(d); }
      }
    } catch (_) { /* 网络抖动：下一轮再看 */ }
    if (alive) timer = setTimeout(tick, live ? 3000 : 20000);
  };
  tick();
  return () => { alive = false; clearTimeout(timer); };
}

/** 结束时给状态栏的一句话 */
export function imageRunSummary(d) {
  const p = (d && d.progress) || {};
  const done = Number(p.doneCount) || 0; const total = Number(p.total) || Number(d && d.total) || 0; const fail = Number(p.failCount) || 0;
  if (d && d.status === 'cancelled') return `⏹ 服务器配图已停止：完成 ${done}/${total} 张（已生成的都已写回课件，可点「继续配图」接着画）`;
  if (d && d.status === 'failed') return `⚠ 服务器配图中途出错：完成 ${done}/${total} 张——${d.error || ''}（可点「继续配图」接着画）`;
  if (fail) return `⚠ 服务器配图完成：${done}/${total} 张成功，${fail} 张失败——稍后点「全部节补缺配图」只重做失败页`;
  return `🎉 服务器配图完成：${done}/${total} 张全部成功，合成图与课程库已更新`;
}

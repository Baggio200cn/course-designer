/**
 * batch-guard.js — 批量守护（2026-09-20 录屏实测立项）
 *
 * 事实：批量（各环节按节批量、课件批量配图）由**页面端**一节节 / 一页页登记任务——配图的提示词归一、
 *   回写页面、Canvas 合成都只能在浏览器里做。页面一停，批量就停：
 *     · 老师关掉页面 → 已登记的单在服务器照跑，没登记的节不会再跑；
 *     · 电脑闲置休眠 → 页面冻结（09-20 实测：补缺 54 张跑到第 24 张，电脑休眠 2 小时，剩 30 张无人登记）。
 *   任务台那句「关掉页面也不会丢」对**单张任务**为真，对**整批**不为真。
 *
 * 这里做三件事（全部失败静默，不影响批量本身）：
 *   ① 屏幕常亮锁（Wake Lock）：批量期间页面在前台时，电脑不因闲置而休眠；切回前台自动重新申请；
 *   ② 关页面 / 刷新前弹浏览器原生提醒；
 *   ③ 把"这批要做哪些"记在本机（localStorage），正常跑完即清；中断后回来，面板据此提示一键续跑。
 */
// 2026-09-27 P0-4：原来一门课只有一个键——讲稿批量、配图批量、别的环节批量互相覆盖，「继续上次批量」可能续错。改为 种类 + 环节 分键。
const KEY = (notebookId, kind = '', stage = '') => `yuke:batch-pending:${notebookId || '_'}:${kind || '_'}:${stage || '_'}`;
const LEGACY_KEY = (notebookId) => `yuke:batch-pending:${notebookId || '_'}`;
const MAX_AGE_MS = 24 * 3600 * 1000;

let active = 0;
let lock = null;

async function acquire() {
  try {
    if (typeof navigator === 'undefined' || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener && lock.addEventListener('release', () => { lock = null; });
  } catch (_) { lock = null; /* 不支持或被拒：退回到只靠提醒与续跑 */ }
}
function release() { try { if (lock) lock.release(); } catch (_) { /* ignore */ } lock = null; }
function onVisible() { if (active > 0 && document.visibilityState === 'visible' && !lock) acquire(); }
function onBeforeUnload(e) { if (active > 0) { e.preventDefault(); e.returnValue = ''; } }

/**
 * 批量开跑时调用；返回 end({ finished })——跑完（含老师主动停止）传 true 清掉续跑记录，异常中断不用管。
 * meta: { notebookId, kind: 'lessons' | 'images', stage?, lessons?: number[], total?: number, label?: string }
 */
export function beginBatch(meta = {}) {
  active += 1;
  if (active === 1) {
    acquire();
    try { document.addEventListener('visibilitychange', onVisible); window.addEventListener('beforeunload', onBeforeUnload); } catch (_) { /* ignore */ }
  }
  try { localStorage.setItem(KEY(meta.notebookId, meta.kind, meta.stage), JSON.stringify({ ...meta, startedAt: Date.now() })); } catch (_) { /* 无痕 / 配额满 */ }
  let ended = false;
  return function end({ finished = true } = {}) {
    if (ended) return; ended = true;
    active = Math.max(0, active - 1);
    if (active === 0) {
      release();
      try { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('beforeunload', onBeforeUnload); } catch (_) { /* ignore */ }
    }
    if (finished) clearPending(meta.notebookId, { kind: meta.kind, stage: meta.stage });
  };
}

/** 上次没跑完的批量（24 小时内）；没有返回 null。kind / stage 给了就按它过滤。 */
export function pendingBatch(notebookId, { kind, stage } = {}) {
  try {
    let raw = localStorage.getItem(KEY(notebookId, kind, stage));
    if (!raw) {   // 旧版单键记录：种类 / 环节对得上才认，认了就搬到新键
      const old = localStorage.getItem(LEGACY_KEY(notebookId));
      const op = old ? JSON.parse(old) : null;
      if (op && (!kind || op.kind === kind) && (!stage || !op.stage || op.stage === stage)) { raw = old; localStorage.setItem(KEY(notebookId, op.kind, op.stage), old); localStorage.removeItem(LEGACY_KEY(notebookId)); }
    }
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || !p.startedAt || Date.now() - p.startedAt > MAX_AGE_MS) { clearPending(notebookId, { kind, stage }); return null; }
    if (kind && p.kind !== kind) return null;
    if (stage && p.stage && p.stage !== stage) return null;
    return p;
  } catch (_) { return null; }
}

export function clearPending(notebookId, { kind = '', stage = '' } = {}) { try { localStorage.removeItem(KEY(notebookId, kind, stage)); localStorage.removeItem(LEGACY_KEY(notebookId)); } catch (_) { /* ignore */ } }

/** 面板上的如实说明（两处共用，避免各写各的） */
export const BATCH_KEEP_OPEN_HINT = '批量进行中请保持本页打开、电脑不要合盖或休眠（系统已自动申请屏幕常亮）。已经开始的节不受影响；万一中断，回到这里点「继续上次批量」，做完的不会重做。';

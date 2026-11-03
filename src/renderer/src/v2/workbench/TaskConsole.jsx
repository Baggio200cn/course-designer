/**
 * TaskConsole.jsx — 底部任务台（批 4 · 2026-09-07）
 *
 * 参考图（老师给的 CodeScroll 界面）底部两个标签：Output 看过程、Fail 看问题。这里照搬：
 *   过程：任务台里的单（单号 / 叫什么 / 到哪一步 / 用时 / 取消）——数据来自 /api/jobs（Web）+ job:update 事件
 *   问题：需重看 / AI 草稿未复核 / 失败的单 —— 点「打开」直接跳到那节那样产物
 *
 * 只在 Web 运行时有单（任务台需要 Postgres 账本）；桌面/JSON 模式只显示"问题"。
 */
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { jobLabel } from './lesson-matrix.js';
import { RUN_CHANNELS, describeRunEvent, runEventLevel } from './run-events-view.js';   // 2026-09-27 运行事件日志「经过」

const BASE = () => (typeof window !== 'undefined' && window.__YUKE_WEB__ && window.__YUKE_WEB__.base) || '';
const isWeb = () => typeof window !== 'undefined' && Boolean(window.__YUKE_WEB__);

// 2026-09-19 全平台队列事实（/api/jobs 顺带回的 queue：排队几张 / 在跑几张 / 是否停摆）。
//   事故：执行服务卡死 3 小时，老师只看到「排队中」干等。useJobs 拉到就存这里，任务台订阅显示——不穿 props。
let lastQueue = null; const queueSubs = new Set();
function publishQueue(q) { lastQueue = q || null; queueSubs.forEach((fn) => { try { fn(lastQueue); } catch (_) { /* ignore */ } }); }
function useQueue() {
  const [q, setQ] = useState(lastQueue);
  useEffect(() => { queueSubs.add(setQ); setQ(lastQueue); return () => { queueSubs.delete(setQ); }; }, []);
  return q;
}

/** 拉本课的单：SSE job:update 到了就刷；有在跑的单每 4 秒刷，否则 20 秒 */
export function useJobs(api, notebookId) {
  const [jobs, setJobs] = useState([]);
  const timer = useRef(null);
  const alive = useRef(true);
  const tick = useCallback(async () => {
    if (!isWeb() || !notebookId) { setJobs([]); return; }
    try {
      const r = await fetch(`${BASE()}/api/jobs?notebookId=${encodeURIComponent(notebookId)}&limit=40`, { credentials: 'include' });
      if (r.status === 401) return;
      const x = await r.json();
      if (!alive.current) return;
      const list = Array.isArray(x && x.jobs) ? x.jobs : [];
      setJobs(list);
      publishQueue(x && x.queue);
      const live = list.some((j) => j.status === 'queued' || j.status === 'running');
      clearTimeout(timer.current);
      timer.current = setTimeout(tick, live ? 4000 : 20000);
    } catch (_) {
      clearTimeout(timer.current);
      timer.current = setTimeout(tick, 10000);
    }
  }, [notebookId]);
  useEffect(() => {
    alive.current = true;
    tick();
    let off = null;
    try { if (api && typeof api.onJobUpdate === 'function') off = api.onJobUpdate(() => { clearTimeout(timer.current); timer.current = setTimeout(tick, 250); }); } catch (_) { /* ignore */ }
    return () => { alive.current = false; clearTimeout(timer.current); if (off) off(); };
  }, [tick, api]);
  const cancel = useCallback(async (id) => {
    if (!isWeb()) return;
    try { await fetch(`${BASE()}/api/jobs/${id}/cancel`, { method: 'POST', credentials: 'include' }); } catch (_) { /* ignore */ }
    tick();
  }, [tick]);
  return { jobs, refresh: tick, cancel };
}

function mmss(ms) { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }

/** 2026-09-27 服务端托管化第三块：一张运行单（目标直达 / 批量）的经过——点开时拉一次，在跑时每 5 秒增量拉 */
function RunEvents({ jobId, live }) {
  const [events, setEvents] = useState([]);
  const [err, setErr] = useState('');
  const seqRef = useRef(0);
  useEffect(() => {
    let alive = true; let t = null; seqRef.current = 0; setEvents([]); setErr('');
    const pull = async () => {
      try {
        const r = await fetch(`${BASE()}/api/runs/${jobId}/events?after=${seqRef.current}`, { credentials: 'include' });
        const x = await r.json();
        if (!alive) return;
        if (x && x.__error) setErr(x.__error);
        const list = Array.isArray(x && x.events) ? x.events : [];
        if (list.length) { seqRef.current = list[list.length - 1].seq; setEvents((prev) => prev.concat(list)); }
      } catch (e) { if (alive) setErr(String(e && e.message || e)); }
      if (alive && live) t = setTimeout(pull, 5000);
    };
    pull();
    return () => { alive = false; clearTimeout(t); };
  }, [jobId, live]);
  return (
    <div className="wb-runev" data-testid="wb-run-events">
      {err ? <div className="wb-runev-row bad">读取经过失败：{err}</div> : null}
      {events.length ? events.map((e) => (
        <div key={e.seq} className={`wb-runev-row ${runEventLevel(e)}`}>
          <span className="wb-runev-t">{e.at ? new Date(e.at).toLocaleTimeString('zh-CN', { hour12: false }) : ''}</span>
          <span>{describeRunEvent(e)}</span>
        </div>
      )) : (!err ? <div className="wb-runev-row">{live ? '刚开始，还没有记录…' : '这张单没有记录经过（早于 2026-09-27 的单不记）'}</div> : null)}
    </div>
  );
}

export default function TaskConsole({ jobs = [], issues = [], onOpen, onCancel, defaultOpen = true }) {
  const [tab, setTab] = useState('jobs');
  const [runOpen, setRunOpen] = useState(0);   // 展开「经过」的那张运行单
  const [open, setOpen] = useState(defaultOpen);
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const live = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  const now = Date.now();
  const shown = jobs.slice(0, 12);
  const queue = useQueue();
  const myQueued = jobs.filter((j) => j.status === 'queued').length;
  const othersQueued = queue ? Math.max(0, (Number(queue.queued) || 0) - myQueued) : 0;
  const stalled = Boolean(queue && queue.stalled);
  const stallMin = queue ? Math.round((Number(queue.oldestQueuedSec) || 0) / 60) : 0;
  return (
    <footer className={`wb-console${open ? '' : ' collapsed'}`} data-testid="wb-console">
      <div className="wb-cbar">
        <button type="button" className={tab === 'jobs' ? 'on' : ''} data-testid="wb-console-jobs" onClick={() => { setTab('jobs'); setOpen(true); }}>过程<span className="wb-badge">{live.length}</span></button>
        <button type="button" className={tab === 'issues' ? 'on' : ''} data-testid="wb-console-issues" onClick={() => { setTab('issues'); setOpen(true); }}>问题<span className={`wb-badge${issues.length ? ' bad' : ''}`}>{issues.length}</span></button>
        <span className="wb-clive" data-testid="wb-console-live">{stalled && myQueued
          ? <span style={{ color: '#F87171' }}>⚠ 执行服务异常：已有 {stallMin} 分钟没有任务完成。你的单不会丢，系统会自动重启执行服务；超过 20 分钟仍未恢复请联系管理员</span>
          : live.length ? <><i /> {live.length} 张单在跑 · 关掉页面也不会丢{myQueued && othersQueued ? ` · 全平台另有 ${othersQueued} 张在排队，按账号轮流执行` : ''}</> : (isWeb() ? '空闲 · 单号从账本读，刷新不丢' : '桌面模式：无任务台')}</span>
        <button type="button" className="wb-ctoggle" data-testid="wb-console-toggle" onClick={() => setOpen((v) => !v)} title="收起/展开">{open ? '▾' : '▴'}</button>
      </div>
      {open ? (
        <div className="wb-cbody">
          {tab === 'jobs' ? (
            shown.length ? shown.map((j) => {
              const prog = j.progress && typeof j.progress === 'object' ? j.progress : null;
              const imageFailures = j.channel === 'v2:imageBatchRun' && j.status === 'done' && Number(prog?.failCount) > 0;
              // 2026-09-08 完成态画满：整节单最后一步「确认 / 质检」把进度写回 1/3，完成后条子只剩三分之一（老师截图）
              const pct = (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') ? 100 : (prog && prog.total ? Math.round((Number(prog.step) || 0) / Number(prog.total) * 100) : (j.status === 'running' ? 35 : 0));
              const step = j.status === 'queued' ? (stalled ? '排队中 · 执行服务异常，等待自动恢复' : (othersQueued ? `排队中 · 全平台 ${Number(queue.queued) || 0} 张在排` : '排队中')) : j.status === 'cancelled' ? '已取消' : j.status === 'failed' ? ('失败 · ' + String(j.error || '').slice(0, 40)) : j.status === 'done' ? (j.result && j.result.success === false ? ('未成功 · ' + String(j.result.error || '').slice(0, 40)) : '完成') : ((prog && (prog.text || prog.current)) || '生成中');
              const t = j.startedAt ? mmss((j.finishedAt ? new Date(j.finishedAt).getTime() : now) - new Date(j.startedAt).getTime()) : '--:--';
              return (
                <React.Fragment key={j.id}>
                <div className={`wb-job ${imageFailures ? 'failed' : j.status}`} data-testid="wb-job">
                  <span className="wb-jid">#{j.id}</span>
                  <span className="wb-jlabel">{jobLabel(j)}</span>
                  <span><span className="wb-jstep" title={imageFailures ? prog?.failed?.[0]?.error : j.error || ''}>{imageFailures ? `配图结束 · ${prog.doneCount || 0}/${prog.total}成功 · ${prog.failCount}失败` : step}</span><span className="wb-jbar"><i style={{ width: `${pct}%` }} /></span></span>
                  <span className="wb-jt">{t}</span>
                  <span>
                    {(j.status === 'queued' || j.status === 'running') && onCancel ? <button type="button" onClick={() => onCancel(j.id)}>取消</button> : null}
                    {RUN_CHANNELS.includes(j.channel) && isWeb() ? <button type="button" data-testid="wb-run-toggle" onClick={() => setRunOpen((v) => (v === j.id ? 0 : j.id))}>{runOpen === j.id ? '收起' : '经过'}</button> : null}
                  </span>
                </div>
                {runOpen === j.id ? <RunEvents jobId={j.id} live={j.status === 'queued' || j.status === 'running'} /> : null}
                </React.Fragment>
              );
            }) : <div className="wb-cempty">还没有任务。点右上角「生成」试试。</div>
          ) : (
            issues.length ? issues.map((it, i) => (
              <div key={i} className="wb-issue" data-testid="wb-issue">
                <span className={`wb-ilv ${it.level || 'warn'}`}>{it.level === 'block' ? '拦住' : '提醒'}{it.lessonNumber ? ` · 第 ${it.lessonNumber} 节` : ''}</span>
                <span>{it.text}</span>
                <span>{onOpen && it.product ? <button type="button" onClick={() => onOpen(it)}>打开 {it.productName || it.product} →</button> : null}</span>
              </div>
            )) : <div className="wb-cempty">没有问题。</div>
          )}
        </div>
      ) : null}
    </footer>
  );
}

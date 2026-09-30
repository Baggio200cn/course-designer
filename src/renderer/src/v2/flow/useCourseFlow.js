/**
 * useCourseFlow.js — 课程会话的前端状态（2026-09-29 课程会话重构 B3）
 *
 * 只读后端：v2:courseFlowGet（带 withEstimate，样章待审时顺带回整课预估）；老师动作一律 v2:courseFlowAct{flowId, rev, action, args}。
 *   · 轮询：有段在跑（flow.activity 非空）3 秒一次；等老师时 30 秒一次；任务台 job:update 推送来了 300ms 内补拉一次。
 *   · 乐观锁：Act 带 rev；后端回 REV_CONFLICT（段刚结束 / 读时自愈都会 rev+1）→ 自动刷新拿新 rev 重试**一次**，并提示老师。
 *   · D2：样章待审时 Get 顺带回 sampleEdits（老师改过的件，后端比快照哈希）；FlowSidePanel「刷新」/ 切页签时调 refresh 重读。
 *   · 停止只经 Act pause（后端只取消本会话段单）；本目录禁止碰页面上那个「取消全部在跑任务」的全局函数（门禁静态断言）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export const POLL_RUNNING_MS = 3000;
export const POLL_IDLE_MS = 30000;

export function useCourseFlow(api, notebookId, { enabled = true } = {}) {
  const [state, setState] = useState({ loading: true, flow: null, allowed: [], liveJobs: [], estimate: null, sampleEdits: null, error: '' });
  const [notice, setNotice] = useState('');
  const [acting, setActing] = useState('');
  const flowRef = useRef(null);
  const timer = useRef(null);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!enabled || !notebookId || typeof api?.courseFlowGetV2 !== 'function') { setState((s) => ({ ...s, loading: false })); return null; }
    try {
      const r = await api.courseFlowGetV2({ notebookId, withEstimate: true });
      if (!alive.current) return null;
      if (r?.success) {
        const d = r.data || {};
        flowRef.current = d.flow || null;
        setState({ loading: false, flow: d.flow || null, allowed: d.allowed || [], liveJobs: d.liveJobs || [], estimate: d.estimate || null, sampleEdits: Array.isArray(d.sampleEdits) ? d.sampleEdits : null, error: '' });
        return d.flow || null;
      }
      setState((s) => ({ ...s, loading: false, error: r?.code === 'NO_SERVER_FLOW' ? '' : (r?.error || '读取课程会话失败') }));
    } catch (e) {
      if (alive.current) setState((s) => ({ ...s, loading: false, error: `读取课程会话失败：${e.message}` }));
    }
    return null;
  }, [api, notebookId, enabled]);

  useEffect(() => {
    alive.current = true;
    flowRef.current = null;
    setState({ loading: Boolean(enabled && notebookId), flow: null, allowed: [], liveJobs: [], estimate: null, sampleEdits: null, error: '' });
    if (!enabled || !notebookId) return () => { alive.current = false; };
    const loop = async () => {
      const f = await refresh();
      if (!alive.current) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(loop, f && f.activity ? POLL_RUNNING_MS : POLL_IDLE_MS);
    };
    loop();
    let off = null;
    try { if (typeof api?.onJobUpdate === 'function') off = api.onJobUpdate(() => { clearTimeout(timer.current); timer.current = setTimeout(loop, 300); }); } catch (_) { /* 桌面版无推送：靠轮询 */ }
    return () => { alive.current = false; clearTimeout(timer.current); if (off) off(); };
  }, [refresh, enabled, notebookId, api]);

  const act = useCallback(async (action, args = {}) => {
    const f = flowRef.current;
    if (!f) return { success: false, error: '这门课还没有课程会话' };
    setActing(action);
    setNotice('');
    try {
      let r = await api.courseFlowActV2({ flowId: f.id, rev: f.rev, action, args });
      if (r && r.code === 'REV_CONFLICT') {
        const fresh = await refresh();
        if (fresh) {
          setNotice('会话刚被后台更新过（一段刚结束或自愈补单），已自动刷新并重试一次。');
          r = await api.courseFlowActV2({ flowId: fresh.id, rev: fresh.rev, action, args });
        }
      }
      if (r?.success && r.data?.flow) {
        flowRef.current = r.data.flow;
        setState((s) => ({ ...s, flow: r.data.flow, allowed: r.data.allowed || s.allowed }));
      }
      await refresh();
      return r || { success: false, error: '无响应' };
    } catch (e) {
      return { success: false, error: e.message };
    } finally {
      if (alive.current) setActing('');
    }
  }, [api, refresh]);

  return { ...state, notice, setNotice, acting, refresh, act };
}

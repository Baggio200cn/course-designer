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

  const owner = useRef(notebookId);
  owner.current = notebookId;
  const serial = useRef(0);
  const sameCourse = flow => flow && Number(flow.notebookId) === Number(owner.current);

  // The action response is committed before any older GET can update the visible stage.
  const acceptServerFlow = useCallback(data => {
    const flow = data?.flow;
    if (!alive.current || !sameCourse(flow)) return false;
    const previous = flowRef.current;
    if (previous && Number(previous.id) === Number(flow.id) && Number(previous.rev) > Number(flow.rev)) return false;
    serial.current++;
    flowRef.current = flow;
    setState(s => ({...s, loading:false, flow, allowed:data.allowed || [], error:''}));
    return true;
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled || !notebookId || Number(owner.current) !== Number(notebookId) || typeof api?.courseFlowGetV2 !== 'function') return null;
    const request = ++serial.current;
    const current = () => alive.current && Number(owner.current) === Number(notebookId) && request === serial.current;
    try {
      const r = await api.courseFlowGetV2({ notebookId, withEstimate: true });
      if (!current()) return sameCourse(flowRef.current) ? flowRef.current : null;
      if (r?.success) {
        const d = r.data || {};
        const previous = flowRef.current;
        if (d.flow && !sameCourse(d.flow)) return null;
        if (d.flow && previous && Number(previous.id) === Number(d.flow.id) && Number(previous.rev) > Number(d.flow.rev)) return previous;
        flowRef.current = d.flow || null;
        setState({ loading: false, flow: d.flow || null, allowed: d.allowed || [], liveJobs: d.liveJobs || [], estimate: d.estimate || null, sampleEdits: Array.isArray(d.sampleEdits) ? d.sampleEdits : null, error: '' });
        return d.flow || null;
      }
      setState((s) => ({ ...s, loading: false, error: r?.code === 'NO_SERVER_FLOW' ? '' : (r?.error || '读取课程会话失败') }));
    } catch (e) {
      if (current()) setState((s) => ({ ...s, loading: false, error: '读取课程会话失败：' + e.message }));
    }
    return null;
  }, [api, notebookId, enabled]);

  useEffect(() => {
    alive.current = true;
    let polling = true;
    if (!sameCourse(flowRef.current)) {
      flowRef.current = null;
      setState({ loading: Boolean(enabled && notebookId), flow: null, allowed: [], liveJobs: [], estimate: null, sampleEdits: null, error: '' });
    }
    const loop = async () => {
      const f = await refresh();
      if (!polling) return;
      clearTimeout(timer.current);
      timer.current = setTimeout(loop, f && f.activity ? POLL_RUNNING_MS : POLL_IDLE_MS);
    };
    let off = null;
    if (enabled && notebookId) {
      loop();
      try { if (typeof api?.onJobUpdate === 'function') off = api.onJobUpdate(() => { clearTimeout(timer.current); timer.current = setTimeout(loop, 300); }); } catch (_) { /* 桌面版无推送：靠轮询 */ }
    }
    return () => { polling = false; alive.current = false; serial.current++; clearTimeout(timer.current); if (off) off(); };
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
      if (r?.success) acceptServerFlow(r.data);
      await refresh();
      return r || { success: false, error: '无响应' };
    } catch (e) {
      return { success: false, error: e.message };
    } finally {
      if (alive.current) setActing('');
    }
  }, [api, refresh, acceptServerFlow]);

  return { ...state, flow:sameCourse(state.flow) ? state.flow : null, notice, setNotice, acting, refresh, act, acceptServerFlow };
}

/**
 * useFlowEntry.js — 课程会话的入口判定（2026-09-29 课程会话重构 B3）
 *
 * V2App 只加一个分支：`flowEntry.view === 'flow'` 时中栏换成 CourseFlowShell；判断逻辑全在这里（F101：V2App 行数只降不升）。
 *   · 试点白名单：不在前端硬编码——启动时问一次 v2:courseFlowGet{pilot:true}，用服务器 flow-pilot.pilotOf 的结论（data.pilot.allowed）。
 *   · 这门课由课程会话托管 = 服务器上有这门课的会话且没放弃（notebook.flowMode='flow' 由 v2:courseFlowOpen 在服务器端写，白名单外回 FLOW_NOT_PILOT）。
 *   · 高级模式 = 视图切换：localStorage yk:flow:<课程>=advanced（try/catch 包裹）；切过去就是原来的 8 环节 / 按节工作台，顶部留一条「回到会话」横幅。
 */
import { useCallback, useEffect, useState } from 'react';
import { useCourseFlow } from './useCourseFlow';
import { readAdvanced, writeAdvanced } from './flow-labels';

export function useFlowEntry({ api, notebookId, notebook }) {
  const [pilot, setPilot] = useState({ allowed: false, reason: '' });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (typeof api?.courseFlowGetV2 !== 'function') return;
        const r = await api.courseFlowGetV2({ pilot: true });
        if (alive && r?.success && r.data?.pilot) setPilot(r.data.pilot);
      } catch (_) { /* 桌面版 / JSON 账本：NO_SERVER_FLOW → 不显示入口 */ }
    })();
    return () => { alive = false; };
  }, [api]);

  const [opened, setOpened] = useState(() => new Set());
  const enabled = Boolean(notebookId) && (typeof api?.getTeacherConversationV2 === 'function' || pilot.allowed || notebook?.flowMode === 'flow' || opened.has(Number(notebookId)));
  const cf = useCourseFlow(api, notebookId, { enabled });

  const [advanced, setAdvancedState] = useState(false);
  useEffect(() => { setAdvancedState(notebookId ? readAdvanced(notebookId) : false); }, [notebookId]);
  const setAdvanced = useCallback((on) => { if (notebookId) writeAdvanced(notebookId, on); setAdvancedState(Boolean(on)); }, [notebookId]);

  const hosted = Boolean(enabled && cf.flow && cf.flow.status !== 'abandoned');
  const view = hosted ? (advanced ? 'advanced' : 'flow') : 'none';

  /** 新开 / 接入课程会话（服务器判白名单；现有课程按产物落到等待态，绝不自动开跑） */
  const open = useCallback(async (id, args = {}) => {
    const r = await api.courseFlowOpenV2({ notebookId: Number(id), args });
    if (r?.success) {
      writeAdvanced(Number(id), false);
      setOpened((prev) => new Set(prev).add(Number(id)));
      if (Number(id) === Number(notebookId)) { setAdvancedState(false); cf.acceptServerFlow(r.data); }
    }
    return r;
  }, [api, notebookId, cf]);

  const enterDesignFromBlueprint = useCallback(async confirmed => {
    if (!confirmed?.id || !confirmed?.version) throw Error('请重新读取已确认蓝图后进入教学设计。');
    const identity = { artifactId:confirmed.id, version:confirmed.version };
    const openedFlow = await open(notebookId, { teacherBlueprint:identity });
    if (!openedFlow?.success) throw Error(openedFlow?.error || '教学设计工作台未打开，请重试。');
    const flow = openedFlow.data.flow;
    if (flow.plan?.blueprintApproval?.version !== confirmed.version) {
      const result = await api.courseFlowActV2({ flowId:flow.id, rev:flow.rev, action:'approveCourseBlueprint',
        args:{...identity, courseDesign:true} });
      if (!result?.success) throw Error(result?.error || '蓝图未交给教学设计，请重试。');
      cf.acceptServerFlow(result.data);
    }
    await cf.refresh();
  }, [api,notebookId,open,cf]);

  return { pilot, view, hosted, flow: cf.flow, cf, advanced, setAdvanced, open, enterDesignFromBlueprint };
}

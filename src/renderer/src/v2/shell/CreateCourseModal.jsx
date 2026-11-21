/**
 * CreateCourseModal.jsx — 新建课程弹窗（2026-09-29 课程会话重构 B3：从 V2App 原样搬出，V2App 行数只降不升 · F101）
 *
 * 行为与搬出前逐项相同：
 *   · 2026-08-08 建课弹窗瘦身（老师拍板：「把新建课程这个模块删除掉，全部在建课空间模块里一起体现」）：
 *     只填课程名 → 创建 → 直接进 ⓪ 教师备课空间；上传 / 学校预设 / 基本信息 / AI 回填都在那里完成。
 *     必填校验从"卡建课"移到"卡进度表生成"——数据在哪一步被用，就在哪一步拦。
 *   · 2026-08-06「打不了字」事故根因：弹窗原来内联在 V2App 组件树里，mask 只有 z-index 1000，
 *     开场屏 / 预览全屏 / 助手浮层（9999 / 9999 / 10000 的全屏 fixed 层）任一残留就整片盖住弹窗。
 *     根治 = ① createPortal 挂到 document.body ② mask 用 .v2-modal-mask（z-index 100000）。
 *     排查：对输入框中心点调 document.elementFromPoint(x, y)，返回的不是 input 本身就说明被盖住了。
 *   · F100（学校端反馈）：慢网络下点"创建"没反应 → 老师连点 → 同名课建了 5 份。ref 守卫拦并发，state 只管按钮文案。
 * B3 新增：课程会话试点账号（白名单结论来自服务器 v2:courseFlowGet → pilot，前端不硬编码）多一个勾选
 *   「用课程会话来做这门课」，默认按网址 ?flow=1 勾上；勾了建完就 v2:courseFlowOpen（服务器再判一次白名单）。
 */
import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Phase-9（驭课 Agent v4.0.0）：新建教学进度表表单——按广州纺校真实样例字段
//   P6 修复（2026-05-18）/ P2（2026-05-17）：删硬编码默认值（H14 反编造铁律）—— 老师自填，AI 不再用模板锚定
//   F4（2026-08-04）：courseMaterials 建课素材池，结构与「课程语境档案」sources[] 对齐
export const NOTEBOOK_FORM = {
  name: '',
  teacher: '',
  school: '',
  department: '',
  semester: '',
  className: '',
  textbook: '',
  totalHours: '',
  hoursPerSession: '',
  minutesPerHour: '',
  description: '',
  softwareTools: '',
  jobTargets: '',
  industryScenarios: '',
  learnerProfile: '',
  courseMaterials: [],
};

const urlWantsFlow = () => { try { return new URLSearchParams(window.location.search).get('flow') === '1'; } catch (_) { return false; } };

export default function CreateCourseModal({ api, open, onClose, onCreated, flowPilot = false, rebuild = false, courses = [] }) {
  const [createForm, setCreateForm] = useState(NOTEBOOK_FORM);
  const [useFlow, setUseFlow] = useState(urlWantsFlow);
  const creatingRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const [sourceId, setSourceId] = useState('');

  const createNotebook = async () => {
    // 2026-08-08 快建：只验课程名。教师/班级/学时等必填校验已移到进度表生成处
    const payload = { ...createForm, name: String(createForm.name || '').trim(),
      ...(rebuild && sourceId ? { rebuildFromId: Number(sourceId) } : {}) };
    if (!payload.name) { window.alert('请填写课程名称'); return; }
    if (creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    let response = null;
    try { response = await api.createNotebook(payload); }
    catch (e) { response = { success: false, error: String(e?.message || e) }; }
    if (!response?.success) {
      creatingRef.current = false;
      setCreating(false);
      window.alert(`创建课程失败：${response?.error || '未知错误'}`);
      return;
    }
    onClose();
    setCreateForm(NOTEBOOK_FORM);
    setSourceId('');
    try { await onCreated(response, { flow: Boolean(!rebuild && flowPilot && useFlow) }); }
    finally { creatingRef.current = false; setCreating(false); }
  };

  if (!open) return null;
  return createPortal((
    <div className="v2-modal-mask v2-modal-mask--top">
      <div className="v2-modal v2-modal--sm">
        <div className="v2-panel-head">
          <h3>{rebuild ? '改造一门已有课程' : '开发一门新课'}</h3>
          <button className="v2-btn v2-btn-xs" onClick={onClose}>关闭</button>
        </div>
        {/* 快建：只填课程名，其余信息进入备课空间后再补（AI 会从你上传的文件回填大半） */}
        {rebuild && <label className="v2-label">从哪里取旧课资料
          <select value={sourceId} onChange={event => {
            const id = event.target.value;
            setSourceId(id);
            const source = courses.find(course => Number(course.id) === Number(id));
            if (source) setCreateForm(current => ({ ...current, name: source.name + '（改造版）' }));
          }}>
            <option value="">进入备课后上传已有资料</option>
            {courses.map(course => <option key={course.id} value={course.id}>{course.name}</option>)}
          </select>
        </label>}
        <label className="v2-label">课程名称</label>
        <input
          autoFocus
          value={createForm.name || ''}
          placeholder="如：服装产品传播（也可以先随便起，进去后能改）"
          onChange={(e) => setCreateForm((prev) => ({ ...prev, name: e.target.value }))}
          onKeyDown={(e) => { if (e.key === 'Enter' && createForm.name?.trim() && !creating) createNotebook(); }}
        />
        <div className="v2-hint" style={{ marginTop: 6 }}>
          创建后直接进入「⓪ 教师备课空间」：把这门课的资料整个文件夹拖进去，
          AI 自动分类打标并回填课程信息，你只补空白。
        </div>
        {flowPilot && !rebuild ? (
          <details><summary>其他制作方式</summary><label className="flow-create-opt" data-testid="flow-create-opt">
            <input type="checkbox" checked={useFlow} onChange={(e) => setUseFlow(e.target.checked)} />
            用「课程会话」来做这门课（试点：开课一次问清 → 蓝图 → 样章 → 验收；随时可切回高级模式）
          </label></details>
        ) : null}
        <div className="v2-inline-actions v2-field-top-gap">
          <button
            className="v2-btn v2-btn-primary"
            onClick={createNotebook}
            disabled={!createForm.name?.trim() || creating}
          >
            {creating ? '⏳ 创建中…（请勿重复点击）' : (flowPilot && useFlow ? '✚ 创建并开始课程会话' : '✚ 创建并进入备课空间')}
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}

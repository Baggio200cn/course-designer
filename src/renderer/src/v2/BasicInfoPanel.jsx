/**
 * BasicInfoPanel — 课程基本信息（2026-08-08 · 建课弹窗瘦身后的落点）
 *
 * 老师拍板：「把新建课程这个模块删除掉，全部在建课空间模块里一起体现」。
 * 原建课弹窗的 学校预设 + 16 个字段 + AI 回填 整体迁到这里，从弹窗变成页面：
 *   · 随时可改（弹窗一关就没了，页面常驻）
 *   · AI 回填结果用页面内面板呈现（弹窗时代用 alert，会冻结渲染进程——已有前科）
 *   · 只填空白，绝不覆盖老师已填的值（H14）
 *
 * 数据直接读写 notebook（api.getNotebookById / api.updateNotebook），
 * 不再经过 createForm——建课时只有课程名，其余都在这里落库。
 */
import React, { useEffect, useState, useCallback } from 'react';
import NumInput from './NumInput';
import SchoolPresetPicker from './SchoolPresetPicker';
import NormPackPicker from './flow/NormPackPicker';   // 2026-09-30 C3：高级模式的选包入口（与开课向导同一组件）

const TEXT_FIELDS = [
  ['name', '课程名称', '如：服装产品传播', true],
  ['teacher', '任课教师', '按你的真实姓名填（不填则 AI 可能编造）', true],
  ['className', '授课班级', '如：23级流行资讯班（不填则 AI 可能编造）', true],
  ['school', '学校简称', '选上方学校预设自动带出，也可手填'],
  ['department', '教学部', '如：服装科 / 信息工程系'],
  ['semester', '学期', '如：2026-2027学年 第一学期'],
  ['textbook', '教材', '如：《时尚传播学》（没有可留空）'],
];
const NUM_FIELDS = [
  ['totalHours', '总学时', '由课标识别 / 手填校对，禁止编造', true],
  ['hoursPerSession', '每次课学时', '如 2，决定进度表生成几次课', true],
  ['minutesPerHour', '每学时分钟数', '40/45/50 常见，按学校标准', true],
];
const AREA_FIELDS = [
  ['description', '课程描述', '本课程定位、内容范围、能力培养目标'],
  ['softwareTools', '使用的具体软件工具', '如：Photoshop / Illustrator / Premiere Pro'],
  ['jobTargets', '目标职业岗位', '如：商品陈列师 / 连锁门店店长'],
  ['industryScenarios', '行业应用场景', '如：门店陈列 / 新媒体运营'],
  ['learnerProfile', '学情说明', '年级、已修课程、认知特征'],
];
// 进度表生成的硬性前置——缺了就在这里亮出来，不等老师跑到进度表才发现
// 2026-09-26 台账 B6：总学时也是进度表硬前置（schedule.service 会拒），原来漏在名单外
const REQUIRED = [['name', '课程名称'], ['teacher', '任课教师'], ['className', '授课班级'],
  ['totalHours', '总学时'], ['hoursPerSession', '每次课学时'], ['minutesPerHour', '每学时分钟数']];
const missingOf = (f) => REQUIRED.filter(([k]) => !String((f || {})[k] || '').trim());
// 保存提示：成功但仍缺必填 → 黄色「已保存 · 还缺 N 项」；失败 → 红
const tipColor = (tip) => (tip.startsWith('✅') ? (tip.includes('⚠') ? '#B45309' : '#047857') : '#B91C1C');

export default function BasicInfoPanel({ api, selectedNotebookId, materials = [] }) {
  const [form, setForm] = useState(null);
  const [savedTip, setSavedTip] = useState('');
  const [filling, setFilling] = useState(false);
  const [fillReport, setFillReport] = useState(null);
  const [chapterCount, setChapterCount] = useState(0);   // 2026-09-26 C1：AI 读到的篇章 / 模块数，用来校「将生成 N 次课」

  const load = useCallback(async () => {
    if (!selectedNotebookId || typeof api?.getNotebookById !== 'function') return;
    const r = await api.getNotebookById(selectedNotebookId);
    if (r?.success && r.data) {
      const nb = r.data;
      const next = {};
      [...TEXT_FIELDS, ...AREA_FIELDS].forEach(([k]) => { next[k] = String(nb[k] || ''); });
      NUM_FIELDS.forEach(([k]) => { next[k] = nb[k] ? String(nb[k]) : ''; });
      setForm(next);
    }
  }, [selectedNotebookId, api]);
  useEffect(() => { load(); }, [load]);

  const save = async (patch) => {
    // 2026-08-10 C5 设防：表单尚未从库里加载完就触发保存（如刚建课/刚切课时点了预设），
    //   {...null, ...patch} 会把整表缩成 3 个字段写回去——静默数据缩水，禁止。
    if (!form) { setSavedTip('⏳ 基本信息还在加载，请稍候 1 秒再操作'); return; }
    const next = { ...(form || {}), ...patch };
    setForm(next);
    setSavedTip('');
    const data = { ...next };
    NUM_FIELDS.forEach(([k]) => { data[k] = Number(next[k]) || 0; });
    const r = await api.updateNotebook(selectedNotebookId, data);
    // 2026-09-26 台账 B6：必填为空时原来照样只说「✅ 已保存」，老师以为齐了，跑到目标直达 / 进度表才被拒
    const m = missingOf(next);
    setSavedTip(r?.success
      ? (m.length ? `✅ 已保存 · ⚠ 还有 ${m.length} 个必填项没填：${m.map(([, l]) => l).join(' / ')}` : '✅ 已保存')
      : ('保存失败：' + (r?.error || '未知')));
  };
  // 输入过程中只更新本地；失焦时落库（每敲一键就写库会拖慢输入）
  const set = (k, v) => { setForm((prev) => ({ ...(prev || {}), [k]: v })); setSavedTip(''); };

  const autofill = async () => {
    const list = Array.isArray(materials) ? materials.filter((m) => String(m?.text || '').trim()) : [];
    if (!list.length) { setFillReport({ error: '素材池是空的——先在上方上传课程文件，AI 才有内容可读。' }); return; }
    setFilling(true);
    setFillReport(null);
    try {
      const r = await api.previewCourseInfoV2({ notebookId: selectedNotebookId, materials: list });
      if (!r?.success) { setFillReport({ error: r?.error || '读取失败' }); return; }
      const incoming = r.data.form || {};
      setChapterCount(Array.isArray(r.data.chapters) ? r.data.chapters.length : 0);
      const applied = [];
      const skipped = [];
      const next = { ...(form || {}) };
      Object.entries(incoming).forEach(([k, v]) => {
        if (!(k in next)) return;
        if (String(next[k] || '').trim()) { skipped.push(k); return; }   // 老师填过的不动（H14）
        next[k] = String(v);
        applied.push(k);
      });
      await save(next);
      setFillReport({
        applied: applied.length,
        skipped: skipped.length,
        unresolved: (r.data.unresolved || []).map((u) => u.askTeacher || u.field).filter(Boolean),
      });
    } catch (error) {
      setFillReport({ error: error?.message || '读取失败，请查看底部任务记录' });
    } finally { setFilling(false); }
  };

  if (!form) return null;
  const missing = missingOf(form);

  return (
    <div className="v2-panel">
      <div className="v2-panel-head">
        <h3>2. 课程基本信息</h3>
        <span className="v2-hint">
          {missing.length
            ? `⚠ 进度表生成还缺：${missing.map(([, label]) => label).join(' / ')}`
            : '✅ 进度表生成所需信息已齐'}
        </span>
      </div>

      {/* 学校规范包（C3）：教学模式 / 课件版式 / 追加规范；学时换算只填空项。选完重读表单，避免旧表单值回写 */}
      <NormPackPicker api={api} notebookId={selectedNotebookId} compact onApplied={() => load()} />

      {/* 学校预设：一次带出 周/次课/学时/分钟 全套换算（刘老师的单位换算规则） */}
      <SchoolPresetPicker
        api={api}
        totalHours={Number(form.totalHours) || 0}
        onApply={(fields, contentKey) => {
          save({
            school: fields.school || form.school,
            hoursPerSession: String(fields.hoursPerSession || ''),
            minutesPerHour: String(fields.minutesPerHour || ''),
          });
          // 预设专属字段（termsPerYear 等）直接落 notebook
          api.updateNotebook(selectedNotebookId, {
            schoolFullName: fields.schoolFullName || '',
            schoolPresetId: fields.schoolPresetId || '',
            termsPerYear: fields.termsPerYear, weeksPerTerm: fields.weeksPerTerm,
            sessionsPerWeek: fields.sessionsPerWeek, contentLevelKey: contentKey || '',
          }).catch(() => {});
        }}
      />

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
        <button className="v2-btn v2-btn-primary v2-btn-xs" onClick={autofill} disabled={filling}>
          {filling ? '⏳ AI 读取中…请在底部「过程」查看进展' : '✨ 让 AI 从上方素材读取并填表'}
        </button>
        <span className="v2-hint" style={{ fontSize: 12 }}>只填空白，不覆盖你已填的；读不到的留空等你补（H14）</span>
        {savedTip ? <span style={{ fontSize: 12, color: tipColor(savedTip) }}>{savedTip}</span> : null}
      </div>

      {fillReport ? (
        <div style={{
          padding: '8px 10px', borderRadius: 6, fontSize: 12, lineHeight: 1.8, marginBottom: 8,
          background: fillReport.error ? '#FEF2F2' : '#EFF6FF',
          border: '1px solid ' + (fillReport.error ? '#FCA5A5' : '#93C5FD'),
          color: fillReport.error ? '#991B1B' : '#1E40AF',
        }}>
          {fillReport.error ? fillReport.error : (
            <>
              已自动填入 {fillReport.applied} 项{fillReport.skipped ? `（${fillReport.skipped} 项你已填过，未覆盖）` : ''}。
              {fillReport.unresolved?.length ? (
                <div style={{ color: '#B45309' }}>素材里没写、需要你手填：{fillReport.unresolved.join('；')}</div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {TEXT_FIELDS.map(([k, label, ph, req]) => (
          <div key={k}>
            <label className="v2-label">{label}{req ? <span style={{ color: '#dc2626' }}> *</span> : null}</label>
            <input value={form[k] || ''} placeholder={ph}
              onChange={(e) => set(k, e.target.value)} onBlur={() => save({})}
              style={req && !String(form[k] || '').trim() ? { borderColor: '#fca5a5', background: '#fef2f2' } : {}} />
          </div>
        ))}
        {NUM_FIELDS.map(([k, label, ph, req]) => (
          <div key={k}>
            <label className="v2-label">{label}{req ? <span style={{ color: '#dc2626' }}> *</span> : null}</label>
            <NumInput value={form[k] || ''} placeholder={ph} allowDecimal={k === 'hoursPerSession'}
              onChange={(v) => set(k, v)} onBlur={() => save({})}
              style={req && !(Number(form[k]) > 0) ? { borderColor: '#fca5a5', background: '#fef2f2' } : {}} />
            {k === 'hoursPerSession' ? (
              <span className="v2-hint" style={{ fontSize: 11 }} onBlur={() => save({})}>
                {Number(form.totalHours) > 0 && Number(form.hoursPerSession) > 0
                  ? (() => {
                    const n = Math.floor(Number(form.totalHours) / Number(form.hoursPerSession));
                    // 2026-09-26 C1：素材有 K 个篇章 / 模块而按当前填写会排 N≠K 次课 → 标黄提醒（AI 把每次课学时填成 1 的事故）
                    if (chapterCount > 0 && n !== chapterCount) {
                      const sug = Number(form.totalHours) / chapterCount;
                      return <span style={{ color: '#B45309' }}>⚠ 将生成 {n} 次课，但素材里有 {chapterCount} 个篇章 / 模块——若每篇一次课，每次课学时应为 {Number.isInteger(sug) ? sug : sug.toFixed(1)}</span>;
                    }
                    return `将生成 ${n} 次课`;
                  })()
                  : ''}
              </span>
            ) : null}
          </div>
        ))}
      </div>
      {/* NumInput 没有 onBlur 透传——数字字段用一个统一"保存"时机：任意文本框失焦 + 下方按钮兜底 */}
      <div style={{ marginTop: 10 }}>
        {AREA_FIELDS.map(([k, label, ph]) => (
          <div key={k} style={{ marginBottom: 8 }}>
            <label className="v2-label">{label}</label>
            <textarea rows={2} value={form[k] || ''} placeholder={ph}
              onChange={(e) => set(k, e.target.value)} onBlur={() => save({})} />
          </div>
        ))}
      </div>
      {/* 2026-08-10 老师反馈#12「点保存没有任何提示」：反馈必须出现在按钮旁边
          （savedTip 原来只显示在面板顶部 AI 按钮那行，离这个按钮十万八千里） */}
      <div className="v2-inline-actions" style={{ alignItems: 'center', gap: 10 }}>
        <button className="v2-btn v2-btn-xs" onClick={() => save({})}>💾 保存基本信息</button>
        {savedTip ? (
          <span style={{ fontSize: 13, fontWeight: 600, color: tipColor(savedTip) }}>
            {savedTip}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * ContextDrawer.jsx — v4.8 三栏归位 · 右栏上下文抽屉（2026-09-06 学校端反馈 4）
 *
 * 收纳原来散在左栏与课程头里的"偶尔看一眼"的东西：课程信息 chips + 编辑上下文、素材池、
 * 课程库下载 / 打开工作区、各环节耗时、教师日志入口。新手默认收起，左栏底部「专家模式」展开。
 *
 * 安全：不再显示服务器绝对路径（F95/F97 同一条线——老师面向的页面不出现 /opt/yuke/data/users/…）。
 * 纯展示；所有回调来自 V2App 现有函数。
 */
import React from 'react';
import LibraryCleanup from './LibraryCleanup';   // 2026-10-04 课程库历史文件清理（老师选方案 A）

function fmtMin(ms) {
  const m = Math.round((Number(ms) || 0) / 60000);
  if (m < 1) return '<1 分钟';
  if (m < 60) return `${m} 分钟`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

export default function ContextDrawer({
  open = false,
  notebook,
  costChip = null,
  onEditCtx,
  resources = [],
  onImport,
  onOpenResource,
  onDeleteResource,
  isWeb = false,
  onDownloadZip,
  onDownloadPack,   // 2026-10-04 交付包 zip
  onOpenWorkspace,
  onWorkbench,
  stageDurations,
  stageTitles = {},
  dt = (v) => String(v || ''),
  sourceModeCtl = null,   // 2026-09-08 来源契约三档：{ mode, set(mode) }
  onClose = null,         // 2026-09-08 老师「不能关闭」：新壳里抽屉盖住了顶栏的开关按钮，抽屉自己要有关闭
}) {
  const [showCleanup, setShowCleanup] = React.useState(false);
  const chips = [];
  if (notebook?.courseCode) chips.push(['📋', notebook.courseCode]);
  if (Number(notebook?.totalHours) > 0) chips.push(['⏱', `${notebook.totalHours} 学时`]);
  if (notebook?.grade) chips.push(['👥', notebook.grade]);
  String(notebook?.softwareTools || '').split(/[,，、\n]+/).filter(Boolean).slice(0, 3).forEach((t) => chips.push(['🖥', t.trim()]));
  String(notebook?.jobTargets || '').split(/[,，、\n]+/).filter(Boolean).slice(0, 2).forEach((t) => chips.push(['💼', t.trim()]));
  const durations = Array.isArray(stageDurations?.stages) ? stageDurations.stages.filter((d) => d && d.stage && Number(d.spanMs) > 0) : [];

  return (
    <aside className={`v48-drawer${open ? ' open' : ''}`} data-testid="v48-drawer" aria-hidden={!open}>
      <div className="v48-drawer-inner">
        {onClose ? <button type="button" className="v2-btn v2-btn-xs" onClick={onClose} data-testid="v48-drawer-close" title="收起右栏" style={{ position: 'sticky', top: 0, float: 'right', zIndex: 1 }}>✕ 收起</button> : null}
        <section className="v48-dsec">
          <h4>课程信息 <button type="button" className="v48-link" onClick={onEditCtx} title="编辑软件工具、目标岗位、封面等">编辑上下文</button></h4>
          <div className="v48-chips">
            {chips.map(([ic, t], i) => <span key={`c-${i}`} className="v2-chip">{ic} {t}</span>)}
            {costChip}
          </div>
          {sourceModeCtl ? (
            <div style={{ marginTop: 8, fontSize: 12, color: '#57534E' }} data-testid="source-mode-ctl">
              素材依据档位：
              <select value={sourceModeCtl.mode || 'balanced'} onChange={(e) => sourceModeCtl.set(e.target.value)} data-testid="source-mode-select" style={{ marginLeft: 6, fontSize: 12 }}>
                <option value="textbook">以教材为本（引用率 ≥80%，缺素材留白）</option>
                <option value="balanced">均衡（≥60%，无据标黄不留白）</option>
                <option value="free">自由发挥（只标黄）</option>
              </select>
              <div style={{ color: '#94A3B8', marginTop: 2 }}>决定讲稿 / 课件"有多少内容必须来自你上传的素材"，以及不达标时是重写、留白还是只标黄。</div>
            </div>
          ) : null}
        </section>

        <section className="v48-dsec">
          <h4>素材池 <button type="button" className="v48-link" onClick={onImport}>导入</button></h4>
          {/* 2026-09-09 老师「一串未命名素材」：配图 / 信息图生成的图片也登记在 resources（tags 含 AI生成），它们是成品不是素材——素材池不列；名字兜底到 name */}
          {(() => { const pool = resources.filter((r) => !(Array.isArray(r && r.tags) && r.tags.includes('AI生成'))); return pool.length ? pool.map((item) => (
            <div key={item.id} className="v48-file">
              <strong title={item.title || item.fileName || item.name || ''}>{item.title || item.fileName || item.name || item.originalName || '未命名素材'}</strong>
              <span>{dt(item.updatedAt || item.createdAt)}</span>
              <span className="v48-file-act">
                <button type="button" className="v2-btn v2-btn-xs" onClick={() => onOpenResource && onOpenResource(item)}>打开</button>
                <button type="button" className="v2-btn v2-btn-xs" onClick={() => onDeleteResource && onDeleteResource(item.id)}>删除</button>
              </span>
            </div>
          )) : <p className="v2-hint">当前还没有素材。备课空间里拖进来的资料会出现在这里。</p>; })()}
        </section>

        <section className="v48-dsec">
          <h4>课程库</h4>
          <p className="v2-hint">各环节「确认」后的成品自动归档到课程库。</p>
          {notebook && notebook.id ? (
            <div style={{ marginBottom: 6 }}>
              <button type="button" className="v2-btn v2-btn-xs" data-testid="library-cleanup-open" onClick={() => setShowCleanup(true)}
                title="列出课程库旧版本与配图废图，确认后移进回收站（7 天内可恢复，到期服务器自动删除）">🧹 清理历史文件</button>
            </div>
          ) : null}
          {showCleanup ? <LibraryCleanup notebookId={notebook.id} onClose={() => setShowCleanup(false)} /> : null}
          {isWeb ? (
            <>
              {/* 2026-10-04 老师：下载 zip 要包含配图、设计、课件、讲稿、测验、作业、微课提示词——交付包（推荐） */}
              {typeof onDownloadPack === 'function' ? (
                <div style={{ marginBottom: 6 }}>
                  <button type="button" className="v2-btn v2-btn-primary v2-btn-xs" onClick={onDownloadPack} data-testid="zip-pack"
                    title="教学设计 + 教学课件 + 课堂讲稿 + 在线测验 + 课后作业 + 微课提示词，外加当前课件各页正在用的配图（按「第N节/P页-标题」命名）；不含课程资料原件、进度表、报告和历次废图">📦 下载交付包 zip（含配图）</button>
                </div>
              ) : null}
              <button type="button" className="v2-btn v2-btn-xs" onClick={() => onDownloadZip('03-教学课件')} data-testid="zip-ppt-only"
                title="只打包课程库里的「03-教学课件」（各节确认时自动归档的 PPT 成品），不含配图原图与其他环节">📦 只下载课件 zip</button>
              {' '}
              {/* 2026-10-04 老师「批量教学设计如何输出」：按环节只打一个子目录（与课件同一个下载函数） */}
              <button type="button" className="v2-btn v2-btn-xs" onClick={() => onDownloadZip('02-教学设计')} data-testid="zip-design-only"
                title="只打包课程库里的「02-教学设计」（各节确认时自动归档的 Word；要最新版先在批量复核点「全部导出」）">📦 只下载教学设计 zip</button>
              {' '}
              <button type="button" className="v2-btn v2-btn-xs" onClick={() => onDownloadZip('04-课堂讲稿')} data-testid="zip-lecture-only"
                title="只打包课程库里的「04-课堂讲稿」（各节确认时自动归档的 Word）">📦 只下载讲稿 zip</button>
              {' '}
              <button type="button" className="v2-btn v2-btn-xs" onClick={() => onDownloadZip()}
                title="把课程库（各环节的成品文件夹 + 配图原图）整包打成 zip 下载到本机——体量大">📦 下载整个课程库 zip</button>
            </>
          ) : (
            <button type="button" className="v2-btn v2-btn-xs" onClick={onOpenWorkspace}>📂 打开工作区文件夹</button>
          )}
        </section>

        <section className="v48-dsec">
          <h4>各环节耗时 <button type="button" className="v48-link" onClick={onWorkbench} title="跨课程统计：所有课程进度概览 + 经验沉淀">📊 教师日志</button></h4>
          {durations.length ? (
            <ul className="v48-dur">
              {durations.map((d) => <li key={d.stage}><span>{stageTitles[d.stage] || d.title || d.stage}</span><b>{d.spanText || fmtMin(d.spanMs)}</b></li>)}
            </ul>
          ) : <p className="v2-hint">环节确认后才有耗时。</p>}
        </section>
      </div>
    </aside>
  );
}

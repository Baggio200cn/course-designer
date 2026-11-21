/**
 * WorkspaceTopbar.jsx — v4.8 三栏归位 · 工作区顶栏（2026-09-06 学校端反馈 4）
 *
 * 顶栏只剩四件事：返回、课名、帮助、设置（+ 右栏开关）。
 *   · 「新建课程」回首页去（工作区里建课是误触源，也是 F100 那 5 张重复卡片的温床）
 *   · 「教师日志」进右栏抽屉
 *   · 「API 配置」改叫「设置」——老师不需要知道什么是 API
 * 沿用 .v2-topbar / .v2-brand / .v2-topbar-actions 既有样式，零新 CSS。
 */
import React from 'react';
import AccountChip from './AccountChip';
import HomeActions from './HomeActions';
export { AccountChip, HomeActions };   // 2026-09-19：当前账号 + 退出登录（此前界面没有退出入口，登过管理员码就回不到登录页）

export default function WorkspaceTopbar({
  logo = null,
  appVer = '',
  build = '',
  commit = '',
  notebook,
  onBack,
  onHelp,
  onSettings,
  drawerOpen = false,
  onToggleDrawer,
}) {
  const meta = [];
  if (Number(notebook?.totalHours) > 0) meta.push(`${notebook.totalHours} 学时`);
  if (notebook?.className || notebook?.grade) meta.push(notebook.className || notebook.grade);
  return (
    <header className="v2-topbar v48-topbar" data-testid="v48-topbar">
      <div className="v2-brand">
        <button type="button" className="yk-back" onClick={onBack} title="返回我的课程首页">← 我的课程</button>
        {logo}
        <h1>驭课 <span className="v2-title-agent">Agent</span> <span className="v2-title-version">{appVer}</span> <span className="yk-build-stamp" title="本次构建时间——用于确认你打开的是不是最新代码">构建 {build}{commit ? ` · ${commit}` : ''}</span></h1>
        {notebook?.name ? (
          <span className="v48-topbar-course" title={notebook.name}>
            <b>{notebook.name}</b>{meta.length ? <small>{meta.join(' · ')}</small> : null}
          </span>
        ) : null}
      </div>
      <div className="v2-topbar-actions">
        <button type="button" className="v2-btn v2-btn-secondary" onClick={onHelp} title="使用指南 / 常见问题">❓ 帮助</button>
        <details>
          <summary>更多</summary>
          <button type="button" className="v2-btn v2-btn-secondary" onClick={onSettings}>模型配置</button>
        </details>
        <button
          type="button"
          className={`v2-btn v2-btn-secondary${drawerOpen ? ' v48-on' : ''}`}
          data-testid="v48-drawer-toggle"
          aria-pressed={drawerOpen}
          onClick={onToggleDrawer}
          title={drawerOpen ? '收起右栏（课程信息 / 素材池 / 课程库）' : '展开右栏（课程信息 / 素材池 / 课程库）'}
        >▤ 课程信息</button>
        <AccountChip />
      </div>
    </header>
  );
}

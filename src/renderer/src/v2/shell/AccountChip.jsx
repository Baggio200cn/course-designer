/**
 * AccountChip.jsx — 当前账号 + 退出登录（2026-09-19 老师反馈）
 *
 * 老师原话：「直接在浏览器上输入链接，直接就进入了管理员的页面，无法进入邀请码页面」。
 * 根因：登录 cookie 保留 30 天，而界面上从来没有"退出登录"的入口——登过一次管理员码，
 *   之后打开地址永远直接进管理员账号，想换成老师 / 演示账号无路可走。
 * 不需要把管理员和邀请码拆成两套账号体系：显示"我现在是谁" + 给一个退出口即可。
 * 仅 Web 版渲染（桌面版没有登录态）。
 */
import React, { useEffect, useState } from 'react';

const IS_WEB = typeof window !== 'undefined' && Boolean(window.__YUKE_WEB__);
const BASE = () => (IS_WEB && window.__YUKE_WEB__.base) || '/yuke';

export default function AccountChip() {
  const [me, setMe] = useState(null);
  useEffect(() => {
    if (!IS_WEB) return undefined;
    let alive = true;
    fetch(`${BASE()}/api/me`, { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (alive && j && j.userId) setMe(j); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!IS_WEB || !me) return null;
  const name = String(me.name || '').trim() || '当前账号';
  const logout = async () => {
    if (!window.confirm(`退出「${name}」，回到邀请码登录页？\n\n正在跑的任务不受影响，重新登录后在任务台接着看。`)) return;
    try { await fetch(`${BASE()}/api/logout`, { method: 'POST', credentials: 'include' }); } catch (_) { /* 清不掉就直接去登录页，用新码登录会覆盖旧登录态 */ }
    window.location.href = `${BASE()}/login.html`;
  };
  return (
    <button type="button" className="v2-btn v2-btn-secondary" data-testid="yk-account-chip" onClick={logout} title={`当前账号：${name} · 点击退出登录，换一个邀请码`}>
      👤 {name} · 退出
    </button>
  );
}

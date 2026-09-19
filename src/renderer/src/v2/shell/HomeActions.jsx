/**
 * HomeActions.jsx — 「我的课程」页右上角按钮组（2026-09-19 从 V2App.HomeView 抽出）
 * 帮助 / API 配置 / 新建课程 / 当前账号·退出。V2App 行数只许降不许升（F101），新增的退出入口放这里。
 */
import React from 'react';
import AccountChip from './AccountChip';

export default function HomeActions({ onHelp, onApi, onCreate }) {
  return (
    <div className="v2-inline-actions">
      <button className="v2-btn v2-btn-secondary" onClick={onHelp} title="使用指南 / API 配置指南 / 常见问题">❓ 帮助</button>
      <button className="v2-btn v2-btn-secondary" onClick={onApi}>API 配置</button>
      <button className="v2-btn v2-btn-primary" onClick={onCreate}>＋ 新建课程</button>
      <AccountChip />
    </div>
  );
}

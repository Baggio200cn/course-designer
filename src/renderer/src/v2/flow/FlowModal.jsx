/**
 * FlowModal.jsx — 课程会话里的弹窗（H16：新增模态框必须 createPortal 到 body，mask 用 .v2-modal-mask）
 * 应用里有 3 个 z-index ≥ 9999 的全屏层（开场屏 / 预览全屏 / 助手浮层），内联弹窗会被整片盖住、点不动——见 shell/CreateCourseModal.jsx 头注释。
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export default function FlowModal({ title, onClose, children, testid = 'flow-modal', wide = false, expandable = false }) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const h = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (expanded) setExpanded(false);
      else onClose?.();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [onClose, expanded]);
  return createPortal((
    <div className="v2-modal-mask flow-modal-mask" data-testid={`${testid}-mask`} onMouseDown={(e) => { if (e.target === e.currentTarget && onClose) onClose(); }}>
      <div className={`v2-modal flow-modal${wide ? ' flow-modal--wide' : ''}${expandable ? ' flow-modal--expandable' : ''}${expanded ? ' flow-modal--expanded' : ''}`} role="dialog" aria-modal="true" aria-label={title} data-testid={testid}>
        <div className="v2-panel-head">
          <h3>{title}</h3>
          {expandable && <button type="button" className="v2-btn v2-btn-xs" aria-pressed={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? '退出全屏' : '全屏'}</button>}
          {onClose ? <button type="button" className="v2-btn v2-btn-xs" data-testid={`${testid}-close`} onClick={onClose}>关闭</button> : null}
        </div>
        {children}
      </div>
    </div>
  ), document.body);
}

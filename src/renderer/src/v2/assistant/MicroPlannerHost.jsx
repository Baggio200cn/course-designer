import React, { useEffect, useRef, useState } from 'react';
import { westie } from './WorkflowRole';
import './micro-planner.css';

export default function MicroPlannerHost({ notebookId, lessonNumber, courseName, stage, onApplied }) {
  const popup = useRef(null), token = useRef(''), current = useRef(null), apply = useRef(onApplied);
  const [error, setError] = useState('');
  current.current = { notebookId, lessonNumber, courseName, stage };
  apply.current = onApplied;
  const post = () => { if (popup.current && !popup.current.closed) popup.current.postMessage({ type: 'yuke:planner-context', token: token.current, context: current.current }, window.location.origin); };
  useEffect(() => {
    const receive = event => {
      if (event.origin !== window.location.origin || event.source !== popup.current || event.data?.token !== token.current) return;
      if (event.data.type === 'yuke:planner-ready') post();
      if (event.data.type === 'yuke:planner-applied' && Number(event.data.notebookId) === Number(current.current.notebookId)) apply.current?.();
    };
    window.addEventListener('message', receive);
    window.addEventListener('yuke:open-micro-planner', open);
    const timer = setInterval(post, 1500);
    return () => { window.removeEventListener('message', receive); window.removeEventListener('yuke:open-micro-planner', open); clearInterval(timer); };
  }, []);
  useEffect(post, [notebookId, lessonNumber, courseName, stage]);
  const open = () => {
    if (popup.current && !popup.current.closed) { popup.current.focus(); post(); return; }
    token.current = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
    const url = new URL(window.location.href);
    url.search = ''; url.hash = ''; url.searchParams.set('microPlanner', token.current);
    popup.current = window.open(url.href, 'yuke-micro-planner', 'popup,width=780,height=880');
    setError(popup.current ? '' : '浏览器拦截了策划窗口，请允许本网站弹出窗口后重试。');
  };
  if (!notebookId) return null;
  return <div className="mp-launcher">
    {error && <p role="alert">{error}</p>}
    <button type="button" onClick={open} data-testid="micro-planner-open" title="打开独立窗口，随当前课程与课次同步">
      <img src={westie} alt="" /><span>JOJO 微课策划<span className="mp-launcher-sub">讨论口播与分镜 ↗</span></span>
    </button>
  </div>;
}

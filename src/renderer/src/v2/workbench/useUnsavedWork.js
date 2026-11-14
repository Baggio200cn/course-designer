import { useCallback, useEffect, useRef } from 'react';

// Protect only local edits and in-flight writes; ordinary navigation stays one click.
export default function useUnsavedWork({ dirty, busy, leaveGuard }) {
  const current = useRef({ dirty, busy });
  current.current = { dirty, busy };
  const canLeave = useCallback(() => {
    if (current.current.busy) {
      window.alert('正在保存，请等待结果后再离开。');
      return false;
    }
    return !current.current.dirty || window.confirm('还有未保存的填写内容。离开会丢弃这些内容，确定离开吗？');
  }, []);
  useEffect(() => {
    if (leaveGuard) leaveGuard.current = canLeave;
    const beforeUnload = e => {
      if (!current.current.dirty && !current.current.busy) return;
      e.preventDefault(); e.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      if (leaveGuard?.current === canLeave) leaveGuard.current = null;
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [canLeave, leaveGuard]);
  return canLeave;
}

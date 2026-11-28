import React, {useRef, useState} from 'react';

export default function SavedPptActions({api, notebookId, lesson, confirmed, busy, onConfirmed}) {
  const inFlight = useRef(false);
  const [pending,setPending] = useState('');
  const [notice,setNotice] = useState('');
  const [download,setDownload] = useState(null);
  async function run(action) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(action);
    setNotice(action === 'confirm' ? `正在确认第 ${lesson} 节课件…` : `正在生成第 ${lesson} 节 PPTX…`);
    setDownload(null);
    try {
      const request = {notebookId, savedLessonNumber:lesson};
      const response = action === 'confirm' ? await api.confirmPptStageV2(request) : await api.exportCoursePpt(request);
      if (!response?.success) throw Error(response?.error || '服务器未返回成功结果，请重试。');
      if (action === 'confirm') {
        setNotice(`第 ${lesson} 节课件已确认。`);
        try { await onConfirmed?.(); }
        catch { setNotice(`第 ${lesson} 节课件已确认。页面状态暂未刷新，请重新打开查看。`); }
      } else if (response.data?.filePath) {
        const path = response.data.filePath;
        const name = path.split(/[\\/]/).pop();
        if (window.__YUKE_WEB__) {
          setDownload({url:`${window.__YUKE_WEB__.base}/files?p=${encodeURIComponent(path)}&dl=1`,name});
          setNotice(`已生成「${name}」。若浏览器未开始下载，请点击下载文件。`);
        } else setNotice(`课件已保存至 ${path}`);
      } else if (response.cancelled || response.data?.cancelled) setNotice('已取消导出。');
      else throw Error('未收到 PPTX 文件，请重试导出。');
    } catch (error) {setNotice(`${action === 'confirm' ? '确认' : '导出'}未完成：${error.message || error}`);}
    finally {inFlight.current=false;setPending('');}
  }
  const done = confirmed;
  return <>
    <button type="button" onClick={() => run('confirm')} disabled={busy || !!pending || done}>{done?'课件已确认':'确认课件'}</button>
    <button type="button" onClick={() => run('export')} disabled={busy || !!pending}>导出PPTX 课件</button>
    <span role="status" aria-live="polite">{notice}</span>
    {download && <a href={download.url} download={download.name}>下载 PPTX 文件</a>}
  </>;
}

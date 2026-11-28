import React, {useEffect, useRef, useState} from 'react';

export default function SavedPptActions({api, notebookId, lesson, confirmed, busy, onConfirmed, onReview, reviewRevision}) {
  const inFlight = useRef(false);
  const [pending,setPending] = useState('');
  const [notice,setNotice] = useState('');
  const [download,setDownload] = useState(null);
  const [reviews,setReviews] = useState([]);
  useEffect(()=>{
    let active = true;
    async function read() {
      try {
        const response = await api.pendingPptPageReviews({notebookId,lessonNumber:lesson});
        if (!response?.success) throw Error(response?.error || '未读取到本节的配图审阅记录。');
        if (active) setReviews(response.data.pendingPages);
      } catch (error) { if (active) setNotice(error.message); }
    }
    read();
    return ()=>{active=false;};
  },[api,notebookId,lesson,reviewRevision]);
  async function run(action, currentVersion=false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(action);
    setNotice(action === 'confirm' ? `正在确认第 ${lesson} 节课件…` : `正在生成第 ${lesson} 节 PPTX…`);
    setDownload(null);
    try {
      const request = {notebookId, savedLessonNumber:lesson, ...(currentVersion?{exportCurrentVersion:true}:{})};
      const response = action === 'confirm' ? await api.confirmPptStageV2(request) : await api.exportCoursePpt(request);
      if (response?.code==='PPT_REVIEW_PENDING') setReviews(response.pendingPages);
      if (!response?.success) throw Error(response?.error || '服务器未返回成功结果，请重试。');
      if (action === 'confirm') {
        setReviews([]);
        setNotice(`第 ${lesson} 节课件已确认，已生成的配图已保存到课件。`);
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
  const done = confirmed && !reviews.length;
  return <>
    {reviews.length>0 && <div aria-label="本节待审配图">
      <b>有 {reviews.length} 页配图修改待确认</b>
      <p>点击「确认课件」会一并采用本节已生成的新图。也可以先查看或调整。</p>
      {reviews.map(p=><button type="button" key={p.id} onClick={()=>onReview?.(p)}>审阅 P{p.pageNumber} · {p.title}（{p.state}）</button>)}
    </div>}
    <button type="button" onClick={() => run('confirm')} disabled={busy || !!pending || done}>{done?'课件已确认':'确认课件'}</button>
    <button type="button" onClick={() => run('export',reviews.length>0)} disabled={busy || !!pending}>{reviews.length?'仅导出当前已采用版本':'导出PPTX 课件'}</button>
    <span role="status" aria-live="polite">{notice}</span>
    {download && <a href={download.url} download={download.name}>下载 PPTX 文件</a>}
  </>;
}

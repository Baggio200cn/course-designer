// 2026-10-04 老师：课程库下载 zip 要包含配图、教学设计、教学课件、课堂讲稿（不含配图）、在线测验、课后作业、微课提示词。
//   先问服务器体量（/api/export/pack-info，与下载同一份清单 src/server/export-pack.js），老师确认后再下载 /api/export/pack。
export async function downloadPackZip({ notebook, base }) {
  const nb = notebook || {};
  if (!nb.id || !String(nb.name || '').trim()) { window.alert('未找到课程'); return; }
  const rel = 'documents/驭课课程/' + String(nb.name).trim();
  const q = `rel=${encodeURIComponent(rel)}&nb=${encodeURIComponent(nb.id)}`;
  let tip = '';
  try {
    const r = await fetch(`${base}/api/export/pack-info?${q}`, { credentials: 'include' });
    const j = await r.json();
    if (r.ok && j.files >= 0) {
      if (!j.files) { window.alert('课程库里还没有可打包的成品——先在各环节点「确认」，或在批量复核里点「全部导出」。'); return; }
      const mb = j.bytes / 1048576;
      const size = mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.max(1, Math.ceil(mb)) + ' MB';
      tip = `交付包共 ${j.files} 个文件、约 ${size}：\n· ${(j.dirs || []).join('、') || '（还没有环节成品）'}\n· 配图 ${j.images || 0} 张（当前课件各页正在用的图，按「第N节/P页-标题」命名）`
        + (j.missingImages ? `\n· 另有 ${j.missingImages} 页的图文件找不到，没打进去` : '') + '\n\n开始下载？';
    }
  } catch (_) { tip = '开始下载交付包 zip？（体量预告获取失败，下载仍可进行）'; }
  if (!window.confirm(tip || '开始下载交付包 zip？')) return;
  try { window.open(`${base}/api/export/pack?${q}&name=${encodeURIComponent(nb.name + '-交付包')}`, '_blank', 'noopener'); } catch (_) { /* ignore */ }
}

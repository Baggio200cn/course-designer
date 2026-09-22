# -*- coding: utf-8 -*-
"""render_assets.py — 领导版 PPT 的素材渲染：pptx → 每页 PNG（PowerPoint COM）、docx → PDF → PNG（Word COM + PyMuPDF）
用法：python render_assets.py <输出目录> <文件…>"""
import sys, os, subprocess
import fitz

out = os.path.normpath(os.path.abspath(sys.argv[1])); os.makedirs(out, exist_ok=True)
files = sys.argv[2:]
import win32com.client as w32
ppt = None; word = None
for f in files:
    f = os.path.abspath(f); base = os.path.splitext(os.path.basename(f))[0].replace(' ', '')[:30]
    ext = os.path.splitext(f)[1].lower()
    try:
        if ext == '.pptx':
            if ppt is None: ppt = w32.Dispatch('PowerPoint.Application')
            pres = ppt.Presentations.Open(os.path.normpath(f), False, False, False)   # 只读打开时 SaveAs 会被拒；路径必须是反斜杠
            pdf = os.path.normpath(os.path.join(out, base + '.pdf')); pres.SaveAs(pdf, 32); pres.Close()   # 32 = ppSaveAsPDF；Export(PNG) 对中文路径会报错
            pd = fitz.open(pdf); d = os.path.join(out, base); os.makedirs(d, exist_ok=True)
            for i, page in enumerate(pd):
                page.get_pixmap(dpi=144).save(os.path.join(d, '%02d.png' % (i + 1)))
            print('✓ %s：%d 页 → %s' % (base, len(pd), d)); pd.close()
        elif ext == '.docx':
            if word is None: word = w32.Dispatch('Word.Application'); word.Visible = False
            doc = word.Documents.Open(f, ReadOnly=True)
            pdf = os.path.join(out, base + '.pdf'); doc.ExportAsFixedFormat(pdf, 17); doc.Close(False)
            pd = fitz.open(pdf); d = os.path.join(out, base); os.makedirs(d, exist_ok=True)
            for i, page in enumerate(pd):
                page.get_pixmap(dpi=150).save(os.path.join(d, '%02d.png' % (i + 1)))
            print('✓ %s：%d 页 → %s' % (base, len(pd), d)); pd.close()
    except Exception as e:
        print('✗ %s：%s' % (base, str(e)[:200]))
if ppt: ppt.Quit()
if word: word.Quit()

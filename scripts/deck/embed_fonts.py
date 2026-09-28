# -*- coding: utf-8 -*-
"""embed_fonts.py — 用本机 PowerPoint 另存一份「内嵌字体」的 pptx（别的电脑没装得意黑也能正常显示）
用法：python embed_fonts.py <输入.pptx> <输出.pptx>
路径必须 normpath（反斜杠），且不能以只读方式打开，否则 SaveAs 会被拒（2026-09-22 领导版 PPT 踩过）。"""
import os, sys
import win32com.client as w32

src, dst = (os.path.normpath(os.path.abspath(p)) for p in sys.argv[1:3])
app = w32.Dispatch('PowerPoint.Application')
pres = app.Presentations.Open(src, False, False, False)   # ReadOnly=False, Untitled=False, WithWindow=False
try:
    pres.SaveAs(dst, 24, -1)   # 24 = ppSaveAsOpenXMLPresentation；-1 = 内嵌 TrueType 字体
finally:
    pres.Close()
    if app.Presentations.Count == 0: app.Quit()
print('已内嵌字体：' + dst, round(os.path.getsize(dst) / 1e6, 1), 'MB')

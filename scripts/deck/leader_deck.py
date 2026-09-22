# -*- coding: utf-8 -*-
"""
leader_deck.py — 领导版汇报 PPT 生成器（2026-09-22，老师拍板：不放费用、可提 MoMA 算力与 token 消耗；嵌入第 00 集视频；删"实测与打磨"页）
视觉：暖米白底 #F5F1EA · 墨 #1A1A1A · 橙 #E4622A · 像素风标识 · 虚线 · 等宽小标签（参考老师给的样图）
字体：标题 得意黑 / 正文 微软雅黑 / 英文数字 Space Grotesk / 标签 JetBrains Mono（生成后用 PowerPoint 内嵌）
用法：python leader_deck.py <素材根> <输出.pptx> [only=1,6]
"""
import sys, os, io, glob, json
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn
from lxml import etree
from PIL import Image, ImageDraw

BG, INK, ORANGE, GREY, LINE, PALE = RGBColor(0xF5, 0xF1, 0xEA), RGBColor(0x1A, 0x1A, 0x1A), RGBColor(0xE4, 0x62, 0x2A), RGBColor(0x6B, 0x66, 0x5E), RGBColor(0xC9, 0xC2, 0xB6), RGBColor(0xEC, 0xE6, 0xDC)
F_TITLE, F_BODY, F_EN, F_MONO = '得意黑', '微软雅黑', 'Space Grotesk', 'JetBrains Mono'
W, H = Inches(13.333), Inches(7.5)
ASSETS = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'leader.pptx'
ONLY = set(int(x) for x in sys.argv[3].split(',')) if len(sys.argv) > 3 else None
TMP = os.path.join(ASSETS, '_tmp'); os.makedirs(TMP, exist_ok=True)


def A(*p): return os.path.join(ASSETS, *p)


# ─── 像素风标识（圆 + 箭头，青色改成橙色，黑描边）────────────────────────────────
def pixel_mark(path, size=520, color=(0xE4, 0x62, 0x2A)):
    g = 26; s = size // g
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    cx, cy, r = 10, 13, 7
    cells = set()
    for y in range(g):
        for x in range(g):
            dd = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            if abs(dd - r) < 0.75: cells.add((x, y))
    for k in range(9): cells.add((14 + k, 11 - k))          # 箭杆
    for k in range(4): cells.add((22, 2 + k)); cells.add((18 + k, 2))   # 箭头两翼
    cells |= {(cx, cy), (cx + 1, cy), (cx, cy + 1), (cx + 1, cy + 1)}   # 圆心
    for (x, y) in cells:
        d.rectangle([x * s, y * s, (x + 1) * s - 1, (y + 1) * s - 1], fill=color + (255,))
    # 黑色外描边（像素风）
    out = Image.new('RGBA', im.size, (0, 0, 0, 0)); od = ImageDraw.Draw(out)
    for (x, y) in cells:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if (nx, ny) not in cells: od.rectangle([nx * s, ny * s, (nx + 1) * s - 1, (ny + 1) * s - 1], fill=(0x1A, 0x1A, 0x1A, 255))
    out.alpha_composite(im); out.save(path); return path


# ─── 基础绘制 ──────────────────────────────────────────────────────────────────
def font(run, name, size, color=INK, bold=False):
    run.font.name = name; run.font.size = Pt(size); run.font.bold = bold; run.font.color.rgb = color
    rpr = run._r.get_or_add_rPr()
    for tag in ('a:latin', 'a:ea', 'a:cs'):
        el = rpr.find(qn(tag))
        if el is None: el = etree.SubElement(rpr, qn(tag))
        el.set('typeface', name)


def text(slide, x, y, w, h, s, name=F_BODY, size=18, color=INK, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, spacing=1.15, runs=None):
    tb = slide.shapes.add_textbox(x, y, w, h); tf = tb.text_frame; tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0; tf.vertical_anchor = anchor
    lines = s if isinstance(s, list) else [s]
    for i, ln in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph(); p.alignment = align; p.line_spacing = spacing
        if isinstance(ln, list):   # 混排：[(文字, 字体, 颜色, 粗), …]
            for (t, fn, col, b) in ln:
                r = p.add_run(); r.text = t; font(r, fn, size, col, b)
        else:
            r = p.add_run(); r.text = ln; font(r, name, size, color, bold)
    return tb


def label(slide, x, y, s, color=ORANGE, size=11):
    return text(slide, x, y, Inches(8), Inches(0.3), s.upper(), F_MONO, size, color, True)


def rect(slide, x, y, w, h, fill=None, line=None, lw=1.0, dash=False, radius=None):
    sh = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE, x, y, w, h)
    if radius: sh.adjustments[0] = radius
    if fill is None: sh.fill.background()
    else: sh.fill.solid(); sh.fill.fore_color.rgb = fill
    if line is None: sh.line.fill.background()
    else:
        sh.line.color.rgb = line; sh.line.width = Pt(lw)
        if dash: sh.line.dash_style = 4
    sh.shadow.inherit = False
    return sh


def dline(slide, x1, y1, x2, y2, color=INK, lw=1.0, dash=True):
    c = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, x1, y1, x2, y2)
    c.line.color.rgb = color; c.line.width = Pt(lw)
    if dash: c.line.dash_style = 4
    return c


def pic(slide, path, x, y, w=None, h=None, shadow=True, border=True):
    p = slide.shapes.add_picture(path, x, y, w, h)
    if border:
        ln = p.line; ln.color.rgb = INK; ln.width = Pt(1.25)
    if shadow:
        sppr = p._element.spPr
        ef = etree.SubElement(sppr, qn('a:effectLst'))
        sh = etree.SubElement(ef, qn('a:outerShdw'), dist='76200', dir='5400000', blurRad='152400', algn='t', rotWithShape='0')
        clr = etree.SubElement(sh, qn('a:srgbClr'), val='1A1A1A'); etree.SubElement(clr, qn('a:alpha'), val='28000')
    return p


def deco(slide):
    """角落装饰：十字、小圆、虚线段（参考图的点缀）"""
    for (x, y) in ((Inches(0.3), Inches(0.25)), (Inches(12.85), Inches(6.95))):
        text(slide, x, y, Inches(0.3), Inches(0.3), '+', F_MONO, 14, GREY)
    for (x, y) in ((Inches(12.5), Inches(0.35)), (Inches(0.4), Inches(7.05))):
        dot = slide.shapes.add_shape(MSO_SHAPE.OVAL, x, y, Inches(0.09), Inches(0.09)); dot.fill.background(); dot.line.color.rgb = GREY; dot.line.width = Pt(1); dot.shadow.inherit = False
    dline(slide, Inches(0.75), Inches(0.37), Inches(1.55), Inches(0.37), GREY, 0.75)
    dline(slide, Inches(11.4), Inches(7.08), Inches(12.2), Inches(7.08), GREY, 0.75)


def header(slide, kicker, title, no=None, title_size=40):
    label(slide, Inches(0.8), Inches(0.55), kicker)
    text(slide, Inches(0.8), Inches(0.85), Inches(11.7), Inches(1.1), title, F_TITLE, title_size, INK, False, spacing=1.05)
    if no: text(slide, Inches(11.3), Inches(6.85), Inches(1.3), Inches(0.3), '%02d / 14' % no, F_MONO, 10, GREY, align=PP_ALIGN.RIGHT)
    deco(slide)


def footer_mark(slide):
    slide.shapes.add_picture(A('_tmp', 'mark.png'), Inches(0.8), Inches(6.82), Inches(0.36), Inches(0.36))
    text(slide, Inches(1.25), Inches(6.86), Inches(4), Inches(0.3), [[('驭课 ', F_TITLE, INK, False), ('Agent', F_EN, ORANGE, True)]], size=13)


def new_slide(prs, no):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    bg = s.background; bg.fill.solid(); bg.fill.fore_color.rgb = BG
    return s


def img_or_blank(path, w, h):
    """素材缺失时用浅色占位（不让脚本挂）"""
    if path and os.path.exists(path): return path
    ph = os.path.join(TMP, 'blank_%dx%d.png' % (w, h)); Image.new('RGB', (w, h), (0xEC, 0xE6, 0xDC)).save(ph); return ph


# ─── 各页 ────────────────────────────────────────────────────────────────────
def s01_cover(prs):
    s = new_slide(prs, 1); deco(s)
    label(s, Inches(5.2), Inches(1.15), '✺  职业院校 · 课程材料生产线', size=13)
    s.shapes.add_picture(A('_tmp', 'mark.png'), Inches(1.0), Inches(2.6), Inches(2.3), Inches(2.3))
    text(s, Inches(3.7), Inches(2.05), Inches(9), Inches(1.5), '驭课', F_TITLE, 110, INK, spacing=1.0)
    text(s, Inches(3.7), Inches(3.45), Inches(9), Inches(1.5), 'Agent', F_EN, 110, ORANGE, True, spacing=1.0)
    text(s, Inches(3.75), Inches(5.05), Inches(9), Inches(0.9), [[('课程标准和教材放进去，八道工序走一遍，', F_BODY, INK, False)], [('出来的是一整套 ', F_BODY, INK, False), ('互相咬合、每句能指回原文', F_BODY, ORANGE, True), (' 的教学材料。', F_BODY, INK, False)]], size=20, spacing=1.3)
    rect(s, Inches(3.75), Inches(6.2), Inches(3.3), Inches(0.5), None, INK, 1.25, radius=0.35)
    text(s, Inches(3.75), Inches(6.2), Inches(3.3), Inches(0.5), '给课程开发负责人的 15 分钟', F_MONO, 12, INK, True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
    dline(s, Inches(7.4), Inches(6.45), Inches(9.2), Inches(6.45))
    text(s, Inches(9.3), Inches(6.3), Inches(3.5), Inches(0.35), 'v4.8 · 2026.09', F_MONO, 11, GREY)


def s06_ppt_show(prs):
    s = new_slide(prs, 6)
    header(s, '成品 ① · 教学课件', '配图画的是这门课自己的东西', 6)
    text(s, Inches(0.8), Inches(1.75), Inches(11), Inches(0.5), [[('分镜稿、场记板、四宫格立绘、剪辑时间线——每页配图只从', F_BODY, GREY, False), ('本课视觉世界', F_BODY, ORANGE, True), ('里取材', F_BODY, GREY, False)]], size=14)
    pages = [A('manju', '第01次课-剧本节拍拆解与分镜工程表编制（含往届案例赏析）', '01.png'), A('manju', '第01次课-剧本节拍拆解与分镜工程表编制（含往届案例赏析）', '04.png'), A('manju', '第01次课-剧本节拍拆解与分镜工程表编制（含往届案例赏析）', '05.png'),
             A('manju', '第02次课-美学基调规划与角色资产封装', '05.png'), A('manju', '第02次课-美学基调规划与角色资产封装', '06.png'), A('manju', '第05次课-帧插值仿真与运镜动势控制', '05.png')]
    cw, ch, gap = Inches(3.75), Inches(2.11), Inches(0.22)
    x0, y0 = Inches(0.8), Inches(2.35)
    for i, p in enumerate(pages):
        r, c = divmod(i, 3)
        pic(s, img_or_blank(p, 1920, 1080), x0 + c * (cw + gap), y0 + r * (ch + gap), cw, ch)
    text(s, Inches(3.2), Inches(6.9), Inches(8.0), Inches(0.3), '《现代都市漫剧创作与数字视听全流程实训》 · 6 节 77 页 · 配图 65 张 · 全部由老师确认', F_MONO, 10, GREY, align=PP_ALIGN.RIGHT)
    footer_mark(s)


BUILDERS = {1: s01_cover, 6: s06_ppt_show}


def main():
    prs = Presentation(); prs.slide_width, prs.slide_height = W, H
    pixel_mark(A('_tmp', 'mark.png'))
    for no in sorted(BUILDERS):
        if ONLY and no not in ONLY: continue
        BUILDERS[no](prs)
    prs.save(OUT); print('已写：' + OUT)


if __name__ == '__main__':
    main()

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


# 追加到 leader_deck.py 的其余页面（由 patch 脚本插到 BUILDERS 之前）

def crop(src, box, name):
    """裁一块截图（去掉录屏字幕条等），返回临时文件"""
    out = os.path.join(TMP, name)
    if os.path.exists(src): Image.open(src).crop(box).save(out); return out
    return img_or_blank(None, box[2] - box[0], box[3] - box[1])


def card(slide, x, y, w, h, title, body, num=None, accent=False):
    rect(slide, x, y, w, h, PALE if accent else None, INK if accent else LINE, 1.0, radius=0.06)
    if num is not None: text(slide, x + Inches(0.3), y + Inches(0.25), Inches(1.2), Inches(0.5), num, F_EN, 30, ORANGE, True)
    text(slide, x + Inches(0.3), y + (Inches(0.85) if num is not None else Inches(0.3)), w - Inches(0.6), Inches(0.5), title, F_TITLE, 22, INK)
    text(slide, x + Inches(0.3), y + (Inches(1.4) if num is not None else Inches(0.85)), w - Inches(0.6), h - Inches(1.5), body, F_BODY, 14, GREY, spacing=1.35)


def s02_problem(prs):
    s = new_slide(prs, 2); header(s, '第一幕 · 一个真问题', '缺的从来不是内容，是把内容变成"成套材料"的时间', 2, 36)
    text(s, Inches(0.8), Inches(1.85), Inches(11.5), Inches(0.8), '一门课要交：进度表 · 教学设计 · 课件 · 讲稿 · 测验 · 作业 · 微课 · 实施报告。评估检查要的是成套，不是"有一些"。老师教材熟、案例有，缺的是那几十个小时，和让八套材料互相对得上的心力。', F_BODY, 15, GREY, spacing=1.4)
    cols = [('自己做', '一门课几十小时起。最耗神的是让八套材料互相对齐：课件讲的知识点测验考到没有？讲稿里的数字出处在哪？'),
            ('外包建课', '费用高；做出来的不懂你的专业、不带你的案例；后续修改还要再找人。'),
            ('通用 AI 工具', '能生成单件，但教案是教案、课件是课件，彼此没有关系，也无从核对真假。')]
    cw = Inches(3.75); x0 = Inches(0.8)
    for i, (t, b) in enumerate(cols):
        card(s, x0 + i * (cw + Inches(0.22)), Inches(2.95), cw, Inches(3.4), t, b, '0%d' % (i + 1))
    dline(s, Inches(0.8), Inches(6.6), Inches(12.5), Inches(6.6), LINE, 0.75)
    text(s, Inches(0.8), Inches(6.68), Inches(11), Inches(0.4), '三条路都没有回答同一个问题：谁来保证八套材料是一套？', F_TITLE, 16, ORANGE)
    footer_mark(s)


def s03_what(prs):
    s = new_slide(prs, 3); header(s, '第二幕 · 它是什么', '一条生产线：八道工序，每一道由你签字放行', 3, 36)
    text(s, Inches(0.8), Inches(1.85), Inches(11.5), Inches(0.5), [[('它不是', F_BODY, INK, True), ('装满现成课程的资源库，也不是能写教案的通用 AI 助手。', F_BODY, GREY, False), ('它是', F_BODY, INK, True), ('课程材料生产线——解决"怎么做出来"，且每一步的责任主体是老师。', F_BODY, GREY, False)]], size=14)
    steps = ['备课资料', '教学进度表', '教学设计', '教学课件', '课堂讲稿', '测验作业', '微课方案', '实施报告']
    n = len(steps); bw, bh = Inches(1.28), Inches(0.9); gap = Emu(int((Inches(11.7) - n * bw) / (n - 1))); y = Inches(3.2)   # 坐标必须是整数 EMU，浮点会让 PowerPoint 拒开
    for i, st in enumerate(steps):
        x = Emu(int(Inches(0.8) + i * (bw + gap)))
        rect(s, x, y, bw, bh, PALE if i in (0, 3) else None, INK, 1.25, radius=0.12)
        text(s, x, y, bw, bh, [[('%d' % (i + 1), F_EN, ORANGE, True)], [(st, F_TITLE, INK, False)]], size=13, align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE, spacing=1.05)
        if i < n - 1: dline(s, x + bw, Emu(int(y + bh / 2)), x + bw + gap, Emu(int(y + bh / 2)), INK, 1.0)
        text(s, x - Inches(0.1), y + bh + Inches(0.12), bw + Inches(0.2), Inches(0.5), '你签字', F_MONO, 9, ORANGE, True, PP_ALIGN.CENTER)
    y2 = Inches(4.75)
    for i, (t, b) in enumerate([('下游只吃上游确认过的', '进度表定节次 → 设计定知识点 → 课件按知识点出页 → 讲稿按课件页展开 → 测验按课件和讲稿出题。'),
                                ('每句关键话指回原文', '用到你上传素材的地方标〔来源：文件名·第N段〕；没有依据的数字标黄提醒核对；最严一档"没有依据就留白"。'),
                                ('机器不替你确认', '每道工序：生成 → 机器确定性质检 → AI 先修一轮 → 老师批。AI 产物默认"待确认"，不会自动变成成品。')]):
        x = Inches(0.8) + i * Inches(3.97)
        text(s, x, y2, Inches(3.75), Inches(0.4), t, F_TITLE, 18, INK)
        text(s, x, y2 + Inches(0.45), Inches(3.75), Inches(1.5), b, F_BODY, 13, GREY, spacing=1.35)
    footer_mark(s)


def s04_numbers(prs):
    s = new_slide(prs, 4); header(s, '第三幕 · 一门课跑下来', '老师投入约 3 小时，机器跑约 1.5 小时', 4)
    text(s, Inches(0.8), Inches(1.8), Inches(11.5), Inches(0.4), '《现代都市漫剧创作与数字视听全流程实训》实测 · 12 学时 · 6 节 · 25 级导演班', F_MONO, 11, GREY)
    rows = [('备课资料 · 提取语境档案', '10–15 分钟', '约 3 分钟'), ('教学进度表', '5–10 分钟', '约 1 分钟'), ('课件参考 + 取材锚点（一次性）', '约 10 分钟', '—'),
            ('教学设计 × 6 节', '20–30 分钟', '约 8 分钟'), ('教学课件 × 6 节 + 配图 65 张', '35–45 分钟', '约 40 分钟'), ('课堂讲稿 × 6 节', '25–35 分钟', '约 11 分钟'),
            ('测验 + 作业', '15–20 分钟', '约 5 分钟'), ('微课方案 + 实施报告', '约 25 分钟', '约 7 分钟')]
    x0, y0, rh = Inches(0.8), Inches(2.3), Inches(0.42)
    cw = [Inches(4.6), Inches(1.9), Inches(1.9)]
    for j, h in enumerate(['环节', '你投入（必须在场）', '机器跑（可关页面）']):
        text(s, x0 + sum(cw[:j], Emu(0)), y0, cw[j], Inches(0.35), h, F_MONO, 10, ORANGE, True)
    dline(s, x0, y0 + Inches(0.36), x0 + sum(cw, Emu(0)), y0 + Inches(0.36), INK, 1.0, False)
    for i, (a, b, c) in enumerate(rows):
        y = y0 + Inches(0.45) + i * rh
        text(s, x0, y, cw[0], rh, a, F_BODY, 13, INK); text(s, x0 + cw[0], y, cw[1], rh, b, F_EN, 13, INK); text(s, x0 + cw[0] + cw[1], y, cw[2], rh, c, F_EN, 13, GREY)
        dline(s, x0, y + rh - Emu(20000), x0 + sum(cw, Emu(0)), y + rh - Emu(20000), LINE, 0.5, False)
    y = y0 + Inches(0.45) + len(rows) * rh + Inches(0.05)
    text(s, x0, y, cw[0], rh, '合计', F_TITLE, 15, INK); text(s, x0 + cw[0], y, cw[1], rh, '约 3 小时', F_EN, 15, ORANGE, True); text(s, x0 + cw[0] + cw[1], y, cw[2], rh, '约 1.5 小时', F_EN, 15, ORANGE, True)
    # 右侧：三张大数字卡 + 算力说明
    rx = Inches(9.5)
    for i, (num, cap) in enumerate([('3h', '你真正守在电脑前的时间\n几乎全花在"看和改"上'), ('1.5h', '机器跑的时间可以\n和你的复核错开'), ('153 万', 'tokens · 本课累计 AI 消耗\n（含录制期重跑）')]):
        y = Inches(2.3) + i * Inches(1.45)
        text(s, rx, y, Inches(3.3), Inches(0.7), num, F_EN, 40, ORANGE, True)
        text(s, rx, y + Inches(0.72), Inches(3.3), Inches(0.7), cap, F_BODY, 12, GREY, spacing=1.3)
    rect(s, rx, Inches(6.55), Inches(3.3), Inches(0.5), PALE, None, radius=0.2)
    text(s, rx + Inches(0.15), Inches(6.55), Inches(3.1), Inches(0.5), '算力与 token 由中国移动 MoMA 支撑', F_MONO, 10, INK, True, anchor=MSO_ANCHOR.MIDDLE)
    text(s, Inches(0.8), Inches(6.55), Inches(8.4), Inches(0.5), '前提：素材齐全；不含推倒重来；第一次用会更慢，第二门课明显加快。', F_BODY, 11, GREY, anchor=MSO_ANCHOR.MIDDLE)
    footer_mark(s)


def s05_workbench(prs):
    s = new_slide(prs, 5); header(s, '工作台', '按"一节课"组织：哪节课还差什么，一眼看清', 5)
    shot = img_or_blank(A('shots', 'workbench.png'), 1920, 1080)
    pic(s, shot, Inches(0.8), Inches(1.85), Inches(8.1), Inches(4.56))
    notes = [('左栏一行＝一次课', '六个圆点＝六样材料：设计、课件、讲稿、测验、作业、微课。绿＝已确认，橙＝待你看，灰＝还没做。'),
             ('课程页签', '整门课共用的四样（备课资料、进度表、课件参考、实施报告）单独放，不和节次混在一起。'),
             ('底部任务台', '每张生成任务一行，进度、排队、失败都在这里；「问题」页签列出需要你处理的事。')]
    for i, (t, b) in enumerate(notes):
        y = Inches(1.9) + i * Inches(1.55)
        text(s, Inches(9.25), y, Inches(3.6), Inches(0.4), t, F_TITLE, 17, INK)
        text(s, Inches(9.25), y + Inches(0.42), Inches(3.6), Inches(1.1), b, F_BODY, 12, GREY, spacing=1.35)
    text(s, Inches(0.8), Inches(6.6), Inches(11), Inches(0.4), '一线老师是一节一节备课的，不是"先写完全班的教案再写全班的课件"——界面按老师真实的思考方式来。', F_BODY, 12, GREY)
    footer_mark(s)


def s07_outputs2(prs):
    s = new_slide(prs, 7); header(s, '成品 ② · 讲稿 / 测验 / 作业', '每句关键的话都能指回原文', 7)
    src = crop(A('shots', 'lecture-source.png'), (372, 318, 1878, 800), 'lec-crop.png')
    pic(s, src, Inches(0.8), Inches(1.85), Inches(7.6), Inches(2.43))
    rect(s, Inches(5.95), Inches(2.6), Inches(1.4), Inches(0.28), None, ORANGE, 2.0)
    text(s, Inches(0.8), Inches(4.35), Inches(7.6), Inches(0.6), [[('讲稿按课件逐页展开，老师对学生说话的口气。', F_BODY, GREY, False), ('〔来源：01-课程大纲与教案.md·第32段〕', F_MONO, ORANGE, True), ('＝这句话出自你上传的素材。没有依据的数字标〔⚠无据·请核对〕。', F_BODY, GREY, False)]], size=12, spacing=1.35)
    quiz = img_or_blank(A('shots', 'quiz.png'), 1920, 1080)
    pic(s, quiz, Inches(8.7), Inches(1.85), Inches(4.15), Inches(2.33))
    text(s, Inches(8.7), Inches(4.25), Inches(4.15), Inches(0.7), '在线测验导出为课堂互动网页：学生先答，空格显示答案与解析。每题标来源页与难度。', F_BODY, 12, GREY, spacing=1.35)
    hw = img_or_blank(A('shots', 'homework.png'), 1920, 1080)
    pic(s, crop(hw, (350, 250, 1900, 870), 'hw-crop.png'), Inches(0.8), Inches(5.05), Inches(4.4), Inches(1.76))
    text(s, Inches(5.4), Inches(5.1), Inches(7.4), Inches(1.6), [[('作业', F_TITLE, INK, False)], [('只在进度表标了作业的那次课生成；学生版 / 教师版（含参考答案与评分要点）两份 Word。', F_BODY, GREY, False)], [('测验', F_TITLE, INK, False)], [('按老师确认过的知识点清单出题，系统能告诉你哪个知识点没讲到、没考到。', F_BODY, GREY, False)]], size=12, spacing=1.35)
    footer_mark(s)


def s08_outputs3(prs):
    s = new_slide(prs, 8); header(s, '成品 ③ · 进度表 / 知识点 / 实施报告', '下游只吃上游确认过的东西', 8)
    pic(s, img_or_blank(A('aieng', 'AIEngineeringSkillsMap-教学进度表', '01.png'), 1240, 1754), Inches(0.8), Inches(1.85), Inches(3.35), Inches(4.74))
    pic(s, crop(img_or_blank(A('shots', 'kp.png'), 1920, 1080), (372, 250, 1878, 1000), 'kp-crop.png'), Inches(4.4), Inches(1.85), Inches(4.4), Inches(2.19))
    pic(s, img_or_blank(A('aieng', 'AIEngineeringSkillsMap-教学实施报告', '01.png'), 1240, 1754), Inches(9.05), Inches(1.85), Inches(3.35), Inches(4.74))
    text(s, Inches(0.8), Inches(6.65), Inches(3.35), Inches(0.5), '教学进度表（Word）', F_MONO, 10, GREY)
    text(s, Inches(4.4), Inches(4.15), Inches(4.4), Inches(2.4), [[('知识点清单 · 覆盖矩阵', F_TITLE, INK, False)], [('从已确认的教学设计里抽知识点，老师删 / 接受 / 确认后注入后续所有环节。覆盖矩阵逐条对账：讲了没考、考了没讲，一目了然。', F_BODY, GREY, False)]], size=12, spacing=1.35)
    text(s, Inches(9.05), Inches(6.65), Inches(3.35), Inches(0.5), '教学实施报告（系统汇编数字锁定）', F_MONO, 10, GREY)
    footer_mark(s)


def s09_diff(prs):
    s = new_slide(prs, 9); header(s, '第四幕 · 区别在哪里', '它和"能写教案的 AI"不是一回事', 9)
    rows = [('① 材料之间有没有关系', '教案是教案，课件是课件，对不对得上靠你自己核。', '下游只吃上游已确认的东西；系统直接告诉你哪个知识点没讲到、没考到。'),
            ('② 能不能核对真假', '生成的内容无法验证，只能通读凭经验判断。', '〔来源：文件名·第N段〕；无依据的数字标黄；最严一档"没有依据就留白，不编"。'),
            ('③ 材料是谁的', '通用资源，你往自己的课上套。', '吃的是你上传的课标、教材、案例；连每页配图画什么都限定在这门课的世界里。'),
            ('④ 谁签字', 'AI 直接产出成品，用不用你自己看着办。', '生成 → 机器质检 → AI 先修 → 老师批。AI 产物默认待确认，机器不替人签字。')]
    x0, y0 = Inches(0.8), Inches(1.95); cw = [Inches(2.6), Inches(4.3), Inches(4.8)]; rh = Inches(1.05)
    for j, h in enumerate(['', '常见做法', '驭课']):
        text(s, x0 + sum(cw[:j], Emu(0)) + Inches(0.15), y0, cw[j], Inches(0.35), h, F_MONO, 11, ORANGE if j == 2 else GREY, True)
    rect(s, x0 + cw[0] + cw[1], y0 + Inches(0.35), cw[2], rh * 4 + Inches(0.1), PALE, None, radius=0.03)
    for i, (t, a, b) in enumerate(rows):
        y = y0 + Inches(0.45) + i * rh
        text(s, x0, y, cw[0], rh, t, F_TITLE, 16, INK, anchor=MSO_ANCHOR.MIDDLE)
        text(s, x0 + cw[0] + Inches(0.15), y, cw[1] - Inches(0.3), rh, a, F_BODY, 12, GREY, spacing=1.3, anchor=MSO_ANCHOR.MIDDLE)
        text(s, x0 + cw[0] + cw[1] + Inches(0.15), y, cw[2] - Inches(0.3), rh, b, F_BODY, 12, INK, spacing=1.3, anchor=MSO_ANCHOR.MIDDLE)
        if i < 3: dline(s, x0, y + rh, x0 + sum(cw, Emu(0)), y + rh, LINE, 0.5, False)
    text(s, Inches(0.8), Inches(6.6), Inches(11.5), Inches(0.5), '第 ④ 条在评估检查的场合尤其重要：材料上署的是老师的名字，每一份都必须由老师过目确认。', F_BODY, 12, GREY)
    footer_mark(s)


def s10_video(prs):
    s = new_slide(prs, 10); header(s, '视频 · 三分钟看懂', '一门课的全套材料是怎么做出来的', 10)
    poster = img_or_blank(A('cover00.png'), 1920, 1080)
    vw, vh = Inches(9.6), Inches(5.4); vx, vy = Inches(1.87), Inches(1.75)
    if os.path.exists(A('ep00.mp4')) and not os.environ.get('DECK_NO_VIDEO'):
        mv = s.shapes.add_movie(A('ep00.mp4'), vx, vy, vw, vh, poster_frame_image=poster, mime_type='video/mp4')
    else:
        pic(s, poster, vx, vy, vw, vh)
        text(s, vx, vy + vh + Inches(0.1), vw, Inches(0.4), 'B 站合集「驭课 Agent 使用教程」第 00 集（轻量版未内嵌视频）', F_MONO, 10, GREY, align=PP_ALIGN.CENTER)
    footer_mark(s)


def s11_queue(prs):
    s = new_slide(prs, 11); header(s, '第五幕 · 为什么不会跑丢', '像医院挂号：拿了号，你就可以离开大厅', 11)
    pairs = [('挂号拿到号码，不用守在窗口前', '点「生成」就登记成一张单，不用守着页面'), ('大厅的叫号屏随时能看到到几号了', '底部任务台，每张单的进度都在上面'),
             ('出去买瓶水回来，你的号还在', '已开始的任务在服务器上照跑；批量时保持页面打开，中断了回来一键续跑'), ('医生临时换班，你不用重新挂号', '执行的机器出问题，另一台接手，不会重复收费')]
    for i, (a, b) in enumerate(pairs):
        y = Inches(1.95) + i * Inches(0.78)
        text(s, Inches(0.8), y, Inches(3.4), Inches(0.7), a, F_BODY, 12, GREY, anchor=MSO_ANCHOR.MIDDLE)
        text(s, Inches(4.25), y, Inches(0.4), Inches(0.7), '→', F_EN, 16, ORANGE, True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
        text(s, Inches(4.7), y, Inches(3.5), Inches(0.7), b, F_BODY, 12, INK, anchor=MSO_ANCHOR.MIDDLE)
        dline(s, Inches(0.8), y + Inches(0.74), Inches(8.2), y + Inches(0.74), LINE, 0.5, False)
    pic(s, crop(img_or_blank(A('shots', 'resume.png'), 1920, 1080), (330, 380, 1920, 1080), 'resume-crop.png'), Inches(8.55), Inches(1.95), Inches(4.3), Inches(1.89))
    rect(s, Inches(8.62), Inches(2.1), Inches(3.3), Inches(0.24), None, ORANGE, 2.0)
    text(s, Inches(8.55), Inches(3.95), Inches(4.3), Inches(1.0), [[('批量中断后回来：橙色横幅一键续跑，做完的不重做；', F_BODY, GREY, False), ('底部任务台每张单从账本读，刷新不丢。', F_BODY, GREY, False)]], size=11, spacing=1.35)
    text(s, Inches(0.8), Inches(5.35), Inches(12), Inches(0.5), '对老师的实际意义：批量生成 6 节课件的那半小时，你可以去上课。', F_TITLE, 20, INK)
    text(s, Inches(0.8), Inches(5.9), Inches(12), Inches(0.8), '如实说一句：AI 调用本身需要时间——一节课件约 6 分钟、65 页配图约 25 分钟，这个时间不会消失；能消失的是"卡住、被中断、重启后全部重来"。', F_BODY, 12, GREY, spacing=1.35)
    footer_mark(s)


def s12_cases(prs):
    s = new_slide(prs, 12); header(s, '第六幕 · 两个极端', '一头是艺术实训，一头是技术课程', 12)
    pic(s, img_or_blank(A('manju', '第02次课-美学基调规划与角色资产封装', '05.png'), 1920, 1080), Inches(0.8), Inches(1.85), Inches(5.9), Inches(3.32))
    pic(s, img_or_blank(A('aieng', '第01次课-模型基础与不确定性管理', '04.png'), 1920, 1080), Inches(6.95), Inches(1.85), Inches(5.9), Inches(3.32))
    text(s, Inches(0.8), Inches(5.3), Inches(5.9), Inches(1.4), [[('案例一 · 现代都市漫剧创作与数字视听全流程实训', F_TITLE, INK, False)], [('12 学时 · 6 节 · 导演班。视觉素材极丰富，最怕配图"画得不像这门课"——每门课一份取材锚点库，配图只从本课世界取材。', F_BODY, GREY, False)]], size=12, spacing=1.35)
    text(s, Inches(6.95), Inches(5.3), Inches(5.9), Inches(1.4), [[('案例二 · AI Engineering Skills Map', F_TITLE, INK, False)], [('8 学时 · 4 节 · 软件工程专业。知识点密、逻辑链长，最怕"讲了没考、考了没讲"——知识点覆盖矩阵逐条对账，实施报告数字可追溯。', F_BODY, GREY, False)]], size=12, spacing=1.35)
    text(s, Inches(0.8), Inches(6.72), Inches(12), Inches(0.4), '同一套工序两类专业都能走完——因为工序约束的是材料之间的关系，不是某个学科的内容。', F_BODY, 12, ORANGE, True)
    footer_mark(s)


def s13_responsibility(prs):
    s = new_slide(prs, 13); header(s, '第七幕 · 谁来负责', '材料署谁的名，就由谁签字', 13)
    items = [('责任主体是老师', '所有 AI 生成内容默认"待确认"，不会自动成为成品。系统标出它能查到的问题，是否放行由老师决定。'),
             ('数据是隔离的', '每位老师的课程、素材与成品互相隔离，只有本人能看到；上传的教材只用于本人的课程生成。'),
             ('成品在你手上', '每个环节确认后自动归档，可整包下载到本机（Word / PPTX / HTML），不依赖平台在线才能用。'),
             ('出问题能退回去', '上游材料改了，下游会被标成"需重看"，不会让你拿着过期材料交差。')]
    for i, (t, b) in enumerate(items):
        x = Inches(0.8) + (i % 2) * Inches(6.05); y = Inches(1.95) + (i // 2) * Inches(1.5)
        text(s, x, y, Inches(5.8), Inches(0.4), t, F_TITLE, 18, INK); text(s, x, y + Inches(0.42), Inches(5.8), Inches(1.0), b, F_BODY, 12, GREY, spacing=1.35)
    rect(s, Inches(0.8), Inches(5.05), Inches(12.05), Inches(1.75), PALE, None, radius=0.04)
    text(s, Inches(1.1), Inches(5.2), Inches(11.5), Inches(0.4), '它做不到什么（如实说）', F_MONO, 11, ORANGE, True)
    text(s, Inches(1.1), Inches(5.55), Inches(11.5), Inches(1.2), [[('它不判断教学水平。', F_BODY, INK, True), ('机器能查字数、结构、知识点覆盖、有没有占位话术；"这节课讲得好不好"它判断不了。', F_BODY, GREY, False)],
                                                                    [('它不生成视频成片。', F_BODY, INK, True), ('微课环节产出脚本、分镜与提示词，成片到即梦 / 可灵等平台完成。', F_BODY, GREY, False)],
                                                                    [('它不替你编数据。', F_BODY, INK, True), ('实施报告里没填的实施数据如实标"待补"，不会自动填一个好看的数字。', F_BODY, GREY, False)]], size=12, spacing=1.4)
    footer_mark(s)


def s14_school(prs):
    s = new_slide(prs, 14); header(s, '学校怎么用', '两种交付方式，一个四周试点', 14)
    card(s, Inches(0.8), Inches(1.95), Inches(5.85), Inches(2.9), '方式一 · 订阅共享平台', '部署在中国移动 MoMA 云上，算力与 token 由 MoMA 支撑。学校开户后按专业群 / 学院配额，老师凭邀请码登录，当天可用。适合先试点、按需扩。', '01', True)
    card(s, Inches(6.95), Inches(1.95), Inches(5.85), Inches(2.9), '方式二 · 独立部署', '部署到学校自己的云或本地服务器，数据不出校。同一套系统、同一套工序；服务器与运维按学校情况另议。适合有数据合规要求的学校。', '02')
    text(s, Inches(0.8), Inches(5.1), Inches(12), Inches(0.4), '建议的试点：一个专业群 · 6–8 位老师 · 4 周', F_TITLE, 20, INK)
    steps = [('第 1 周', '开户、培训（看 10 集教程即可）、每人选一门课传素材'), ('第 2–3 周', '各自跑完全流程，平台侧盯任务与质量'), ('第 4 周', '成品评审：拿实施报告与知识点覆盖矩阵说话')]
    for i, (t, b) in enumerate(steps):
        x = Inches(0.8) + i * Inches(4.05)
        text(s, x, Inches(5.6), Inches(3.8), Inches(0.35), t, F_MONO, 11, ORANGE, True); text(s, x, Inches(5.92), Inches(3.8), Inches(0.9), b, F_BODY, 12, GREY, spacing=1.35)
    footer_mark(s)


BUILDERS = {1: s01_cover, 2: s02_problem, 3: s03_what, 4: s04_numbers, 5: s05_workbench, 6: s06_ppt_show, 7: s07_outputs2, 8: s08_outputs3, 9: s09_diff, 10: s10_video, 11: s11_queue, 12: s12_cases, 13: s13_responsibility, 14: s14_school}


def main():
    prs = Presentation(); prs.slide_width, prs.slide_height = W, H
    pixel_mark(A('_tmp', 'mark.png'))
    for no in sorted(BUILDERS):
        if ONLY and no not in ONLY: continue
        BUILDERS[no](prs)
    prs.save(OUT); print('已写：' + OUT)


if __name__ == '__main__':
    main()

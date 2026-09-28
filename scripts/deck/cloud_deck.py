# -*- coding: utf-8 -*-
"""
cloud_deck.py — 驭课「云端托管版」讲解 PPT 生成器（2026-09-28，老师拍板：新做 PPT，与 HTML 讲解页同结构同视觉，都嵌同一条 3D 讲解视频；提 MoMA 不写钱）
结构与 HTML 讲解页（reports/讲解稿-2026-09-28/index.html）一一对应：封面 · 视频 · 8 节 · 边界 · 结尾，内容单一来源 = CONTENT 表。
视觉：纸 #F4EFE6 · 墨 #1F1E1B · 珊瑚 #D97757 · 沙 #E3DACC · 蓝 #6A9BCC · 绿 #788C5D；封面 / 视频 / 结尾用深底 #141413 接视频。
字体：标题 得意黑（族名 Smiley Sans Oblique） / 正文 微软雅黑 / 标签 JetBrains Mono（生成后用 PowerPoint 内嵌，见 embed_fonts）。
用法：python cloud_deck.py <讲解稿目录> <输出.pptx>        环境变量 DECK_NO_VIDEO=1 出不嵌视频的轻量版
"""
import sys, os, json
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.oxml.ns import qn
from lxml import etree

ROOT = sys.argv[1] if len(sys.argv) > 1 else '.'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'cloud.pptx'
def A(*p): return os.path.join(ROOT, *p)

PAPER, INK, CORAL, SAND, BLUE, GREEN, DARK, MUTED, LINE, WHITE = (RGBColor.from_string(x) for x in ('F4EFE6', '1F1E1B', 'D97757', 'E3DACC', '6A9BCC', '788C5D', '141413', '6F675C', 'D8D0C2', 'FAF9F5'))
def _has_smiley():   # 只认系统字体目录：用户级 AppData 在 Claude 里是影子目录（MSIX 双世界），真 PowerPoint 看不见，写了会静默回退
    import glob
    return bool(glob.glob(os.path.join(os.environ.get('WINDIR', r'C:\Windows'), 'Fonts', 'SmileySans*')))
# 标题字体：得意黑（PowerPoint 只认英文族名 Smiley Sans Oblique）；系统没装就用系统自带、可内嵌的 HarmonyOS Sans SC 粗体（Noto Sans SC 是可变字体，内嵌不稳）；DECK_TITLE_FONT 可强制指定
F_TITLE, F_BODY, F_MONO = os.environ.get('DECK_TITLE_FONT') or ('Smiley Sans Oblique' if _has_smiley() else 'HarmonyOS Sans SC'), '微软雅黑', 'JetBrains Mono'
TITLE_BOLD = F_TITLE == 'HarmonyOS Sans SC'   # 得意黑本身就是粗斜体，不再加粗
W, H = Inches(13.333), Inches(7.5)
CONTENT = json.load(open(A('content.json'), encoding='utf-8'))   # 与 HTML 共用的唯一内容源
TOTAL = 3 + len(CONTENT['sections']) + 1


def E(x): return Emu(int(x))   # 坐标一律整数 EMU（浮点会让 PowerPoint 拒开）


def font(run, name, size, color=INK, bold=False):
    bold = bold or (name == F_TITLE and TITLE_BOLD)
    run.font.name = name; run.font.size = Pt(size); run.font.bold = bold; run.font.color.rgb = color
    rpr = run._r.get_or_add_rPr()
    for tag in ('a:latin', 'a:ea', 'a:cs'):
        el = rpr.find(qn(tag))
        if el is None: el = etree.SubElement(rpr, qn(tag))
        el.set('typeface', name)


def text(slide, x, y, w, h, s, name=F_BODY, size=18, color=INK, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, spacing=1.2, space_after=0):
    tb = slide.shapes.add_textbox(E(x), E(y), E(w), E(h)); tf = tb.text_frame; tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0; tf.vertical_anchor = anchor
    for i, ln in enumerate(s if isinstance(s, list) else [s]):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph(); p.alignment = align; p.line_spacing = spacing
        if space_after: p.space_after = Pt(space_after)
        for (t, fn, col, b) in (ln if isinstance(ln, list) else [(ln, name, color, bold)]):
            r = p.add_run(); r.text = t; font(r, fn, size, col, b)
    return tb


def rect(slide, x, y, w, h, fill=None, line=None, lw=1.0, radius=None):
    sh = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE, E(x), E(y), E(w), E(h))
    if radius: sh.adjustments[0] = radius
    if fill is None: sh.fill.background()
    else: sh.fill.solid(); sh.fill.fore_color.rgb = fill
    if line is None: sh.line.fill.background()
    else: sh.line.color.rgb = line; sh.line.width = Pt(lw)
    sh.shadow.inherit = False
    return sh


def pic(slide, path, x, y, w=None, h=None, border=True):
    p = slide.shapes.add_picture(path, E(x), E(y), E(w) if w else None, E(h) if h else None)
    if border: p.line.color.rgb = INK; p.line.width = Pt(1)
    return p


def bg(slide, color):
    f = slide.background.fill; f.solid(); f.fore_color.rgb = color


def page_no(slide, no, color=MUTED):
    text(slide, Inches(11.6), Inches(6.95), Inches(1.2), Inches(0.3), f'{no:02d} / {TOTAL:02d}', F_MONO, 10, color, align=PP_ALIGN.RIGHT)


def brand(slide, color=INK):
    text(slide, Inches(0.8), Inches(6.92), Inches(5), Inches(0.35), [[('驭课', F_TITLE, color, False), ('  ·  云端托管的备课智能体', F_BODY, MUTED, False)]], size=13)


def new(prs, color=PAPER):
    s = prs.slides.add_slide(prs.slide_layouts[6]); bg(s, color); return s


# ─── 页面 ────────────────────────────────────────────────────────────────────
def cover(prs):
    c = CONTENT['cover']; s = new(prs, DARK)
    pic(s, A('assets', 'kf_cover.png'), 0, 0, W, H, border=False)   # 片头第 0.8 秒：核心与光环，标题还没出现
    text(s, Inches(0.8), Inches(0.9), Inches(6), Inches(0.35), c['kicker'], F_MONO, 13, CORAL, True)
    text(s, Inches(0.8), Inches(2.1), Inches(7.2), Inches(2.4), c['title'].split('，'), F_TITLE, 60, WHITE, spacing=1.0)
    text(s, Inches(0.8), Inches(4.55), Inches(7), Inches(0.5), c['sub'], F_BODY, 22, SAND)
    rect(s, Inches(0.8), Inches(5.35), Inches(0.9), Inches(0.06), fill=CORAL)
    text(s, Inches(0.8), Inches(5.6), Inches(8), Inches(0.4), c['foot'], F_BODY, 14, MUTED)
    page_no(s, 1, MUTED)


def video(prs):
    v = CONTENT['video']; s = new(prs, DARK)
    text(s, Inches(0.8), Inches(0.55), Inches(8), Inches(0.35), v['kicker'], F_MONO, 13, CORAL, True)
    text(s, Inches(0.8), Inches(0.9), Inches(11), Inches(0.8), v['title'], F_TITLE, 36, WHITE)
    vw, vh = Inches(10.2), Inches(5.7375); vx, vy = (W - vw) / 2, Inches(1.75)
    poster = A('assets', 'kf_s01.png'); mp4 = A('assets', 'yuke-cloud.mp4')
    if os.path.exists(mp4) and not os.environ.get('DECK_NO_VIDEO'):
        s.shapes.add_movie(mp4, E(vx), E(vy), E(vw), E(vh), poster_frame_image=poster, mime_type='video/mp4')
    else:
        pic(s, poster, vx, vy, vw, vh, border=False)
        text(s, vx, vy + vh + Inches(0.08), vw, Inches(0.3), '轻量版未内嵌视频：视频见讲解页或 B 站', F_MONO, 10, MUTED, align=PP_ALIGN.CENTER)
    page_no(s, 2, MUTED)


def section(prs, i, sec):
    s = new(prs)
    # 左栏：标签 · 标题 · 要点 · 一句话
    text(s, Inches(0.8), Inches(0.62), Inches(5.6), Inches(0.35), f"{sec['no']} · {sec['tag']}", F_MONO, 13, CORAL, True)
    text(s, Inches(0.8), Inches(0.98), Inches(5.9), Inches(1.4), sec['title'], F_TITLE, min(38, int(5.9 * 72 / len(sec['title']))), INK, spacing=1.05)   # 按字数缩字号，保证一行
    y = Inches(2.35)
    for (head, body) in sec['points']:
        rect(s, Inches(0.8), y + Inches(0.07), Inches(0.08), Inches(0.36), fill=CORAL)
        text(s, Inches(1.05), y, Inches(5.4), Inches(0.9), [[(head, F_BODY, INK, True)], [(body, F_BODY, MUTED, False)]], size=15, spacing=1.15)
        y += Inches(1.02)
    rect(s, Inches(0.8), Inches(5.85), Inches(5.6), Inches(0.9), fill=RGBColor.from_string('EDE6D8'), radius=0.12)
    text(s, Inches(1.05), Inches(5.85), Inches(5.2), Inches(0.9), '“' + sec['quote'] + '”', F_BODY, 14, INK, anchor=MSO_ANCHOR.MIDDLE)
    # 右栏：该节 3D 场景关键帧（与视频 / 讲解页同一张）
    kx, kw = Inches(6.85), Inches(5.7); kh = kw * 9 / 16
    pic(s, A('assets', f"kf_{sec['scene']}.png"), kx, Inches(1.45), kw, kh)
    text(s, kx, Inches(1.45) + kh + Inches(0.12), kw, Inches(0.3), f"视频 {sec['at']} · {sec['caption']}", F_MONO, 10, MUTED)
    brand(s); page_no(s, 3 + i)


def boundary(prs):
    b = CONTENT['boundary']; s = new(prs)
    text(s, Inches(0.8), Inches(0.62), Inches(8), Inches(0.35), b['kicker'], F_MONO, 13, CORAL, True)
    text(s, Inches(0.8), Inches(0.98), Inches(11), Inches(0.9), b['title'], F_TITLE, 38, INK)
    n = len(b['items']); gap = Inches(0.35); cw = (Inches(11.73) - gap * (n - 1)) / n
    for i, (head, body) in enumerate(b['items']):
        x = Inches(0.8) + i * (cw + gap)
        rect(s, x, Inches(2.3), cw, Inches(3.4), fill=WHITE, line=LINE, lw=1, radius=0.06)
        text(s, x + Inches(0.3), Inches(2.6), cw - Inches(0.6), Inches(0.5), head, F_TITLE, 24, INK)
        text(s, x + Inches(0.3), Inches(3.3), cw - Inches(0.6), Inches(2.2), body, F_BODY, 15, MUTED, spacing=1.3)
    brand(s); page_no(s, 3 + len(CONTENT['sections']))


def closing(prs):
    c = CONTENT['closing']; s = new(prs, DARK)
    pic(s, A('assets', 'kf_s08.png'), 0, 0, W, H, border=False)
    rect(s, 0, Inches(4.9), W, Inches(2.6), fill=DARK)
    text(s, 0, Inches(5.15), W, Inches(0.9), c['title'], F_TITLE, 44, WHITE, align=PP_ALIGN.CENTER)
    text(s, 0, Inches(6.05), W, Inches(0.5), c['sub'], F_BODY, 18, SAND, align=PP_ALIGN.CENTER)
    text(s, 0, Inches(6.6), W, Inches(0.4), c['foot'], F_MONO, 12, CORAL, True, align=PP_ALIGN.CENTER)
    page_no(s, TOTAL, MUTED)


def main():
    prs = Presentation(); prs.slide_width, prs.slide_height = W, H
    cover(prs); video(prs)
    for i, sec in enumerate(CONTENT['sections']): section(prs, i, sec)
    boundary(prs); closing(prs)
    prs.save(OUT); print('已写：' + OUT, len(prs.slides._sldIdLst), '页')


if __name__ == '__main__':
    main()

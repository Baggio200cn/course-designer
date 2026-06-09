# -*- coding: utf-8 -*-
"""逐页解析 4 个理想 deck，抽取风格证据：配色 / 字体字号 / 页型节奏 / 图文比 / 版面构成。"""
import zipfile, re, json, os
from xml.etree import ElementTree as ET
from collections import Counter

WORK = r'C:/Users/Zhaol/Desktop/_ppt参考分析/work'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
EMU_W = 12192000.0  # 16:9 宽
EMU_H = 6858000.0

def q(ns, tag): return f'{{{ns}}}{tag}'

def slide_no(name):
    m = re.search(r'slide(\d+)\.xml$', name)
    return int(m.group(1)) if m else 9999

def hexes_in(el):
    return [e.get('val') for e in el.iter(q(A, 'srgbClr')) if e.get('val')]

def analyze_theme(zf):
    try:
        t = ET.fromstring(zf.read('ppt/theme/theme1.xml'))
    except Exception:
        return {}
    clr = {}
    cs = t.find(f'.//{q(A,"clrScheme")}')
    if cs is not None:
        for child in cs:
            name = child.tag.split('}')[1]
            srgb = child.find(q(A,'srgbClr'))
            sysc = child.find(q(A,'sysClr'))
            if srgb is not None: clr[name] = '#'+srgb.get('val')
            elif sysc is not None: clr[name] = 'sys:'+(sysc.get('lastClr') or sysc.get('val'))
    fonts = {}
    fs = t.find(f'.//{q(A,"fontScheme")}')
    if fs is not None:
        for kind in ('majorFont','minorFont'):
            f = fs.find(q(A,kind))
            if f is None: continue
            latin = f.find(q(A,'latin'))
            ea = f.find(q(A,'ea'))
            fonts[kind] = {
                'latin': latin.get('typeface') if latin is not None else '',
                'ea': ea.get('typeface') if ea is not None else '',
            }
    return {'colorScheme': clr, 'fontScheme': fonts}

def analyze_slide(zf, name):
    root = ET.fromstring(zf.read(name))
    sp_text = []      # 文本框正文
    font_sizes = []   # 字号(pt)
    fills = []        # 形状填充色
    pics = []         # 图片 {x,y,w,h 占比}
    n_textbox = 0
    for sp in root.iter(q(P,'sp')):
        txt = ''.join(t.text or '' for t in sp.iter(q(A,'t')))
        if txt.strip():
            n_textbox += 1
            sp_text.append(txt.strip())
        for rpr in sp.iter(q(A,'rPr')):
            if rpr.get('sz'):
                font_sizes.append(int(rpr.get('sz'))/100.0)
        for sf in sp.iter(q(A,'solidFill')):
            for sc in sf.iter(q(A,'srgbClr')):
                fills.append('#'+sc.get('val'))
    for pic in root.iter(q(P,'pic')):
        xfrm = pic.find(f'.//{q(A,"xfrm")}')
        if xfrm is not None:
            off = xfrm.find(q(A,'off')); ext = xfrm.find(q(A,'ext'))
            if off is not None and ext is not None:
                x=int(off.get('x',0)); y=int(off.get('y',0))
                cx=int(ext.get('cx',0)); cy=int(ext.get('cy',0))
                pics.append({'x':round(x/EMU_W,2),'y':round(y/EMU_H,2),
                             'w':round(cx/EMU_W,2),'h':round(cy/EMU_H,2),
                             'area':round((cx*cy)/(EMU_W*EMU_H),2)})
    n_tables = len(list(root.iter(q(A,'tbl'))))
    full_text = ' '.join(sp_text)
    title = sp_text[0] if sp_text else ''
    # 版式粗判
    layout = 'text-only'
    if pics:
        big = max(pics, key=lambda p:p['area'])
        if big['area'] >= 0.75: layout = 'full-bleed-image'
        elif big['w'] >= 0.45 or big['h'] >= 0.6: layout = 'split-image'
        else: layout = 'spot-image'
    if n_tables: layout += '+table'
    return {
        'title': title[:30],
        'chars': len(full_text),
        'textboxes': n_textbox,
        'images': len(pics),
        'imgMaxArea': max([p['area'] for p in pics], default=0),
        'tables': n_tables,
        'fontSizes': sorted(set(round(s) for s in font_sizes), reverse=True)[:8],
        'fills': [c for c,_ in Counter(fills).most_common(6)],
        'layout': layout,
    }

decks = {}
for d in ('deck1','deck2','deck3','deck4'):
    path = os.path.join(WORK, d+'.pptx')
    zf = zipfile.ZipFile(path)
    theme = analyze_theme(zf)
    slide_files = sorted([n for n in zf.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)], key=slide_no)
    slides = [analyze_slide(zf, n) for n in slide_files]
    # 聚合
    n = len(slides)
    img_pages = sum(1 for s in slides if s['images']>0)
    all_sizes = sorted(set(sz for s in slides for sz in s['fontSizes']), reverse=True)
    all_fills = Counter(c for s in slides for c in s['fills'])
    decks[d] = {
        'theme': theme,
        'pages': n,
        'imagePages': img_pages,
        'imagePageRatio': round(img_pages/n,2),
        'totalImages': sum(s['images'] for s in slides),
        'avgCharsPerPage': round(sum(s['chars'] for s in slides)/n),
        'fontSizeLadder': all_sizes[:10],
        'topFills': [c for c,_ in all_fills.most_common(8)],
        'layoutMix': dict(Counter(s['layout'] for s in slides)),
        'slides': slides,
    }
    print(f"\n===== {d}: {n}页 / 配图页{img_pages}({round(img_pages/n*100)}%) / 嵌图{sum(s['images'] for s in slides)} =====")
    print(f"  主题字体: {theme.get('fontScheme',{})}")
    print(f"  主题配色: {theme.get('colorScheme',{})}")
    print(f"  字号阶梯(pt): {all_sizes[:10]}")
    print(f"  高频填充色: {[c for c,_ in all_fills.most_common(8)]}")
    print(f"  版式分布: {dict(Counter(s['layout'] for s in slides))}")
    print(f"  页型节奏:")
    for i,s in enumerate(slides,1):
        print(f"   P{i:2d} [{s['layout']:20s}] 图{s['images']} 字{s['chars']:4d} 框{s['textboxes']} 《{s['title']}》")

out = r'C:/Users/Zhaol/Desktop/_ppt参考分析/decks-analysis.json'
json.dump(decks, open(out,'w',encoding='utf-8'), ensure_ascii=False, indent=2)
print(f"\n✓ 原始证据 → {out}")

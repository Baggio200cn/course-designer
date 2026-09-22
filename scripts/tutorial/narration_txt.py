# -*- coding: utf-8 -*-
"""narration_txt.py — 从口播定稿抽出纯口播文案（不带时码 / 编号 / 标注），一个镜头一段、段间空行，供剪映数字人配音逐段粘贴。
用法：python narration_txt.py <口播定稿.md> <录屏根目录>   → 写到 成片素材/<集>/口播文案-纯文本.txt，并汇总一份到根目录"""
import sys, os, re, io, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_cuts import parse_md

md, root = sys.argv[1], sys.argv[2]
out_root = os.path.join(root, '成片素材')
allparts = []
for ep in parse_md(md):
    paras = []
    for sh in ep['shots']:
        t = sh['text'].replace('\u3000', '').strip()
        if not t or t.startswith('（'): continue
        paras.append(t)
    body = '\n\n'.join(paras)
    # 找该集输出目录（以集号开头）
    d = [x for x in glob.glob(os.path.join(out_root, ep['num'] + '-*')) if os.path.isdir(x)]
    if d:
        io.open(os.path.join(d[0], '口播文案-纯文本.txt'), 'w', encoding='utf-8', newline='\r\n').write(body + '\n')
    allparts.append('【' + ep['title'].split('（')[0] + '】\n\n' + body)
    print('✓ %s：%d 段，%d 字' % (ep['num'], len(paras), sum(len(p) for p in paras)))
io.open(os.path.join(root, '口播文案-全部-纯文本.txt'), 'a' if os.path.exists(os.path.join(root, '口播文案-全部-纯文本.txt')) else 'w', encoding='utf-8', newline='\r\n').write('\n\n\n'.join(allparts) + '\n\n\n')

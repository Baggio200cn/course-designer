# -*- coding: utf-8 -*-
"""
build_cuts.py — 按《口播定稿》把原始录屏剪成可直接上时间线的成片素材（2026-09-22，老师拍板：口播不改，后期标注全部做进素材）

每集输出到 <录屏根>/成片素材/NN-集名/：
  01-镜头1.mp4 … 编号片段（已裁剪 / 快进 / 定格补足口播长度 / 字幕条 / 圈注框 / 标题卡，全部烧进画面；无声）
  集NN-画面轨.mp4        编号片段按顺序拼好的一条视频，剪映里只放这一条，按《口播稿-带时码》配音即可
  口播稿-带时码.md       每个镜头在画面轨里的起止时间 + 要念的话 + 已烧进去的标注

规则：
  · 片长 ≥ 口播字数 ÷ 4 + 0.8 秒；画面不够长时结尾定格补足（tpad clone）
  · 「快进」按定稿标注的区间做，默认 8 倍，画面右上角带「⏩ 8×」角标
  · 字幕条：底部半透明黑条 + 白字（微软雅黑），整个镜头期间显示；表情符号去掉（字体不支持）
  · 圈注：只对位置固定、我从截图核对过坐标的界面元素画橙色框（见 REGIONS），其余"圈出/放大"改为字幕条说明
  · 标题卡：深蓝底大字 3 秒（第 10 集每则问题一张）
用法：python build_cuts.py <口播定稿.md> <录屏根目录> [只做某集号 如 06]
"""
import os, re, sys, io, subprocess, glob, shutil, json

FONT = 'C\\:/Windows/Fonts/msyh.ttc'
FONT_B = 'C\\:/Windows/Fonts/msyhbd.ttc'
RATE = 4.0          # 字 / 秒
PAD = 0.8
DEFAULT_SPEED = 8
W, H = 1920, 1080
# 位置固定、已从录屏截图核对过的界面元素（1920×1080 坐标）。键＝定稿「后期标注」里出现的词
REGIONS = {
    '「生成 ▾」': (1810, 70, 1902, 112), '生成 ▾': (1810, 70, 1902, 112),
    '页签': (20, 72, 330, 112), '左栏': (0, 120, 326, 720), '圆点': (58, 212, 182, 242),
    '任务台': (0, 878, 1920, 1078), '菜单项': (1550, 120, 1900, 400), '这一组': (1550, 320, 1900, 385),
    '横幅': (372, 468, 1580, 526), '三个按钮': (372, 410, 1082, 460), '三种标记': (1630, 528, 1852, 550),
    '「将生成 6 次课」': (392, 636, 504, 660), '红框': (396, 200, 1852, 350), '该格': (742, 648, 1234, 752),
    '「作业次数」列': (1712, 270, 1842, 600), '「其他学校参考」': (626, 408, 888, 448), '下拉框': (1556, 216, 1862, 246),
    '两个按钮': (1258, 92, 1458, 132), '「保存并确认（解锁教学设计）」': (572, 636, 826, 682), '「不满意」': (1770, 744, 1838, 766),
    '「保存」': (1774, 512, 1852, 548), '「进入」': (0, 0, 0, 0),
}
HL_SECONDS = 3.5
CARD_IN_TARGET = 3.0   # 真声对齐版：每则问题标题卡固定 3 秒，从该则目标时长里扣


def sh(args):
    r = subprocess.run(args, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode: raise RuntimeError(r.stderr[-1200:])


def strip_emoji(t):
    return re.sub(r'[\U0001F000-\U0001FFFF☀-➿⬀-⯿️▾✓✕×⏳🤖]', '', t).replace('  ', ' ').strip()


def esc(t):
    return t.replace('\\', '\\\\').replace(':', '\\:').replace("'", "\\'").replace('%', '\\%')


def cjk_len(t):
    return len(re.sub(r'[\s，。、：；！？“”「」（）()【】—…·,.:;!?"\'\-]', '', t))


def parse_md(path):
    text = io.open(path, encoding='utf-8').read()
    eps = []
    for m in re.finditer(r'^## (第 (\d\d) 集[^\n]*)\n([\s\S]*?)(?=^## |\Z)', text, re.M):
        title, num, body = m.group(1).strip(), m.group(2), m.group(3)
        rows = [l for l in body.split('\n') if l.startswith('|')][2:]
        shots = []
        for l in rows:
            c = [x.strip() for x in l.strip().strip('|').split('|')]
            if len(c) < 5 or c[0].startswith('×'): continue
            shots.append({'no': c[0], 'src': c[1], 'scene': c[2], 'text': c[3], 'notes': c[4]})
        eps.append({'num': num, 'title': title, 'shots': shots})
    return eps


def ep_dir(root, num):
    d = [x for x in os.listdir(root) if x.startswith(num + '-') and os.path.isdir(os.path.join(root, x))]
    return os.path.join(root, d[0]) if d else None


def clip_path(root, num, clip):
    d = ep_dir(root, num)
    f = glob.glob(os.path.join(d, clip + '-*.mp4')) + glob.glob(os.path.join(d, clip + '.mp4'))
    if not f: raise FileNotFoundError('%s/%s' % (d, clip))
    return f[0]


_DUR = {}
def clip_dur(f):
    """源片段实际时长（缓存）。脚本里写的区间可能超过片长（09-24 第 10 集：clip-03 要到 420s，实际 391s），必须按真长截。"""
    if f not in _DUR:
        r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], capture_output=True, text=True)
        _DUR[f] = float(r.stdout.strip() or 0)
    return _DUR[f]


def parse_src(src, cur):
    """→ [(file_num, clip, in, out)] 或 None（标题卡）"""
    if src.startswith('标题卡'): return None
    segs = []; clip = None; num = cur
    for part in src.split('+'):
        part = part.strip()
        m = re.match(r'借用 (\d\d) 集 (.*)', part)   # 每一段都可以各自「借用 NN 集」（第 00 集跨集拼）
        if m: num, part = m.group(1), m.group(2).strip()
        m2 = re.match(r'(clip-\d\d[a-z]?)?\s*·?\s*(\d+(?:\.\d+)?)[–-](\d+(?:\.\d+)?)s', part)   # clip-00a / clip-00b 带字母
        if not m2: continue
        if m2.group(1): clip = m2.group(1)
        segs.append((num, clip, float(m2.group(2)), float(m2.group(3))))
    return segs


def parse_notes(notes, shot_in):
    """字幕条列表、快进区间[(a,b,倍)]、剪掉区间、圈注 key、标题卡文字、卡片秒数"""
    caps = re.findall(r'字幕条?「([^」]+)」', notes)   # 「字幕条「…」」和「字幕「…」」都算
    fast = [(float(a), float(b), int(k) if k else DEFAULT_SPEED) for a, b, k in re.findall(r'(\d+(?:\.\d+)?)[–-](\d+(?:\.\d+)?)s 快进(?: (\d+) 倍)?', notes)]
    cut = [(float(a), float(b)) for a, b in re.findall(r'(\d+(?:\.\d+)?)[–-](\d+(?:\.\d+)?)s 剪掉', notes)]
    hl = None
    for k in REGIONS:
        if ('圈出' + k) in notes or ('放大' + k) in notes or ('圈出 ' + k) in notes: hl = k; break
    if not hl:
        for k in REGIONS:
            if k in notes and ('圈出' in notes or '放大' in notes): hl = k; break
    card = re.findall(r'标题卡「([^」]+)」', notes)
    cardsec = 3.0
    m = re.search(r'字幕卡 (\d+) 秒|标题卡 (\d+) 秒', notes)
    if m: cardsec = float(m.group(1) or m.group(2))
    # 「圈出 X」但 X 不在 REGIONS：改成字幕条提示
    for m in re.finditer(r'(?:圈出|放大)「([^」]+)」', notes):
        if m.group(1) not in REGIONS and not hl: caps.append('看这里：' + m.group(1))
    return caps, fast, cut, hl, card, cardsec


def build_shot(ep, shot, root, out_file, idx, tmp, target=None):
    segs = parse_src(shot['src'], ep['num'])
    caps, fast, cut, hl, card, cardsec = parse_notes(shot['notes'], 0)
    need = target if target else (cjk_len(shot['text']) / RATE + PAD)   # target：按老师真声对齐得到的目标片长（align_voice.py）
    if segs is None:   # 标题卡
        title = card[0] if card else (re.findall(r'「([^」]+)」', shot['scene']) or [shot['scene']])[0]
        dur = target if target else (max(cardsec, need) if cjk_len(shot['text']) else cardsec)
        # 多行卡：<br> 换行；行数多则字号缩小。这版 ffmpeg 的 drawtext 会把换行符当字画成方块（09-22 实验：三种字体都一样），
        #   所以一行一个 drawtext，行距自己算；空行只占位不画。
        text_lines = strip_emoji(title).split('<br>'); nlines = len(text_lines)
        fs = 64 if nlines <= 2 else (52 if nlines <= 5 else 40); lh = int(fs * 1.55)
        y0 = (H - nlines * lh) // 2
        dts = []
        for k, ln in enumerate(text_lines):
            if not ln.strip(): continue
            tf = os.path.join(tmp, 'card%02d_%d.txt' % (idx, k)); io.open(tf, 'w', encoding='utf-8', newline='').write(ln.strip())
            dts.append("drawtext=fontfile='%s':textfile='%s':fontcolor=white:fontsize=%d:x=(w-text_w)/2:y=%d" % (FONT_B, esc(tf.replace('\\', '/')), fs, y0 + k * lh))
        vf = ','.join(dts) if dts else 'null'
        sh(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x1F2A44:s=%dx%d:r=25:d=%.2f' % (W, H, dur), '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', out_file])
        return {'dur': dur, 'baked': ['标题卡「%s」%.0f 秒' % (strip_emoji(title), dur)]}
    # 源片段 → 子段（含快进 / 剪掉）
    files = []; parts = []   # parts: (input_idx, a, b, speed)
    for (num, clip, a, b) in segs:
        f = clip_path(root, num, clip)
        b = min(b, clip_dur(f))
        if b - a < 0.2: continue   # 区间整个在片尾之外
        if f not in files: files.append(f)
        ii = files.index(f)
        marks = sorted({a, b} | {x for r in fast for x in r[:2] if a <= x <= b} | {x for r in cut for x in r if a <= x <= b})
        for s, e in zip(marks, marks[1:]):
            if any(cs <= s and e <= ce for cs, ce in cut): continue
            sp = next((k for fa, fb, k in fast if fa <= s and e <= fb), 1)
            parts.append((ii, s, e, sp))
    out_dur = sum((e - s) / sp for _, s, e, sp in parts)
    fit = 1.0
    if target and out_dur > target + 0.15:
        ratio = out_dur / target
        if ratio <= 2.5: fit = ratio                                   # 整段匀速加快到正好装下
        else:                                                          # 太长：先加快 2.5 倍，剩下的从尾部裁掉
            fit = 2.5; budget = target * fit; acc = 0.0; kept = []
            for (ii, s0, e0, sp) in parts:
                d = (e0 - s0) / sp
                if acc + d <= budget: kept.append((ii, s0, e0, sp)); acc += d
                else: kept.append((ii, s0, s0 + (budget - acc) * sp, sp)); break
            parts = kept
        parts = [(ii, s0, e0, sp * fit) for (ii, s0, e0, sp) in parts]
        out_dur = sum((e - s) / sp for _, s, e, sp in parts)
    hold = max(0.0, need - out_dur)
    # 输出时间线上的快进区间（角标用）
    fast_spans = []; t = 0.0
    for _, s, e, sp in parts:
        d = (e - s) / sp
        if sp > 1.5: fast_spans.append((t, t + d, sp))   # 轻微加速不打角标
        t += d
    fc = []
    for i, (ii, s, e, sp) in enumerate(parts):
        fc.append('[%d:v]trim=%.3f:%.3f,setpts=(PTS-STARTPTS)/%.4f[p%d]' % (ii, s, e, sp, i))
    fc.append(''.join('[p%d]' % i for i in range(len(parts))) + 'concat=n=%d:v=1:a=0[c0]' % len(parts))
    cur = 'c0'; n = 0
    if hold > 0.05:
        fc.append('[%s]tpad=stop_mode=clone:stop_duration=%.2f[c1]' % (cur, hold)); cur = 'c1'; n = 1
    total = out_dur + hold
    ov = []
    for a, b, sp in fast_spans:
        ov.append("drawtext=fontfile='%s':text='%s':fontcolor=white:fontsize=34:box=1:boxcolor=0xE4622A@0.9:boxborderw=10:x=w-text_w-40:y=130:enable='between(t,%.2f,%.2f)'" % (FONT_B, esc('>> %d倍速' % round(sp)), a, b))
    baked = []
    if hl and REGIONS[hl][2] > 0:
        x0, y0, x1, y1 = REGIONS[hl]
        ov.append("drawbox=x=%d:y=%d:w=%d:h=%d:color=0xE4622A@0.95:t=5:enable='between(t,0.3,%.2f)'" % (x0 - 6, y0 - 6, x1 - x0 + 12, y1 - y0 + 12, min(total, HL_SECONDS + 0.3)))
        baked.append('圈注' + hl)
    for j, cap in enumerate(caps):
        tf = os.path.join(tmp, 'cap%02d_%d.txt' % (idx, j)); io.open(tf, 'w', encoding='utf-8', newline='').write(strip_emoji(cap))
        y = H - 96 - j * 70
        ov.append("drawtext=fontfile='%s':textfile='%s':fontcolor=white:fontsize=40:box=1:boxcolor=black@0.62:boxborderw=14:x=(w-text_w)/2:y=%d" % (FONT_B, esc(tf.replace('\\', '/')), y))
        baked.append('字幕条「%s」' % strip_emoji(cap))
    if fast_spans: baked.append('快进 ' + '、'.join('%.1f倍' % sp for _, _, sp in fast_spans))
    if fit > 1.0: baked.append('整段加快 %.2f 倍以装进语音时长' % fit)
    if hold > 0.05: baked.append('结尾定格 %.1f 秒' % hold)
    if ov: fc.append('[%s]%s[vo]' % (cur, ','.join(ov))); cur = 'vo'
    args = ['ffmpeg', '-y', '-loglevel', 'error']
    for f in files: args += ['-i', f]
    args += ['-filter_complex', ';'.join(fc), '-map', '[%s]' % cur, '-r', '25', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out_file]
    sh(args)
    return {'dur': total, 'baked': baked}


def fmt(t):
    return '%d:%05.2f' % (int(t // 60), t % 60)


def main():
    md, root = sys.argv[1], sys.argv[2]; only = sys.argv[3] if len(sys.argv) > 3 else None
    targets = json.load(io.open(sys.argv[4], encoding='utf-8')) if len(sys.argv) > 4 else {}   # align_voice.py 产出：镜头号 → 目标秒数
    tmp = os.path.join(root, '_剪辑临时'); os.makedirs(tmp, exist_ok=True)
    out_root = os.environ.get('YUKE_CUTS_OUT') or os.path.join(root, '成片素材'); os.makedirs(out_root, exist_ok=True)   # 环境变量可改输出目录（如对齐版另存）
    for ep in parse_md(md):
        if only and ep['num'] != only: continue
        name = re.sub(r'[\\/*?:\[\]（）]', '', ep['title'].split('（')[0].replace('第 ', '').replace(' 集 · ', '-'))
        d = os.path.join(out_root, name); os.makedirs(d, exist_ok=True)
        for f in glob.glob(os.path.join(d, '*.mp4')): os.remove(f)
        lines = ['# %s · 口播稿（带时码）' % ep['title'], '', '> 由 build_cuts.py 按《口播定稿》生成。剪映里放 `集%s-画面轨.mp4` 一条，按下表的起止时间录旁白；也可以按编号片段逐个放。' % ep['num'], '',
                 '| # | 画面轨时间 | 片长 | 文件 | 口播词 | 已做进画面的标注 |', '|---|---|---|---|---|---|']
        t = 0.0; files = []
        for i, shot in enumerate(ep['shots'], 1):
            safe = re.sub(r'[^\w一-鿿]', '', shot['no'])[:6]
            out = os.path.join(d, '%02d-镜头%s.mp4' % (i, safe))
            # 标注里写了「标题卡」但片段不是标题卡（第 10 集各则）：先出一张 3 秒问题卡，文字＝标注给的，否则取口播里的第一个问句
            tgt = targets.get(shot['no'])
            if '标题卡' in shot['notes'] and not shot['src'].startswith('标题卡'):
                q = (re.findall(r'标题卡「([^」]+)」', shot['notes']) or re.findall(r'^([^？?]{2,40}[？?])', shot['text'].lstrip()) or [shot['scene'][:30]])[0]
                card_out = os.path.join(d, '%02da-标题卡%s.mp4' % (i, safe))
                try:
                    card_dur = CARD_IN_TARGET if tgt else None          # 对齐版：卡占前 3 秒（正好是老师念问句的时间），从该则目标里扣
                    rc = build_shot(ep, {'no': shot['no'] + 'a', 'src': '标题卡', 'scene': '「' + q + '」', 'text': '', 'notes': '标题卡「' + q + '」'}, root, card_out, i * 10, tmp, card_dur)
                    if tgt: tgt = max(tgt - rc['dur'], 2.0)
                    files.append(card_out)
                    lines.append('| %sa | %s – %s | %.1fs | %s | （标题卡，不念） | %s |' % (shot['no'], fmt(t), fmt(t + rc['dur']), rc['dur'], os.path.basename(card_out), '；'.join(rc['baked'])))
                    t += rc['dur']
                except Exception as e:
                    print('  ✗ %s 标题卡 %s：%s' % (ep['num'], shot['no'], str(e)[-200:]))
            try:
                r = build_shot(ep, shot, root, out, i, tmp, tgt)
            except Exception as e:
                print('  ✗ %s 镜头 %s：%s' % (ep['num'], shot['no'], str(e)[-300:])); continue
            files.append(out)
            lines.append('| %s | %s – %s | %.1fs | %s | %s | %s |' % (shot['no'], fmt(t), fmt(t + r['dur']), r['dur'], os.path.basename(out), shot['text'], '；'.join(r['baked']) or '—'))
            t += r['dur']
        lst = os.path.join(tmp, 'list.txt'); io.open(lst, 'w', encoding='utf-8').write('\n'.join("file '%s'" % f.replace('\\', '/').replace("'", "'\\''") for f in files))
        track = os.path.join(d, '集%s-画面轨.mp4' % ep['num'])
        sh(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', '-movflags', '+faststart', track])
        lines += ['', '**画面轨总长 %s（%d 个镜头）**。' % (fmt(t), len(files))]
        io.open(os.path.join(d, '口播稿-带时码.md'), 'w', encoding='utf-8', newline='\n').write('\n'.join(lines) + '\n')
        print('✓ %s：%d 镜头，画面轨 %s' % (name, len(files), fmt(t)))
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()

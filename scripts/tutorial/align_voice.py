# -*- coding: utf-8 -*-
"""
align_voice.py — 把老师的真声配音和口播定稿逐段对齐，产出「每镜头目标时长」与「压掉长停顿后的新音轨」

输入：口播定稿 .md、transcribe_voice.py 的 JSON、原始配音（任意 ffmpeg 可读音频）
输出：<out>/targets.json（镜头号 → 秒数，给 build_cuts.py 用）、<out>/voice_tight.wav（新音轨）、<out>/对齐报告.md
规则：
  · 用字级对齐（difflib）把定稿每段话映射到识别结果的字，再映射到时间；识别错字不影响定位
  · 段前留 0.35 秒起口，段间停顿 > 1.4 秒的压到 0.8 秒；片头（无口播的镜头）按画面固定时长；末段之后留 5 秒收尾
  · 报告里列出：每段的语音起止、原画面长度、新长度、疑似漏读 / 多读的字
"""
import sys, os, io, re, json, difflib, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_cuts import parse_md, cjk_len

LEAD, GAP_MAX, GAP_TO, TAIL = 0.35, 1.4, 0.8, 5.0


def norm(t):
    return re.sub(r'[\s，。、：；！？“”"「」（）()【】—…·,.:;!?\'\-《》]', '', t)


def main():
    md, tj, audio, out = sys.argv[1:5]; epnum = sys.argv[5] if len(sys.argv) > 5 else None
    os.makedirs(out, exist_ok=True)
    eps = parse_md(md); ep = next((e for e in eps if e['num'] == epnum), eps[0]) if epnum else eps[0]   # 第 5 个参数：集号（定稿里有多集时）
    tr = json.load(io.open(tj, encoding='utf-8'))
    # 识别结果：字 → 时间
    chars, times = [], []
    for seg in tr:
        for w in seg['words']:
            ww = norm(w['w'])
            for k, ch in enumerate(ww):
                chars.append(ch); times.append((w['s'] + (w['e'] - w['s']) * k / max(1, len(ww)), w['e']))
    hyp = ''.join(chars)
    # 定稿：每段的字与所属镜头
    ref, owner = '', []
    shots = [s for s in ep['shots']]
    for i, s in enumerate(shots):
        t = norm(s['text'].replace('　', ''))
        ref += t; owner += [i] * len(t)
    sm = difflib.SequenceMatcher(None, ref, hyp, autojunk=False)
    ref2hyp = {}
    for a, b, n in sm.get_matching_blocks():
        for k in range(n): ref2hyp[a + k] = b + k
    # 每镜头：语音起止（取该段被匹配上的字里最早 / 最晚的时间）
    spans = {}; missing = {}
    pos = 0
    for i, s in enumerate(shots):
        t = norm(s['text'].replace('　', '')); n = len(t)
        idx = [ref2hyp[p] for p in range(pos, pos + n) if p in ref2hyp]
        if idx:
            spans[i] = (times[min(idx)][0], times[max(idx)][1])
            missed = ''.join(t[p - pos] for p in range(pos, pos + n) if p not in ref2hyp)
            if len(missed) >= 3: missing[i] = missed
        pos += n
    # 新时间线：片头固定 → 逐段按语音 + 压缩停顿
    report = ['# %s · 配音对齐报告' % ep['title'].split('（')[0], '', '| 镜头 | 语音起止（原） | 原画面 | 新画面 | 说明 |', '|---|---|---|---|---|']
    keep = []      # 原音轨要保留的区间
    targets = {}   # 镜头号 → 新时长
    T = 0.0        # 新时间线游标
    first_voice = min(v[0] for v in spans.values())
    # 无口播的片头镜头：固定时长，合计要在第一句话之前
    head = [i for i in range(len(shots)) if i not in spans and not cjk_len(shots[i]['text'])]
    head_dur = 0.0
    for i in head:
        d = 5.5 if 'clip-00' in shots[i]['src'] else 3.0
        targets[shots[i]['no']] = d; head_dur += d
        report.append('| %s | — | %.1fs | %.1fs | 片头，固定 |' % (shots[i]['no'], d, d))
    T = head_dur
    keep.append((max(0.0, first_voice - LEAD - head_dur), first_voice - LEAD))   # 片头下面垫原音轨里的静音（等长）
    order = sorted(spans.keys())
    for k, i in enumerate(order):
        vs, ve = spans[i]
        nxt = spans[order[k + 1]][0] if k + 1 < len(order) else None
        seg_start = vs - LEAD
        seg_end = (nxt - LEAD) if nxt else ve + TAIL
        gap = (seg_end - ve) if nxt else TAIL
        if nxt and gap > GAP_MAX: seg_end = ve + GAP_TO
        dur = seg_end - seg_start
        if nxt:
            keep.append((seg_start, seg_end))
        else:
            keep.append((seg_start, min(ve + 0.6, seg_start + dur)))   # 末段：语音后补静音到 TAIL
        targets[shots[i]['no']] = round(dur, 2)
        note = []
        if nxt and gap > GAP_MAX: note.append('停顿 %.1f 秒压到 %.1f' % (gap, GAP_TO))
        if i in missing: note.append('疑似漏读 / 识别不到：「%s」' % missing[i][:20])
        report.append('| %s | %.1f – %.1f | — | %.1fs | %s |' % (shots[i]['no'], vs, ve, dur, '；'.join(note) or '按语音'))
        T += dur
    json.dump(targets, io.open(os.path.join(out, 'targets.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    # 拼新音轨
    fc = []
    for n, (a, b) in enumerate(keep):
        fc.append('[0:a]atrim=%.3f:%.3f,asetpts=PTS-STARTPTS[a%d]' % (max(0, a), max(a + 0.01, b), n))
    total_keep = sum(b - a for a, b in keep)
    fc.append(''.join('[a%d]' % n for n in range(len(keep))) + 'concat=n=%d:v=0:a=1,apad=pad_dur=%.2f[out]' % (len(keep), max(0.0, T - total_keep) + 0.2))
    wav = os.path.join(out, 'voice_tight.wav')
    r = subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', audio, '-filter_complex', ';'.join(fc), '-map', '[out]', '-t', '%.2f' % (T + 0.1), '-ar', '48000', '-ac', '2', wav], capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stderr[-800:])
    report += ['', '新时间线总长 **%.1f 秒**（原配音 %.1f 秒，含停顿）。' % (T, tr[-1]['end'] if tr else 0), '识别文本里的错字多为语音识别误听，不影响定位；「疑似漏读」处请自己听一下。']
    io.open(os.path.join(out, '对齐报告.md'), 'w', encoding='utf-8', newline='\n').write('\n'.join(report) + '\n')
    print('\n'.join(report))


if __name__ == '__main__':
    main()

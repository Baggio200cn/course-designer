# -*- coding: utf-8 -*-
"""inventory.py — 扫录屏目录，生成《素材总清单.md》（每集每段时长 / 合计 / 有无镜头记录表）。清单只许由本脚本生成，不手写。
用法：python inventory.py <录屏根目录>"""
import os, sys, subprocess, datetime

SKIP = ('_profile', '_素材', '_自检', '_含路径原片', '_下载')


def dur(f):
    try:
        out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], capture_output=True, text=True).stdout.strip()
        return float(out)
    except Exception:
        return -1.0


def main():
    root = sys.argv[1]
    eps = sorted(d for d in os.listdir(root) if os.path.isdir(os.path.join(root, d)) and d not in SKIP and not d.startswith('_'))
    lines = ['# 驭课视频教程 · 录屏素材总清单', '', '> 由 `scripts/tutorial/inventory.py` 扫目录生成（%s），不要手改；重录后重新运行即可。' % datetime.datetime.now().strftime('%Y-%m-%d %H:%M'),
             '> 规格：1920×1080 · 25 帧/秒 · H.264（crf 18）· 无声（解说后期由老师录）。片内"分镜 → 秒数"见各集文件夹里的《镜头记录表.md》。',
             '> **不要发布的文件夹**：`_含路径原片`（打码前的原片）、`_profile`（含登录态，全部做完后删除）、`_素材`、`_下载`、`_自检`。', '']
    total = 0.0; nclips = 0; bad = []
    for ep in eps:
        d = os.path.join(root, ep)
        clips = sorted(f for f in os.listdir(d) if f.lower().endswith('.mp4'))
        if not clips: continue
        has_log = os.path.exists(os.path.join(d, '镜头记录表.md'))
        ep_total = 0.0; rows = []
        for c in clips:
            s = dur(os.path.join(d, c)); nclips += 1
            if s <= 0: bad.append(ep + '/' + c)
            else: ep_total += s
            rows.append('| %s | %s | %.1f MB |' % (c, ('%d 秒' % round(s)) if s > 0 else '**无法播放**', os.path.getsize(os.path.join(d, c)) / 1048576))
        total += ep_total
        lines += ['## %s（%d 段 · 原始素材合计 %d 分 %02d 秒%s）' % (ep, len(clips), ep_total // 60, round(ep_total % 60), '' if has_log else ' · ⚠ 缺镜头记录表'), '', '| 片段 | 时长 | 体积 |', '|---|---|---|'] + rows + ['']
    lines += ['---', '', '**合计**：%d 集 · %d 段 · 原始素材 %d 分 %02d 秒（含等待生成的长段，后期快进 / 剪掉后成片会短很多）。' % (len(eps), nclips, total // 60, round(total % 60))]
    if bad: lines += ['', '**⚠ 无法播放的片段**：' + '、'.join(bad)]
    out = os.path.join(root, '素材总清单.md')
    open(out, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines) + '\n')
    print('已写：' + out); print(lines[-1] if not bad else lines[-3]); print('无法播放：%d' % len(bad))


if __name__ == '__main__':
    main()

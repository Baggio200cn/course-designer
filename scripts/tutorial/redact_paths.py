# -*- coding: utf-8 -*-
"""
redact_paths.py — 录屏成片里的服务器路径打码（2026-09-20）

背景：批量复核面板标题下有两行「…账号目录（/opt/yuke/data/users/<账号>/…）」「数据库：/opt/yuke/…json」，
  第 06–08 集多个片段拍到了。公开视频不许出现账号名与服务器路径。录制工具已加页面内遮挡（之后新录的不会再有），
  本脚本处理已经录好的片段：逐帧模板匹配定位「/opt/yuke/data/users/」这串字，把整行盖成背景色，再用 ffmpeg 重编码。

用法：
  python redact_paths.py make-template <视频> <秒> <x> <y> <w> <h>     从某一帧裁一块做模板（只需做一次）
  python redact_paths.py scan   <录屏根目录>                          快扫（每秒 2 帧），列出有命中的片段与时间段
  python redact_paths.py redact <录屏根目录>                          对有命中的片段逐帧打码，原片移到 _含路径原片/（不进发布目录）
"""
import os, sys, subprocess, shutil, json
import cv2, numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = os.path.join(HERE, 'redact-template.png')
THR = 0.62          # 文字在小数像素滚动位置上渲染略有差异，阈值放宽；宁可多盖不可漏
SKIP_DIRS = ('_profile', '_素材', '_自检', '_含路径原片', '_下载')


def load_tpl():
    # cv2.imread / imwrite 在 Windows 中文路径上静默失败，走字节流
    return cv2.imdecode(np.fromfile(TEMPLATE, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)


def clips(root):
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        for f in sorted(files):
            if f.lower().endswith('.mp4'):
                yield os.path.join(d, f)


def find_hits(gray, tpl):
    res = cv2.matchTemplate(gray, tpl, cv2.TM_CCOEFF_NORMED)
    hits = []
    while True:
        _, mx, _, loc = cv2.minMaxLoc(res)
        if mx < THR or len(hits) >= 6:
            break
        hits.append((loc[0], loc[1], mx))
        x0, y0 = max(0, loc[0] - tpl.shape[1]), max(0, loc[1] - tpl.shape[0])
        res[y0:loc[1] + tpl.shape[0], x0:loc[0] + tpl.shape[1]] = 0
    return hits


def scan(root, step_sec=0.5):
    tpl = load_tpl()
    out = {}
    for f in clips(root):
        cap = cv2.VideoCapture(f); fps = cap.get(cv2.CAP_PROP_FPS) or 25
        n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)); step = max(1, int(fps * step_sec)); times = []
        for i in range(0, n, step):
            cap.set(cv2.CAP_PROP_POS_FRAMES, i); ok, fr = cap.read()
            if not ok: break
            if find_hits(cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY), tpl): times.append(round(i / fps, 1))
        cap.release()
        rel = os.path.relpath(f, root)
        if times:
            out[rel] = times
            print('  命中 %-60s %5.1fs – %5.1fs（%d 个采样点）' % (rel, times[0], times[-1], len(times)))
        else:
            print('  干净 ' + rel)
    return out


def redact_one(f, tpl):
    cap = cv2.VideoCapture(f); fps = cap.get(cv2.CAP_PROP_FPS) or 25
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)); h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    tmp = f + '.redacted.mp4'
    ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', '%dx%d' % (w, h), '-r', str(fps), '-i', '-',
                           '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp], stdin=subprocess.PIPE)
    th, tw = tpl.shape; covered = 0; total = 0; last = []
    while True:
        ok, fr = cap.read()
        if not ok: break
        total += 1
        hits = find_hits(cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY), tpl)
        # 滚动中的个别帧可能匹配不上：沿用上一帧的位置再盖一次（上一帧有、这一帧没有时），宁可多盖
        use = hits if hits else last
        for (x, y, _) in use:
            y0, y1 = max(0, y - 8), min(h, y + th + 8)
            x0 = max(0, x - 8); x1 = min(w, 1880)          # 从路径起点一直盖到面板右缘：路径后面的半句也一起盖掉
            bg = np.median(fr[y0:y1, x0:x1].reshape(-1, 3), axis=0)   # 盖块里文字像素是少数，中位数≈该行背景色
            fr[y0:y1, x0:x1] = bg.astype(np.uint8)
        if use: covered += 1
        last = hits
        ff.stdin.write(fr.tobytes())
    cap.release(); ff.stdin.close(); ff.wait()
    return tmp, covered, total


def main():
    cmd = sys.argv[1]
    if cmd == 'make-template':
        f, t, x, y, w, h = sys.argv[2], float(sys.argv[3]), *map(int, sys.argv[4:8])
        cap = cv2.VideoCapture(f); cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, fr = cap.read(); cap.release()
        cv2.imencode('.png', fr[y:y + h, x:x + w])[1].tofile(TEMPLATE); print('模板已写：' + TEMPLATE); return
    root = sys.argv[2]
    if cmd == 'scan':
        scan(root); return
    if cmd == 'redact':
        tpl = load_tpl()
        hits = scan(root)
        keep = os.path.join(root, '_含路径原片'); os.makedirs(keep, exist_ok=True)
        for rel in hits:
            f = os.path.join(root, rel)
            tmp, covered, total = redact_one(f, tpl)
            dst = os.path.join(keep, rel.replace(os.sep, '__')); shutil.move(f, dst); shutil.move(tmp, f)
            print('  已打码 %s：%d / %d 帧盖过；原片 → _含路径原片' % (rel, covered, total))
        print('复查：'); left = scan(root)
        print('仍有命中：%d 个片段' % len(left)); sys.exit(1 if left else 0)


if __name__ == '__main__':
    main()

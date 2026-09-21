# -*- coding: utf-8 -*-
"""
redact_row.py — 把成片里"录制者自己操作失误留下的那一行"盖掉（2026-09-22，第 09 集 clip-01）

背景：第 09 集备课时漏填了必填的「每学时分钟数」，第一次点「就这样开始」立刻失败，任务台里留下一行
  「#751 目标直达（AI 铺路） 未成功 · 进度表生成失败：缺少…」。重录时这一行一直挂在画面底部的任务台里。
  它不是教程内容（产品问题另记台账 B6 / B13），而这一段又没法在同一门课上重录（路已经铺完），所以后期盖掉。

做法：逐帧模板匹配定位「未成功」三个字 → 把它所在的整行（整屏宽）盖成任务台底色；另可给固定位置的小块（如「问题 1」红色角标）打补丁。
用法：python redact_row.py <视频> <模板取帧秒> <tx> <ty> <tw> <th> <上延> <下延> [x0,y0,x1,y1 …固定补丁]
"""
import os, sys, subprocess, shutil
import cv2, numpy as np

THR = 0.70


def main():
    f = sys.argv[1]; t = float(sys.argv[2]); tx, ty, tw, th, up, down = map(int, sys.argv[3:9])
    patches = [tuple(map(int, a.split(','))) for a in sys.argv[9:]]
    cap = cv2.VideoCapture(f); fps = cap.get(cv2.CAP_PROP_FPS) or 25
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)); h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, fr = cap.read()
    tpl = cv2.cvtColor(fr[ty:ty + th, tx:tx + tw], cv2.COLOR_BGR2GRAY)
    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
    tmp = f + '.redacted.mp4'
    ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-s', '%dx%d' % (w, h), '-r', str(fps), '-i', '-',
                           '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp], stdin=subprocess.PIPE)
    total = covered = 0; last = None
    while True:
        ok, fr = cap.read()
        if not ok: break
        total += 1
        # 只在任务台区域（画面下 1/4）找，快且不会误伤正文
        y_off = int(h * 0.75)
        res = cv2.matchTemplate(cv2.cvtColor(fr[y_off:, :], cv2.COLOR_BGR2GRAY), tpl, cv2.TM_CCOEFF_NORMED)
        _, mx, _, loc = cv2.minMaxLoc(res)
        hit = (loc[0], loc[1] + y_off) if mx >= THR else last      # 行滑入的过渡帧匹配不上时沿用上一帧位置
        if hit is not None:
            y0, y1 = max(y_off, hit[1] - up), min(h, hit[1] + down)
            bg = np.median(fr[y0:y1, 40:100].reshape(-1, 3), axis=0)    # 行最左侧的空白处＝任务台底色
            fr[y0:y1, 0:1800] = bg.astype(np.uint8)
            y1b = min(y1, 1026)                                          # 右下角「晨报」悬浮钮（y≥1030）留着：右侧计时那一小块只盖到它上沿
            if y1b > y0: fr[y0:y1b, 1800:w] = bg.astype(np.uint8)
            covered += 1
        last = hit if mx >= THR else last
        for (x0, y0, x1, y1) in patches:
            bg = np.median(fr[y0:y1, x1 + 4:x1 + 24].reshape(-1, 3), axis=0)
            fr[y0:y1, x0:x1] = bg.astype(np.uint8)
        ff.stdin.write(fr.tobytes())
    cap.release(); ff.stdin.close(); ff.wait()
    keep = os.path.join(os.path.dirname(os.path.dirname(f)), '_含路径原片'); os.makedirs(keep, exist_ok=True)
    shutil.move(f, os.path.join(keep, os.path.basename(os.path.dirname(f)) + '__' + os.path.basename(f))); shutil.move(tmp, f)
    print('已处理：%d / %d 帧盖过；原片 → _含路径原片' % (covered, total))


if __name__ == '__main__':
    main()

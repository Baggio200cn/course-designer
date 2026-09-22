#!/usr/bin/env bash
# align_episode.sh — 老师真声配音 → 对齐 → 重排画面 → 合成一条（第 00 集流程的一键版）
# 用法：bash scripts/tutorial/align_episode.sh <集号 如 01> <老师配音 mp4> [口播定稿.md]
set -euo pipefail
EP="$1"; SRC="$2"; MD="${3:-D:/驭课教程录屏1909/口播定稿-01至10集.md}"
ROOT="D:/驭课教程录屏1909"; S="D:/DevCache/Temp/claude/C--Users-Zhaol-Desktop-course-designer/2eae8fc5-e6a8-493f-a164-60ad8bd7b6aa/scratchpad/ep${EP}v"
mkdir -p "$S"
ffmpeg -y -loglevel error -i "$SRC" -vn -ac 1 -ar 16000 "$S/voice16k.wav"
ffmpeg -y -loglevel error -i "$SRC" -vn -c:a copy "$S/voice_orig.m4a" 2>/dev/null || ffmpeg -y -loglevel error -i "$SRC" -vn "$S/voice_orig.wav"
AUD="$S/voice_orig.m4a"; [ -s "$AUD" ] || AUD="$S/voice_orig.wav"
PYTHONIOENCODING=utf-8 python scripts/tutorial/transcribe_voice.py "$S/voice16k.wav" "$S/voice" small 2>&1 | grep -v Warning | tail -1
PYTHONIOENCODING=utf-8 python scripts/tutorial/align_voice.py "$MD" "$S/voice.json" "$AUD" "$S/aligned" "$EP"
export YUKE_CUTS_OUT="$ROOT/成片素材-配音对齐版"
PYTHONIOENCODING=utf-8 python scripts/tutorial/build_cuts.py "$MD" "$ROOT" "$EP" "$S/aligned/targets.json"
D=$(ls -d "$YUKE_CUTS_OUT/${EP}-"*/ | head -1)
ffmpeg -y -loglevel error -i "$D/集${EP}-画面轨.mp4" -i "$S/aligned/voice_tight.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -shortest "$D/第${EP}集-画面与真声对齐.mp4"
cp "$S/aligned/对齐报告.md" "$D/"; cp "$S/aligned/voice_tight.wav" "$D/配音-压缩停顿后.wav"
echo "✓ 第 ${EP} 集 → $D"; ffprobe -v error -show_entries format=duration -of csv=p=0 "$D/第${EP}集-画面与真声对齐.mp4"

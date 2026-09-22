# -*- coding: utf-8 -*-
"""transcribe_voice.py — 用 faster-whisper 把老师的配音转成带时间戳的句子（中文），写 JSON + 可读表。
用法：python transcribe_voice.py <16k 单声道 wav> <输出前缀> [模型名 默认 small]"""
import sys, json, io, time
from faster_whisper import WhisperModel

wav, out = sys.argv[1], sys.argv[2]
name = sys.argv[3] if len(sys.argv) > 3 else 'small'
t0 = time.time()
model = WhisperModel(name, device='cpu', compute_type='int8')
segs, info = model.transcribe(wav, language='zh', beam_size=5, word_timestamps=True, vad_filter=True,
                              vad_parameters={'min_silence_duration_ms': 400}, initial_prompt='驭课，进度表，教学设计，课件，讲稿，测验，作业，微课，实施报告，知识点，任务台，确认。')
rows = []
for s in segs:
    rows.append({'start': round(s.start, 2), 'end': round(s.end, 2), 'text': s.text.strip(),
                 'words': [{'w': w.word, 's': round(w.start, 2), 'e': round(w.end, 2)} for w in (s.words or [])]})
json.dump(rows, io.open(out + '.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
io.open(out + '.md', 'w', encoding='utf-8', newline='\n').write('\n'.join('| %7.2f | %7.2f | %s |' % (r['start'], r['end'], r['text']) for r in rows) + '\n')
print('段数 %d，语音总长 %.1f 秒，耗时 %.0f 秒（模型 %s）' % (len(rows), rows[-1]['end'] if rows else 0, time.time() - t0, name))

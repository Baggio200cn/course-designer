# -*- coding: utf-8 -*-
"""narration_xlsx.py — 口播审核稿 .md ⇄ .xlsx
  to-xlsx <md> <xlsx>   把审核稿转成 Excel：每集一个工作表，口播词一列加宽 / 自动换行 / 浅黄底，另留「你的修改意见」列
  to-md   <xlsx> <md>   把老师改过的 Excel 读回来，重新生成审核稿 .md（口播词以 Excel 为准；「你的修改意见」列原样附在后期标注后）
"""
import sys, re, io
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill, Border, Side
from openpyxl.utils import get_column_letter

HEAD_MAP = ['镜头', '片段 · 片内秒数', '画面', '口播词', '后期标注']


def parse_md(path):
    text = io.open(path, encoding='utf-8').read()
    intro = text.split('\n## ')[0]
    eps = []
    for m in re.finditer(r'^## (第 \d\d 集[^\n]*)\n([\s\S]*?)(?=^## |\Z)', text, re.M):
        title, body = m.group(1).strip(), m.group(2)
        rows = [l for l in body.split('\n') if l.startswith('|')]
        if len(rows) < 3: continue
        data = []
        for l in rows[2:]:
            cells = [c.strip() for c in l.strip().strip('|').split('|')]
            if len(cells) >= 5: data.append(cells[:5])
        eps.append((title, data))
    return intro, eps


def to_xlsx(md, out):
    intro, eps = parse_md(md)
    wb = Workbook(); ws0 = wb.active; ws0.title = '说明'
    ws0.column_dimensions['A'].width = 110
    tips = ['驭课视频教程 · 口播审核稿（Excel 版）', '',
            '每集一个工作表；一行一个镜头。只需改 D 列「口播词」（浅黄底），有想法写在 F 列「你的修改意见」。',
            '整行不要的，在 A 列镜头号前加 ×。B、C、E 列是对照信息，不用改。',
            '改完保存，告诉我"改好了"，我读回来按它剪素材。',
            '语速按每秒 4 字估算；"片内秒数"指该片段从 0 开始的时间。']
    for i, t in enumerate(tips, 1):
        ws0.cell(row=i, column=1, value=t); ws0.cell(row=i, column=1).alignment = Alignment(wrap_text=True, vertical='top')
    ws0['A1'].font = Font(bold=True, size=14)
    thin = Side(style='thin', color='CCCCCC'); border = Border(left=thin, right=thin, top=thin, bottom=thin)
    for title, data in eps:
        name = re.sub(r'[\\/*?:\[\]]', '', title.split('（')[0].replace('第 ', '').replace(' 集 · ', ' '))[:28]
        ws = wb.create_sheet(name)
        ws.append([title]); ws['A1'].font = Font(bold=True, size=13); ws.merge_cells('A1:F1')
        ws.append(HEAD_MAP + ['你的修改意见'])
        for c in range(1, 7):
            cell = ws.cell(row=2, column=c); cell.font = Font(bold=True, color='FFFFFF'); cell.fill = PatternFill('solid', fgColor='2F5597'); cell.alignment = Alignment(vertical='center', horizontal='center'); cell.border = border
        for r in data:
            ws.append(r + [''])
        widths = [7, 20, 34, 70, 26, 30]
        for i, w in enumerate(widths, 1): ws.column_dimensions[get_column_letter(i)].width = w
        for row in ws.iter_rows(min_row=3, max_col=6):
            for cell in row:
                cell.alignment = Alignment(wrap_text=True, vertical='top'); cell.border = border
            row[3].fill = PatternFill('solid', fgColor='FFF9DB'); row[3].font = Font(size=12)
            row[5].fill = PatternFill('solid', fgColor='EEF5FF')
            n = max(len(str(row[3].value or '')) // 30, len(str(row[2].value or '')) // 16, 1)
            ws.row_dimensions[row[0].row].height = 18 * (n + 1)
        ws.freeze_panes = 'A3'
        ws.sheet_view.zoomScale = 110
    wb.save(out); print('已写：' + out + '（%d 集）' % len(eps))


def to_md(xlsx, out_md, src_md):
    intro, eps = parse_md(src_md)
    wb = load_workbook(xlsx)
    lines = [intro.rstrip(), '']
    changed = 0
    for title, data in eps:
        name = re.sub(r'[\\/*?:\[\]]', '', title.split('（')[0].replace('第 ', '').replace(' 集 · ', ' '))[:28]
        ws = wb[name]
        lines += ['---', '', '## ' + title, '', '| ' + ' | '.join(HEAD_MAP) + ' |', '|---|---|---|---|---|']
        for row in ws.iter_rows(min_row=3, max_col=6, values_only=True):
            if not row[0] and not row[3]: continue
            cells = [str(x or '').replace('\n', '<br>').replace('|', '｜').strip() for x in row]
            if cells[5]: cells[4] = (cells[4] + ' ' if cells[4] else '') + '【老师：' + cells[5] + '】'
            orig = next((d for d in data if d[0] == cells[0]), None)
            if not orig or orig[3] != cells[3]: changed += 1
            lines.append('| ' + ' | '.join(cells[:5]) + ' |')
        lines.append('')
    io.open(out_md, 'w', encoding='utf-8', newline='\n').write('\n'.join(lines))
    print('已写：%s（口播词有改动 / 新增 %d 行）' % (out_md, changed))


if __name__ == '__main__':
    if sys.argv[1] == 'to-xlsx': to_xlsx(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == 'to-md': to_md(sys.argv[2], sys.argv[3], sys.argv[4])

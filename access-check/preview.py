"""Small static preview of the default report for GitHub."""
import json
from report import HERE, LABELS, collect

orders = collect(json.loads((HERE / 'example.json').read_text(encoding='utf-8')), '10:05:00')
ink, mint, orange, blue, grey = '#20224D', '#08765A', '#AF4129', '#5143D6', '#5E6280'
svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="840" height="474" viewBox="0 0 840 474" role="img">',
       '<title>От оплаты до доступа. Вымышленные данные по десяти заказам, срок тридцать секунд.</title>',
       '<rect width="840" height="474" fill="white" rx="18"/>',
       '<g font-family="Arial, sans-serif">']


def text(x, y, label, color=ink, size=16, weight=400, anchor='start'):
    svg.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" fill="{color}" text-anchor="{anchor}">{label}</text>')


text(28, 39, 'От оплаты до доступа', size=25, weight=700)
text(810, 36, 'Учебные данные · 10:05:00', grey, 15, anchor='end')
text(28, 78, 'Заказ', grey, 14)
text(628, 78, 'Время', grey, 14, anchor='end')
text(670, 78, 'Статус', grey, 14)
for mark in range(0, 61, 15):
    x = 120 + mark*7
    color = blue if mark == 30 else '#DCDEEC'
    dash = 'stroke-dasharray="5 3"' if mark == 30 else ''
    text(x, 78, f'{mark} с', blue if mark==30 else grey, 14, 700 if mark==30 else 400, 'middle')
    svg.append(f'<path d="M{x} 90v312" stroke="{color}" {dash}/>')
for n, item in enumerate(orders):
    y = 102+n*32
    flag = item['states'][30]
    color = {'ok':mint, 'late':orange, 'missing':orange, 'wait':grey}[flag]
    end = 120 + item['seconds']*7
    dash = 'stroke-dasharray="6 6"' if not item['granted'] else ''
    fill = 'white' if dash else color
    text(28,y+5,item['ref'])
    svg.append(f'<path d="M120 {y}H{end}" stroke="{color}" {dash} stroke-linecap="round" stroke-width="4"/>')
    svg.append(f'<circle cx="{end}" cy="{y}" r="4.5" stroke="{color}" fill="{fill}" stroke-width="2"/>')
    text(628,y+5,f"{item['seconds']} с",weight=600,anchor='end')
    text(670,y+5,LABELS[flag],color)
text(28, 444, 'Пунктирная полоса — выдача пока не подтверждена. Срок выдачи — 30 секунд.',grey,16)
svg.append('</g></svg>')
(HERE / 'preview.svg').write_text('\n'.join(svg)+'\n', encoding='utf-8')


import json
import re
import sys

sys.path.insert(0, sys.argv[1] + '/acceptance')
from xlsx_expect import parse_xlsx

xlsx_path = sys.argv[2]
out = {'ok': False}
try:
    wb = parse_xlsx(open(xlsx_path, 'rb').read())
    s = wb['月报']
    headers = [s.text('%s3' % c) for c in 'ABCDEFGH']
    rows = []
    for r in range(4, 7):
        rows.append([
            s.text('A%d' % r), s.text('B%d' % r), s.text('C%d' % r),
            s.number('D%d' % r), s.number('E%d' % r), s.number('F%d' % r),
            s.number('G%d' % r), s.number('H%d' % r),
        ])
    total = [s.text('A7'), s.number('D7'), s.number('E7'), s.number('F7'), s.number('G7'), s.number('H7')]
    formats = {}
    for r in (4, 5, 6, 7):
        cell = s.cell('H%d' % r)
        formats['H%d' % r] = cell.num_fmt if cell else ''
    checks = {
        '只能有一个工作表且名为月报': list(wb) == ['月报'],
        '标题与统计口径': (
            s.text('A1') == '职工考勤月报'
            and s.text('A2') == '统计月份：2026-12'
            and s.text('C2') == '部门：全体'
            and s.text('E2') == '统计截止：2026-12-27'
        ),
        '生成时间格式': bool(re.match(r'^生成时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$', s.text('G2') or '')),
        '加班口径说明': s.text('H2') == '加班小时数仅含已批准且打卡可核定的时长；缺卡待核实、待审批不计入。',
        '表头八列': headers == ['工号', '姓名', '部门', '应到天数', '迟到次数', '早退次数', '请假天数', '加班小时数'],
        '数据行 E01/E02/E03': rows == [
            ['E01', '林青', '运营部', 18, 3, 1, 1, 0.07],
            ['E02', '周宁', '运营部', 19, 3, 2, 0, 0.0],
            ['E03', '陈雨', '研发部', 18, 1, 1, 1, 0.0],
        ],
        '合计行': total[0] == '合计' and total[1:6] == [55, 7, 4, 2, 0.07],
        '加班小时两位小数格式': all('0.00' in (formats[k] or '') for k in ('H4', 'H5', 'H6', 'H7')),
        '最大行为 7': s.max_row() == 7,
    }
    out = {
        'ok': all(checks.values()),
        'checks': checks,
        'headers': headers,
        'rows': rows,
        'total': total,
        'formats': formats,
    }
except Exception as exc:
    out = {'ok': False, 'error': '%s: %s' % (type(exc).__name__, exc)}
print(json.dumps(out, ensure_ascii=False))

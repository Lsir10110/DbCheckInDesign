'use strict';
/*
 * 联调测试阶段 4：P0 扩展（A22–A26）浏览器工作流验收。
 *
 * 前置（由 run_acceptance.sh step 9b 或手工准备）：
 *   - 隔离 MySQL + seed05（2026-12 月演示数据），服务端时钟 2026-12-28T10:00:00+08:00
 *   - ACC_BASE 指向隔离 API（默认 http://127.0.0.1:18181），不触碰共享 3307/8080
 * 覆盖：工作台/异常与日详情、审批合并与多日假/加班审批、Excel 下载与单元格/格式校验、
 *       重置密码与一次性临时密码、强制改密与受限会话、员工新建/撤回申请、账户改密、
 *       375/768/1024/1440 响应式、键盘可达与焦点可见、prefers-reduced-motion、控制台/网络诊断。
 * 说明：本脚本不修改实现；对实现缺陷只如实记录并按失败退出。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BASE = (process.env.ACC_BASE || 'http://127.0.0.1:18181').replace(/\/$/, '');
const API_BASE = BASE + '/api/v1';
const OUT = path.resolve(process.env.ACC_STAGE4_DIR || path.join(__dirname, 'evidence', 'ui-stage4'));
fs.mkdirSync(OUT, { recursive: true });

// Chromium 系统库（与 run_acceptance.sh / ui_acceptance.cjs 保持一致）；Playwright 子进程继承本进程环境。
const PLAYWRIGHT_LIBS =
  process.env.PLAYWRIGHT_LIBS || '/home/lsir/.local/share/oj-playwright/usr/lib/x86_64-linux-gnu';
if (fs.existsSync(PLAYWRIGHT_LIBS)) {
  const cur = process.env.LD_LIBRARY_PATH || '';
  if (!cur.split(':').includes(PLAYWRIGHT_LIBS)) {
    process.env.LD_LIBRARY_PATH = cur ? `${PLAYWRIGHT_LIBS}:${cur}` : PLAYWRIGHT_LIBS;
  }
}

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    '/home/lsir/.local/share/pnpm/global/5/node_modules/playwright',
    '/home/lsir/.local/lib/node_modules/@playwright/cli/node_modules/playwright',
  ].filter(Boolean);
  const errors = [];
  for (const c of candidates) {
    try {
      return require(c);
    } catch (e) {
      errors.push(`${c}: ${e.message}`);
    }
  }
  console.error('无法加载 Playwright 模块：\n' + errors.join('\n'));
  process.exit(2);
}
const { chromium } = loadPlaywright();

const NEW_PW = { e02: 'E02New@2026!', e01: 'E01New@2026!' };
const SECRETS = new Set([NEW_PW.e02, NEW_PW.e01]);
let e02TempPassword = null;

function redact(value) {
  let s = String(value);
  for (const secret of SECRETS) {
    if (secret) s = s.split(secret).join('***');
  }
  return s;
}

function assert(cond, message) {
  if (!cond) throw new Error(message || '断言失败');
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function waitUntil(fn, desc, timeout = 12000, interval = 120) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e.message;
    }
    await sleep(interval);
  }
  throw new Error('等待超时：' + desc + (last ? `（最后状态：${String(last).slice(0, 200)}）` : ''));
}

const diag = {
  consoleAll: [],
  consoleErrors: [],
  pageErrors: [],
  requestFailed: [],
  requests: [],
  httpErrors: [],
};
function attach(page, label) {
  page.on('console', (msg) => {
    const text = msg.text();
    const loc = typeof msg.location === 'function' ? msg.location() : {};
    const entry = { label, type: msg.type(), text, url: (loc && loc.url) || '' };
    diag.consoleAll.push(entry);
    if (msg.type() === 'error') diag.consoleErrors.push(entry);
  });
  page.on('pageerror', (err) => {
    diag.pageErrors.push({ label, message: String((err && err.stack) || err) });
  });
  page.on('request', (req) => {
    diag.requests.push({ label, method: req.method(), url: redact(req.url()) });
  });
  page.on('requestfailed', (req) => {
    diag.requestFailed.push({
      label,
      method: req.method(),
      url: redact(req.url()),
      failure: (req.failure() && req.failure().errorText) || 'unknown',
    });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      diag.httpErrors.push({
        label,
        method: res.request().method(),
        url: redact(res.url()),
        status: res.status(),
      });
    }
  });
}

function cookieHeader(cookies) {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}
async function apiGet(page, apiPath) {
  const cookies = await page.context().cookies(BASE);
  const res = await fetch(API_BASE + apiPath, {
    headers: { Accept: 'application/json', Cookie: cookieHeader(cookies) },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {
    /* 保留 null */
  }
  return { status: res.status, json };
}
async function rawRequest(method, apiPath, opts = {}) {
  const headers = { Accept: 'application/json', Origin: BASE, Referer: BASE + '/' };
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(API_BASE + apiPath, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {
    /* 保留 null */
  }
  return { status: res.status, json };
}
function rawLogin(username, password) {
  return rawRequest('POST', '/session', { body: { username, password } });
}

const results = [];
const screenshots = [];
function shotPath(name) {
  return path.join(OUT, name.endsWith('.png') ? name : name + '.png');
}
async function shot(page, name, opts = {}) {
  const target = shotPath(name);
  await page.screenshot({
    path: target,
    fullPage: !!opts.fullPage,
    mask: opts.mask || [],
    timeout: 15000,
  });
  screenshots.push(path.basename(target));
}

async function step(name, fn, getPage) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('PASS  ' + name);
  } catch (e) {
    const msg = redact(String((e && e.message) || e)).slice(0, 1800);
    results.push({ name, ok: false, error: msg });
    console.log('FAIL  ' + name + ' :: ' + msg);
    let page = null;
    try {
      page = getPage ? getPage() : null;
    } catch (_) {
      page = null;
    }
    if (page && !page.isClosed()) {
      const shotName = `fail-${String(results.length).padStart(2, '0')}.png`;
      try {
        await page.keyboard.press('Escape').catch(() => {});
        await page.screenshot({ path: shotPath(shotName), fullPage: false, timeout: 8000 });
        screenshots.push(shotName);
      } catch (_) {
        /* 忽略失败截图异常 */
      }
    }
  }
}

async function waitPath(page, expectedPath) {
  await page.waitForURL((url) => url.pathname === expectedPath, { timeout: 15000 });
}
async function gotoPath(page, p) {
  await page.goto(BASE + p, { waitUntil: 'domcontentloaded', timeout: 15000 });
}
async function heading(page, name) {
  return page.getByRole('heading', { name, level: 1 });
}
async function waitHeading(page, name) {
  await (await heading(page, name)).waitFor({ state: 'visible', timeout: 15000 });
}
async function uiLogin(page, username, password, expectedPath) {
  await gotoPath(page, '/login');
  await page.locator('#login-username').waitFor({ state: 'visible', timeout: 12000 });
  await page.fill('#login-username', username);
  await page.fill('#login-password', password);
  await page.locator('form button[type="submit"]').click();
  await waitPath(page, expectedPath);
}
async function navClick(page, label) {
  const nav = page.locator('nav[aria-label="主导航"]');
  await nav.getByRole('link', { name: new RegExp(label) }).first().click();
}
async function waitCount(locator, expected, desc, timeout = 12000) {
  await waitUntil(async () => (await locator.count()) === expected, desc, timeout);
}
async function closeOverlays(page) {
  for (let i = 0; i < 4; i += 1) {
    const visible = await page.locator('[role="dialog"]:visible').count().catch(() => 0);
    if (visible === 0) return;
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(250);
  }
  await waitUntil(
    async () => (await page.locator('[role="dialog"]:visible').count().catch(() => 0)) === 0,
    '弹层未能全部关闭',
    4000,
  );
}
async function pickToggle(page, groupLabel, text) {
  const group = page.locator(`[aria-label="${groupLabel}"]`);
  await group.waitFor({ state: 'visible', timeout: 12000 });
  const item = group.locator('button, [role="radio"]').filter({ hasText: text }).first();
  await item.click();
}
async function checkNoOverflow(page, label) {
  const m = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    bw: document.body.scrollWidth,
  }));
  assert(
    m.sw <= m.iw + 1 && m.bw <= m.iw + 1,
    `${label} 出现横向溢出：documentElement=${m.sw} body=${m.bw} viewport=${m.iw}`,
  );
  return m;
}

async function createPage(browser, label, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    locale: 'zh-CN',
    ...opts,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  attach(page, label);
  return { ctx, page };
}

const XLSX_VERIFY_PY = String.raw`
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
`;

async function verifyExport(adminPage) {
  const btn = adminPage.getByRole('button', { name: /导出 Excel/ });
  await waitUntil(async () => await btn.isEnabled().catch(() => false), '导出 Excel 按钮应可用', 12000);
  const [download] = await Promise.all([
    adminPage.waitForEvent('download', { timeout: 25000 }),
    btn.click(),
  ]);
  const filename = download.suggestedFilename();
  assert(filename === 'attendance-monthly-2026-12.xlsx', `下载文件名不符：${filename}`);
  const xlsxPath = path.join(OUT, 'export-attendance-monthly-2026-12.xlsx');
  await download.saveAs(xlsxPath);
  const data = fs.readFileSync(xlsxPath);
  assert(data.length > 1000, `下载文件过小：${data.length} 字节`);
  assert(data.slice(0, 2).toString('latin1') === 'PK', '导出文件不是 ZIP（缺少 PK 魔数）');

  const verifier = path.join(OUT, 'verify_export.py');
  fs.writeFileSync(verifier, XLSX_VERIFY_PY, 'utf8');
  const proc = spawnSync('python3', [verifier, ROOT, xlsxPath], { encoding: 'utf8' });
  if (proc.status !== 0) {
    throw new Error('xlsx 校验脚本失败：' + String(proc.stderr || proc.stdout).slice(0, 500));
  }
  let parsed;
  try {
    const lastLine = String(proc.stdout || '')
      .trim()
      .split('\n')
      .pop();
    parsed = JSON.parse(lastLine);
  } catch (_) {
    throw new Error('xlsx 校验输出无法解析：' + String(proc.stdout || '').slice(0, 300));
  }
  assert(
    parsed.ok === true,
    'xlsx 结构/内容校验失败：' + JSON.stringify(parsed.checks || parsed),
  );
  return { filename, xlsxPath, parsed };
}

const ALL = [];
async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  let adminCtx = null;
  let adminPage = null;
  let e02OldCtx = null;
  let e01Ctx = null;
  let e01Page = null;
  try {
    // ------------------------------------------------------------------
    // A24 工作台基线（管理员落地页）
    // ------------------------------------------------------------------
    await step(
      'A24 管理员登录落地 /dashboard；summary API 与 KPI/待审/趋势基线',
      async () => {
        const p = await createPage(browser, 'admin');
        adminCtx = p.ctx;
        adminPage = p.page;
        await uiLogin(adminPage, 'admin', 'Admin@12345', '/dashboard');
        await waitHeading(adminPage, '工作台');
        await adminPage.locator('a[aria-label="查看待审批申请，共 6 条"]').waitFor({ state: 'visible' });

        const s = await apiGet(adminPage, '/dashboard/summary');
        assert(s.status === 200, `summary HTTP ${s.status}`);
        const d = s.json && s.json.data;
        assert(
          d &&
            d.date === '2026-12-28' &&
            d.is_workday === true &&
            d.expected_today === 3 &&
            d.punched_in_today === 2 &&
            d.on_leave_today === 0 &&
            d.pending_approvals === 6,
          'summary 基线不符：' + JSON.stringify(d),
        );
        const pb = d.pending_breakdown || {};
        assert(
          pb.leave === 2 && pb.fix === 3 && pb.overtime === 1,
          'pending_breakdown 不符：' + JSON.stringify(pb),
        );
        const lbt = d.on_leave_by_type || {};
        assert(
          lbt.personal === 0 && lbt.sick === 0 && lbt.annual === 0,
          'on_leave_by_type 不符：' + JSON.stringify(lbt),
        );

        const kpi = adminPage.locator('[aria-label="今日出勤指标"]');
        const kpiText = await kpi.innerText();
        assert(
          kpiText.includes('今日应到') &&
            kpiText.includes('已打上班卡') &&
            kpiText.includes('请假人数') &&
            kpiText.includes('2 / 3') &&
            kpiText.includes('事假 0 · 病假 0 · 年假 0'),
          'KPI 区文案/数值不符：' + JSON.stringify(kpiText),
        );
        const bodyText = await adminPage.locator('body').innerText();
        assert(bodyText.includes('请假 2 · 补卡 3 · 加班 1'), '待审批明细 hint 不符');
        const trend = adminPage.locator('button[aria-label*="12月22日"][aria-label*="出勤率"]');
        const trendLabel = await trend.getAttribute('aria-label');
        assert(
          trendLabel && /33\.33%/.test(trendLabel) && /异常 2 人/.test(trendLabel),
          '趋势数据点 aria-label 不符：' + trendLabel,
        );
        await shot(adminPage, '1440-admin-dashboard.png', { fullPage: true });
      },
      () => adminPage,
    );

    await step(
      'A24 趋势点 12/22 → 异常名单（E02 缺勤、E03 缺上班卡）→ 日详情 → Esc 关闭',
      async () => {
        assert(adminPage, '管理员页面不可用');
        await adminPage.locator('button[aria-label*="12月22日"][aria-label*="出勤率"]').click();
        const view = adminPage.locator('button[aria-label*="12月22日"][aria-label*="异常职工名单"]');
        await view.waitFor({ state: 'visible' });
        assert(((await view.getAttribute('aria-label')) || '').includes('共 2 人'), '异常名单入口人数不符');
        await view.click();
        await (await adminPage.getByRole('heading', { name: '异常职工名单' })).waitFor({
          state: 'visible',
        });
        await waitUntil(async () => {
          const txt = await adminPage.locator('[role="dialog"]').first().innerText().catch(() => '');
          return txt.includes('周宁') && txt.includes('陈雨');
        }, '异常名单应加载出周宁（ABSENT）与陈雨（MISSING）');
        await shot(adminPage, '1440-admin-abnormal-sheet.png', { fullPage: false });
        await adminPage.getByRole('button').filter({ hasText: '周宁' }).first().click();
        await adminPage.getByText('原始卡与有效卡').first().waitFor({ state: 'visible' });
        await shot(adminPage, '1440-admin-day-detail.png', { fullPage: false });
        await closeOverlays(adminPage);
      },
      () => adminPage,
    );

    // ------------------------------------------------------------------
    // 员工旧会话（用于验证重置/改密后全部会话撤销）
    // ------------------------------------------------------------------
    await step(
      'A20/A26 重置前用旧密码登录 E02，保留旧会话用于撤销验证',
      async () => {
        const p = await createPage(browser, 'e02-old');
        e02OldCtx = p.ctx;
        await uiLogin(p.page, 'e02', 'Emp@123456', '/today');
        await p.page.getByText('服务器时间').first().waitFor({ state: 'visible' });
        await shot(p.page, '1440-e02-old-session-today.png', { fullPage: true });
      },
      () => null,
    );

    // ------------------------------------------------------------------
    // A25 月度报表与导出（审批前基线）
    // ------------------------------------------------------------------
    await step(
      'A25 月度报表基线；导出 Excel 下载 → xlsx 结构/表头/数据行/合计/格式校验',
      async () => {
        assert(adminPage, '管理员页面不可用');
        await navClick(adminPage, '月度报表');
        await waitHeading(adminPage, '月度报表');

        const m = await apiGet(adminPage, '/reports/monthly?month=2026-12');
        assert(m.status === 200, `月报 HTTP ${m.status}`);
        const md = m.json && m.json.data;
        assert(md && md.cutoff_date === '2026-12-27', '月报截止日应为 2026-12-27');
        const rows = md.rows || [];
        assert(
          rows.length === 3 &&
            rows.map((r) => r.employee_no).join(',') === 'E01,E02,E03' &&
            rows.map((r) => r.expected_days).join(',') === '18,19,18',
          '月报行/应到天数不符：' + JSON.stringify(rows.map((r) => [r.employee_no, r.expected_days])),
        );
        const tot = md.totals || {};
        assert(
          tot.overtime_minutes === 4 && Number(tot.overtime_hours) === 0.07,
          '月报合计加班不符：' + JSON.stringify({ minutes: tot.overtime_minutes, hours: tot.overtime_hours }),
        );
        const bodyText = await adminPage.locator('body').innerText();
        assert(bodyText.includes('加班（小时）'), '管理员月报页缺少“加班（小时）”列');
        await shot(adminPage, '1440-reports-baseline.png', { fullPage: true });

        const exp = await verifyExport(adminPage);
        console.log('      导出文件：' + path.basename(exp.xlsxPath));
        await shot(adminPage, '1440-reports-exported.png', { fullPage: false });
      },
      () => adminPage,
    );

    // ------------------------------------------------------------------
    // A23/A22 审批队列：合并列表、类型筛选、加班核定、多日假整组审批
    // ------------------------------------------------------------------
    await step(
      'A23/A22 审批队列合并筛选：待审 6 条 → 加班 1 / 请假与补卡 5 / 全部 6',
      async () => {
        assert(adminPage, '管理员页面不可用');
        await navClick(adminPage, '审批队列');
        await waitHeading(adminPage, '审批队列');
        await adminPage.locator('[aria-label="按申请类型筛选"]').waitFor({ state: 'visible' });
        await waitCount(adminPage.locator('article'), 6, '审批队列应加载出 6 条待审申请');
        await pickToggle(adminPage, '按申请类型筛选', '加班');
        await waitCount(adminPage.locator('article'), 1, '筛选“加班”后应剩 1 条待审');
        const otText = await adminPage.locator('article').first().innerText();
        assert(
          otText.includes('周宁') && otText.includes('12月23日') && /18:30[–-]20:00/.test(otText),
          '加班待审行内容不符：' + otText.slice(0, 160),
        );
        await shot(adminPage, '1440-approvals-filter-overtime.png', { fullPage: true });
        await pickToggle(adminPage, '按申请类型筛选', '请假与补卡');
        await waitCount(adminPage.locator('article'), 5, '筛选“请假与补卡”后应剩 5 条待审');
        await pickToggle(adminPage, '按申请类型筛选', '全部类型');
        await waitCount(adminPage.locator('article'), 6, '“全部类型”应恢复 6 条待审');
        await pickToggle(adminPage, '按申请类型筛选', '加班');
        await waitCount(adminPage.locator('article'), 1, '重新筛选“加班”应为 1 条');
      },
      () => adminPage,
    );

    await step(
      'A23 审批 9303 加班：弹窗显示有效卡口径 → 通过 → VERIFIED 且 0 分钟 → 待审数 5',
      async () => {
        assert(adminPage, '管理员页面不可用');
        const row = adminPage.locator('article').filter({ hasText: '周宁' }).filter({ hasText: '12月23日' }).first();
        await row.getByRole('button', { name: /审阅/ }).click();
        const dialog = adminPage.getByRole('dialog').filter({ hasText: '审阅加班申请 #9303' });
        await dialog.waitFor({ state: 'visible' });
        const dlgText = await dialog.innerText();
        assert(dlgText.includes('当前有效卡与核定口径'), '加班审批弹窗缺少有效卡核定说明');
        await shot(adminPage, '1440-approvals-overtime-review.png', { fullPage: false });
        await dialog.getByRole('button', { name: '通过并生效' }).click();
        await dialog.waitFor({ state: 'hidden' });
        await waitCount(adminPage.locator('article'), 0, '通过 9303 后待审加班应为 0');

        const ot = await apiGet(adminPage, '/overtime-requests?month=2026-12&size=100');
        assert(ot.status === 200, `加班列表 HTTP ${ot.status}`);
        const item = ((ot.json && ot.json.data && ot.json.data.items) || []).find(
          (x) => String(x.id) === '9303',
        );
        assert(item, '加班列表未找到 9303');
        assert(
          item.status === 'APPROVED' &&
            item.verification_status === 'VERIFIED' &&
            item.overtime_minutes === 0 &&
            Number(item.overtime_hours) === 0,
          '9303 审批后核定结果不符：' +
            JSON.stringify({
              status: item.status,
              verification: item.verification_status,
              minutes: item.overtime_minutes,
              hours: item.overtime_hours,
            }),
        );
        const s = await apiGet(adminPage, '/dashboard/summary');
        assert(s.json && s.json.data.pending_approvals === 5, '审批 9303 后待审总数应为 5');
      },
      () => adminPage,
    );

    await step(
      'A22 审批 9201 多日年假：整组 3 个工作日/逐日冲突检查 3 项 → 通过 → 待审数 4',
      async () => {
        assert(adminPage, '管理员页面不可用');
        await pickToggle(adminPage, '按申请类型筛选', '请假与补卡');
        await waitCount(adminPage.locator('article'), 5, '审批 9303 后待审“请假与补卡”应为 5 条');
        const row = adminPage
          .locator('article')
          .filter({ hasText: '周宁' })
          .filter({ hasText: '12月29日–12月31日' })
          .first();
        await row.waitFor({ state: 'visible' });
        await row.getByRole('button', { name: /审阅/ }).click();
        const dialog = adminPage.getByRole('dialog').filter({ hasText: '审阅申请 #9201' });
        await dialog.waitFor({ state: 'visible' });
        const dlgText = await dialog.innerText();
        assert(dlgText.includes('整组请假范围与计入工作日'), '多日假审批弹窗缺少整组工作日说明');
        assert(/共 3 个工作日/.test(dlgText), '多日假审批弹窗应显示共 3 个工作日');
        await dialog.getByRole('button', { name: '逐日冲突检查' }).click();
        const conflict = dialog.locator('ul[aria-label="逐日冲突检查结果"]');
        await conflict.waitFor({ state: 'visible' });
        await waitUntil(async () => (await conflict.locator('li').count()) === 3, '逐日冲突检查应列出 3 天');
        await shot(adminPage, '1440-approvals-multiday-review.png', { fullPage: false });
        await dialog.getByRole('button', { name: '通过并生效' }).click();
        await dialog.waitFor({ state: 'hidden' });
        await waitCount(adminPage.locator('article'), 4, '通过 9201 后待审“请假与补卡”应为 4 条');

        const reqs = await apiGet(adminPage, '/requests?month=2026-12&size=100');
        assert(reqs.status === 200, `申请列表 HTTP ${reqs.status}`);
        const r9201 = ((reqs.json && reqs.json.data && reqs.json.data.items) || []).find(
          (x) => String(x.id) === '9201',
        );
        assert(
          r9201 &&
            r9201.status === 'APPROVED' &&
            Array.isArray(r9201.work_dates) &&
            r9201.work_dates.length === 3,
          '9201 审批后状态/工作日数不符：' + JSON.stringify(r9201 && { status: r9201.status, work_dates: r9201.work_dates }),
        );
        const s = await apiGet(adminPage, '/dashboard/summary');
        assert(s.json && s.json.data.pending_approvals === 4, '审批 9201 后待审总数应为 4');
        await shot(adminPage, '1440-approvals-after-approvals.png', { fullPage: true });
      },
      () => adminPage,
    );

    // ------------------------------------------------------------------
    // A26 管理员重置员工密码 → 一次性临时密码 → 强制改密
    // ------------------------------------------------------------------
    await step(
      'A26 基础资料重置 E02 密码：12 位临时密码仅显示一次、不泄露到 URL/存储/控制台，旧会话被撤销',
      async () => {
        assert(adminPage, '管理员页面不可用');
        await navClick(adminPage, '基础资料');
        await waitHeading(adminPage, '基础资料');
        await adminPage.getByRole('tab', { name: /人员/ }).click();
        const search = adminPage.locator('[aria-label="搜索人员"]');
        await search.waitFor({ state: 'visible' });
        await search.fill('E02');
        await waitUntil(
          async () => (await adminPage.getByRole('button', { name: '重置密码' }).count()) === 1,
          '搜索 E02 后应仅剩一个“重置密码”按钮',
        );
        await shot(adminPage, '1440-base-reset-entry.png', { fullPage: true });
        await adminPage.getByRole('button', { name: '重置密码' }).first().click();
        // 注意：确认后同一弹窗就地切到“临时密码已生成”，原标题“重置密码”随之消失，
        // 因此不能用 hasText:'重置密码' 过滤定位器，否则会在切换后失配。
        const dialog = adminPage.getByRole('dialog').last();
        await dialog.waitFor({ state: 'visible' });
        assert((await dialog.innerText()).includes('重置密码'), '未出现重置确认弹窗');
        await shot(adminPage, '1440-base-reset-confirm.png', { fullPage: false });
        await dialog.getByRole('button', { name: '确认重置' }).click();
        await waitUntil(
          async () => (await dialog.innerText()).includes('临时密码已生成'),
          '确认重置后应显示“临时密码已生成”',
        );
        const monoTexts = (await dialog.locator('div.font-mono').allInnerTexts()).map((s) => s.trim());
        const tempIdx = monoTexts.findIndex((s) => /^[A-Za-z0-9]{12}$/.test(s));
        assert(
          tempIdx >= 0,
          '未在重置弹窗找到 12 位临时密码（font-mono 文本长度：' + JSON.stringify(monoTexts.map((s) => s.length)) + '）',
        );
        const temp = monoTexts[tempIdx];
        assert(/[A-Z]/.test(temp) && /[a-z]/.test(temp) && /\d/.test(temp), '临时密码需包含大小写字母与数字');
        e02TempPassword = temp;
        SECRETS.add(temp);
        assert(!adminPage.url().includes(temp), '临时密码不应出现在 URL 中');
        const tempLocator = dialog.locator('div.font-mono').nth(tempIdx);
        await shot(adminPage, '1440-base-temp-password-masked.png', {
          mask: [tempLocator],
          fullPage: false,
        });
        await dialog.getByRole('button', { name: '完成' }).click();
        await dialog.waitFor({ state: 'hidden' });
        const bodyAfter = await adminPage.locator('body').innerText();
        assert(!bodyAfter.includes(temp), '关闭弹窗后页面仍包含临时密码');
        const storage = await adminPage.evaluate(
          () => JSON.stringify(localStorage) + '|' + JSON.stringify(sessionStorage),
        );
        assert(!storage.includes(temp), 'localStorage/sessionStorage 不应保存临时密码');
        assert(!adminPage.url().includes(temp), '临时密码不应残留在 URL');
        assert(!diag.consoleAll.some((m) => m.text.includes(temp)), '控制台输出不应包含临时密码');
        assert(
          !diag.httpErrors.some((m) => String(m.url || '').includes(temp)),
          '请求 URL 不应包含临时密码',
        );

        assert(e02OldCtx, 'E02 旧会话未建立，无法验证重置撤销会话');
        const oldCookies = await e02OldCtx.cookies(BASE);
        const oldSession = await rawRequest('GET', '/session', { cookie: cookieHeader(oldCookies) });
        assert(
          oldSession.status === 401 &&
            oldSession.json &&
            oldSession.json.code === 'SESSION_EXPIRED',
          '重置后旧会话应返回 401 SESSION_EXPIRED，实际 ' +
            oldSession.status +
            ' ' +
            JSON.stringify(oldSession.json),
        );
      },
      () => adminPage,
    );

    await step(
      'A26 临时密码登录 → 强制改密页 → 受限会话 403 PASSWORD_CHANGE_REQUIRED → 新密码生效、旧/临时密码失效',
      async () => {
        assert(e02TempPassword, '尚未取得 E02 临时密码');
        const p = await createPage(browser, 'e02-forced');
        try {
          await uiLogin(p.page, 'e02', e02TempPassword, '/change-password');
          await waitHeading(p.page, '修改密码');
          const bodyText = await p.page.locator('body').innerText();
          assert(
            bodyText.includes('当前使用的是管理员发放的临时密码，请先设置自己的密码，再继续使用系统。'),
            '强制改密提示文案缺失',
          );
          const sess = await apiGet(p.page, '/session');
          assert(
            sess.status === 200 && sess.json && sess.json.data.must_change_password === true,
            '受限会话 GET /session 的 must_change_password 应为 true',
          );
          const blocked = await rawRequest('GET', '/requests?month=2026-12', {
            cookie: cookieHeader(await p.ctx.cookies(BASE)),
          });
          assert(
            blocked.status === 403 &&
              blocked.json &&
              blocked.json.code === 'PASSWORD_CHANGE_REQUIRED',
            '受限会话访问 /requests 应为 403 PASSWORD_CHANGE_REQUIRED，实际 ' +
              blocked.status +
              ' ' +
              JSON.stringify(blocked.json),
          );
          await shot(p.page, '1440-change-password-forced.png', { fullPage: true });

          await p.page.fill('#change-old-password', e02TempPassword);
          await p.page.fill('#change-new-password', NEW_PW.e02);
          await p.page.fill('#change-confirm-password', NEW_PW.e02);
          await p.page.getByRole('button', { name: '修改密码并重新登录' }).click();
          await waitPath(p.page, '/login');

          const oldPreset = await rawLogin('e02', 'Emp@123456');
          assert(oldPreset.status === 401, `改密后旧密码应 401，实际 ${oldPreset.status}`);
          const oldTemp = await rawLogin('e02', e02TempPassword);
          assert(oldTemp.status === 401, `改密后临时密码应 401，实际 ${oldTemp.status}`);
          const fresh = await rawLogin('e02', NEW_PW.e02);
          assert(fresh.status === 200, `改密后新密码应可登录，实际 ${fresh.status}`);

          await uiLogin(p.page, 'e02', NEW_PW.e02, '/today');
          await p.page.getByText('服务器时间').first().waitFor({ state: 'visible' });
          const sess2 = await apiGet(p.page, '/session');
          assert(
            sess2.status === 200 && sess2.json && sess2.json.data.must_change_password === false,
            '新密码登录后 must_change_password 应为 false',
          );
          await shot(p.page, '1440-e02-today-new-password.png', { fullPage: true });
        } finally {
          await p.ctx.close().catch(() => {});
        }
      },
      () => null,
    );

    // ------------------------------------------------------------------
    // 员工 E01：新建/撤回年假 + 加班，报表，账户改密
    // ------------------------------------------------------------------
    await step(
      'A22 员工 E01 新建“年假”单日假（12/29）→ 列表/详情显示年假与待审批 → 撤回',
      async () => {
        const p = await createPage(browser, 'e01');
        e01Ctx = p.ctx;
        e01Page = p.page;
        await uiLogin(e01Page, 'e01', 'Emp@123456', '/today');
        await e01Page.getByText('服务器时间').first().waitFor({ state: 'visible' });
        await shot(e01Page, '1440-e01-today.png', { fullPage: true });

        await navClick(e01Page, '我的申请');
        await waitHeading(e01Page, '我的申请');
        await e01Page.getByRole('tab', { name: /请假与补卡/ }).waitFor({ state: 'visible' });
        await waitUntil(async () => (await e01Page.locator('article').count()) >= 1, '请假列表应加载');

        await e01Page.getByRole('button', { name: '新建申请' }).first().click();
        const dialog = e01Page.getByRole('dialog').filter({ hasText: '新建申请' });
        await dialog.waitFor({ state: 'visible' });
        const kind = dialog.locator('#request-kind');
        if (!(await kind.innerText()).includes('请假')) {
          await kind.click();
          await e01Page.getByRole('option', { name: '请假', exact: true }).click();
        }
        await dialog.locator('#leave-type').click();
        await e01Page.getByRole('option', { name: '年假', exact: true }).click();
        await dialog.locator('#leave-start').fill('2026-12-29');
        await dialog.locator('#leave-end').fill('2026-12-29');
        await dialog.locator('#request-reason').fill('阶段4：年假申请验收（创建后撤回）');
        await dialog.getByRole('button', { name: '提交申请' }).click();
        await dialog.waitFor({ state: 'hidden' });

        const row = e01Page
          .locator('article')
          .filter({ hasText: '12月29日' })
          .filter({ hasText: '年假' })
          .first();
        await row.waitFor({ state: 'visible' });
        const rowText = await row.innerText();
        assert(rowText.includes('待审批') && rowText.includes('12月29日'), '新建年假行内容不符：' + rowText.slice(0, 160));
        await shot(e01Page, '1440-e01-new-leave-row.png', { fullPage: true });

        const before = await e01Page.locator('article').count();
        await row.getByRole('button', { name: /查看详情/ }).click();
        const sheet = e01Page.getByRole('dialog').filter({ hasText: '撤回申请' });
        await sheet.waitFor({ state: 'visible' });
        const sheetText = await sheet.innerText();
        assert(sheetText.includes('12月29日') && sheetText.includes('待审批'), '请假详情内容不符');
        await shot(e01Page, '1440-e01-leave-detail.png', { fullPage: false });
        await sheet.getByRole('button', { name: '撤回申请' }).click();
        await sheet.waitFor({ state: 'hidden' });
        // “全部”清单保留已撤回历史（页面口径“含所有历史处理结果”），故条数不减少，
        // 应验证原行状态更新为已撤回，且“待审批”指标同步减少。
        await waitUntil(async () => {
          const text = await row.innerText().catch(() => '');
          return text.includes('已撤回');
        }, '撤回新建年假后原申请行应显示“已撤回”');
        const afterText = await row.innerText();
        assert(afterText.includes('申请已撤回，不再等待审批。'), '撤回后行内应说明不再等待审批');
        // before 在新建成功后读取，已含新申请；撤回后“全部”清单仍保留该行（历史结果），
        // 条数应保持不变，且原行文本应更新为“已撤回”。
        assert(
          (await e01Page.locator('article').count()) === before,
          '全部清单应保留已撤回记录（含历史结果），条数不应减少',
        );
        await shot(e01Page, '1440-e01-leave-withdrawn.png', { fullPage: true });
      },
      () => e01Page,
    );

    await step(
      'A23 员工 E01 加班页签新建 12/28 18:30–20:00 加班 → 列表/详情 → 撤回',
      async () => {
        assert(e01Page, 'E01 页面不可用');
        await e01Page.getByRole('tab', { name: /加班/ }).click();
        await e01Page.getByRole('button', { name: '申请加班' }).first().waitFor({ state: 'visible' });
        await waitUntil(async () => {
          const texts = await e01Page.locator('article').allInnerTexts();
          return texts.length >= 1 && texts.every((t) => t.includes('加班 · '));
        }, '加班页签应加载出既有加班记录');
        const before = await e01Page.locator('article').count();

        const reqStart = diag.requests.length;
        const httpStart = diag.httpErrors.length;
        await e01Page.getByRole('button', { name: '申请加班' }).first().click();
        const dialog = e01Page.getByRole('dialog').filter({ hasText: '申请加班' });
        await dialog.waitFor({ state: 'visible' });
        // t15 回归（fresh seed05，2026-11 未初始化）：仅请求当前月；默认日期就绪且可提交。
        await waitUntil(async () => {
          const v = await dialog.locator('#overtime-date').inputValue().catch(() => '');
          return v.length === 10;
        }, '加班弹窗应完成当前月读取并带出默认日期');
        const defaultDate = await dialog.locator('#overtime-date').inputValue();
        assert(
          defaultDate === '2026-12-28',
          `默认加班日期应为 2026-12-28（最近可申请的在职工作日），实际 ${defaultDate}`,
        );
        assert(
          await dialog.getByRole('button', { name: '提交申请' }).isEnabled(),
          '默认日期就绪后“提交申请”应可用，不得被未初始化的上月日历阻断',
        );
        const openedNov = diag.requests
          .slice(reqStart)
          .filter((r) => r.url.includes('2026-11'));
        assert(
          openedNov.length === 0,
          '打开加班弹窗不应请求上月 2026-11：' + JSON.stringify(openedNov),
        );
        const openedHttp = diag.httpErrors.slice(httpStart);
        assert(
          openedHttp.every((e) => !String(e.url || '').includes('2026-11')),
          '打开加班弹窗不应产生 2026-11 的 HTTP 错误：' + JSON.stringify(openedHttp),
        );
        await shot(e01Page, '1440-e01-overtime-default.png', { fullPage: false });
        await dialog.locator('#overtime-date').fill('2026-12-28');
        await dialog.locator('#overtime-start').fill('18:30');
        await dialog.locator('#overtime-end').fill('20:00');
        await dialog.locator('#overtime-reason').fill('阶段4：加班申请验收（创建后撤回）');
        await dialog.getByRole('button', { name: '提交申请' }).click();
        await dialog.waitFor({ state: 'hidden' });

        await waitCount(e01Page.locator('article'), before + 1, '新建加班后列表应增加 1 条');
        const row = e01Page
          .locator('article')
          .filter({ hasText: '12月28日' })
          .filter({ hasText: /18:30[–-]20:00/ })
          .first();
        await row.waitFor({ state: 'visible' });
        assert((await row.innerText()).includes('待审批'), '新建加班应显示待审批');
        await shot(e01Page, '1440-e01-overtime-list.png', { fullPage: true });

        await row.getByRole('button', { name: /查看详情/ }).click();
        const sheet = e01Page.getByRole('dialog').filter({ hasText: '加班申请' });
        await sheet.waitFor({ state: 'visible' });
        assert((await sheet.innerText()).includes('撤回申请'), '加班详情应允许撤回待审批申请');
        await shot(e01Page, '1440-e01-overtime-detail.png', { fullPage: false });
        await sheet.getByRole('button', { name: '撤回申请' }).click();
        await sheet.waitFor({ state: 'hidden' });
        // “全部”清单保留已撤回历史；提交成功后条数已为 before+1，撤回不应减少。
        await waitUntil(async () => {
          const text = await row.innerText().catch(() => '');
          return text.includes('已撤回');
        }, '撤回新建加班后原行应显示“已撤回”');
        const afterText = await row.innerText();
        assert(afterText.includes('申请已撤回，不再等待审批。'), '撤回后加班行应说明不再等待审批');
        assert(
          (await e01Page.locator('article').count()) === before + 1,
          '全部清单应保留已撤回加班记录（含历史结果）',
        );
        await shot(e01Page, '1440-e01-overtime-withdrawn.png', { fullPage: true });
      },
      () => e01Page,
    );

    await step(
      'A25 员工 E01 月报：可读“加班（小时）”列并显示 0.07 小时',
      async () => {
        assert(e01Page, 'E01 页面不可用');
        await navClick(e01Page, '我的月报');
        await waitHeading(e01Page, '月度报表');
        await e01Page.getByText('加班（小时）').filter({ visible: true }).first().waitFor({ state: 'visible' });
        const text = await e01Page.locator('body').innerText();
        assert(text.includes('0.07'), '员工月报应显示 E01 加班 0.07 小时');
        await shot(e01Page, '1440-e01-report.png', { fullPage: true });
      },
      () => e01Page,
    );

    await step(
      'A26 员工 E01 通过账户菜单改密：旧密码失效、会话撤销、新密码重登成功',
      async () => {
        assert(e01Page, 'E01 页面不可用');
        await e01Page.getByRole('button', { name: '修改密码' }).first().click();
        const dialog = e01Page.getByRole('dialog').filter({ hasText: '修改密码' });
        await dialog.waitFor({ state: 'visible' });
        await dialog.locator('#account-old-password').fill('Emp@123456');
        await dialog.locator('#account-new-password').fill(NEW_PW.e01);
        await dialog.locator('#account-confirm-password').fill(NEW_PW.e01);
        await dialog.getByRole('button', { name: '确认修改' }).click();
        await waitPath(e01Page, '/login');
        await dialog.waitFor({ state: 'hidden' }).catch(() => {});

        const oldPw = await rawLogin('e01', 'Emp@123456');
        assert(oldPw.status === 401, `改密后旧密码应 401，实际 ${oldPw.status}`);
        const newPw = await rawLogin('e01', NEW_PW.e01);
        assert(newPw.status === 200, `改密后新密码应可登录，实际 ${newPw.status}`);

        await uiLogin(e01Page, 'e01', NEW_PW.e01, '/today');
        await e01Page.getByText('服务器时间').first().waitFor({ state: 'visible' });
        await shot(e01Page, '1440-e01-today-new-password.png', { fullPage: true });
      },
      () => e01Page,
    );

    // ------------------------------------------------------------------
    // 响应式：375 / 768 / 1024
    // ------------------------------------------------------------------
    await step(
      '响应式：375/768/1024 下工作台/审批/报表/基础资料/我的申请(加班)/月报/改密无横向溢出；375 底部导航 5/3 项',
      async () => {
        assert(adminPage && e01Page, '页面不可用');
        const adminPages = [
          ['dashboard', '/dashboard', '工作台', async (p) => {
            await p.locator('[aria-label^="查看待审批申请，共"]').first().waitFor({ state: 'visible' });
          }],
          ['approvals', '/approvals', '审批队列', async (p) => {
            await p.locator('[aria-label="按申请类型筛选"]').waitFor({ state: 'visible' });
            await waitUntil(async () => (await p.locator('article').count()) > 0, '审批列表应加载');
          }],
          ['reports', '/reports', '月度报表', async (p) => {
            await p.locator('[aria-label="按部门筛选"]').first().waitFor({ state: 'visible' }).catch(() => {});
            await p.getByText('加班（小时）').filter({ visible: true }).first().waitFor({ state: 'visible' });
          }],
          ['base', '/base', '基础资料', async (p) => {
            await p.getByRole('tab', { name: /人员/ }).click();
            await p.locator('[aria-label="搜索人员"]').waitFor({ state: 'visible' });
          }],
        ];
        const empPages = [
          ['requests', '/requests', '我的申请', async (p) => {
            await p.getByRole('tab', { name: /加班/ }).click();
            await p.getByRole('button', { name: '申请加班' }).first().waitFor({ state: 'visible' });
            await waitUntil(async () => (await p.locator('article').count()) >= 1, '我的申请应加载');
          }],
          ['report', '/report', '月度报表', async (p) => {
            await p.getByText('加班（小时）').filter({ visible: true }).first().waitFor({ state: 'visible' });
          }],
          ['change-password', '/change-password', '修改密码', async (p) => {
            await p.locator('#change-old-password').waitFor({ state: 'visible' });
          }],
        ];

        for (const width of [375, 768, 1024]) {
          const height = 900;
          await adminPage.setViewportSize({ width, height });
          await e01Page.setViewportSize({ width, height });

          for (const [name, route, head, ready] of adminPages) {
            await gotoPath(adminPage, route);
            await waitHeading(adminPage, head);
            await ready(adminPage);
            await checkNoOverflow(adminPage, `${width}px 管理员 ${name}`);
            await shot(adminPage, `${width}-admin-${name}.png`, { fullPage: width >= 1024 });
            if (width === 375 && name === 'dashboard') {
              const bottom = adminPage.locator('nav[aria-label="底部导航"]');
              await bottom.waitFor({ state: 'visible' });
              const labels = (await bottom.locator('a').allInnerTexts()).map((s) => s.trim());
              assert(labels.length === 5, '375px 管理员底部导航应为 5 项，实际 ' + JSON.stringify(labels));
              assert(
                ['工作', '审批', '报表', '资料', '月历'].every((x) => labels.some((l) => l.includes(x))),
                '375px 管理员底部导航短标签不符：' + JSON.stringify(labels),
              );
            }
          }
          for (const [name, route, head, ready] of empPages) {
            await gotoPath(e01Page, route);
            await waitHeading(e01Page, head);
            await ready(e01Page);
            await checkNoOverflow(e01Page, `${width}px 员工 ${name}`);
            await shot(e01Page, `${width}-employee-${name}.png`, { fullPage: width >= 1024 });
            if (width === 375 && name === 'requests') {
              const bottom = e01Page.locator('nav[aria-label="底部导航"]');
              await bottom.waitFor({ state: 'visible' });
              const labels = (await bottom.locator('a').allInnerTexts()).map((s) => s.trim());
              assert(labels.length === 3, '375px 员工底部导航应为 3 项，实际 ' + JSON.stringify(labels));
              assert(
                ['今日', '申请', '月报'].every((x) => labels.some((l) => l.includes(x))),
                '375px 员工底部导航短标签不符：' + JSON.stringify(labels),
              );
            }
          }
        }
        await adminPage.setViewportSize({ width: 1440, height: 960 });
        await e01Page.setViewportSize({ width: 1440, height: 960 });
      },
      () => adminPage,
    );

    // ------------------------------------------------------------------
    // 键盘：Tab 登录（焦点可见）、趋势点 Enter 打开异常名单、Esc 关闭
    // ------------------------------------------------------------------
    await step(
      '键盘可达：Tab 顺序完成管理员登录且焦点环可见；Tab 到 12/22 趋势点按 Enter 打开异常名单，Esc 关闭',
      async () => {
        const p = await createPage(browser, 'keyboard');
        try {
          await gotoPath(p.page, '/login');
          await p.page.locator('#login-username').waitFor({ state: 'visible' });
          await p.page.locator('body').click({ position: { x: 4, y: 4 } });

          const focusInfo = () =>
            p.page.evaluate(() => {
              const el = document.activeElement;
              if (!el) return { tag: '', id: '', label: '', text: '' };
              const cs = getComputedStyle(el);
              return {
                tag: el.tagName,
                id: el.id || '',
                label: el.getAttribute('aria-label') || '',
                text: (el.innerText || '').slice(0, 40),
                outlineStyle: cs.outlineStyle,
                outlineWidth: cs.outlineWidth,
                boxShadow: cs.boxShadow || '',
                visibleFocus:
                  (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) ||
                  (cs.boxShadow !== '' && cs.boxShadow !== 'none'),
              };
            });

          let reachedUser = false;
          let userFocus = null;
          for (let i = 0; i < 8; i += 1) {
            await p.page.keyboard.press('Tab');
            const info = await focusInfo();
            if (info.id === 'login-username') {
              reachedUser = true;
              userFocus = info;
              break;
            }
          }
          assert(reachedUser, 'Tab 未能到达用户名输入框');
          assert(userFocus && userFocus.visibleFocus, '用户名输入框获得键盘焦点时无可见焦点环');
          await p.page.keyboard.type('admin');
          let reachedPass = false;
          for (let i = 0; i < 5; i += 1) {
            await p.page.keyboard.press('Tab');
            const info = await focusInfo();
            if (info.id === 'login-password') {
              reachedPass = true;
              break;
            }
          }
          assert(reachedPass, 'Tab 未能从用户名移动到密码输入框');
          await p.page.keyboard.type('Admin@12345');
          await p.page.keyboard.press('Enter');
          await waitPath(p.page, '/dashboard');
          await waitHeading(p.page, '工作台');
          await p.page.locator('a[aria-label^="查看待审批申请，共"]').first().waitFor({ state: 'visible' });

          await p.page.reload({ waitUntil: 'domcontentloaded' });
          await waitHeading(p.page, '工作台');
          await p.page.locator('a[aria-label^="查看待审批申请，共"]').first().waitFor({ state: 'visible' });
          await p.page.locator('body').click({ position: { x: 4, y: 4 } });

          let reachedPoint = false;
          let pointFocus = null;
          const seen = [];
          for (let i = 0; i < 45; i += 1) {
            await p.page.keyboard.press('Tab');
            const info = await focusInfo();
            seen.push(info.label || info.text || info.id || info.tag);
            if (info.label.includes('12月22日') && info.label.includes('出勤率')) {
              reachedPoint = true;
              pointFocus = info;
              break;
            }
          }
          assert(
            reachedPoint,
            'Tab 45 次内未到达 12/22 趋势数据点；到达序列=' + JSON.stringify(seen.slice(0, 45)),
          );
          assert(pointFocus && pointFocus.visibleFocus, '趋势数据点获得键盘焦点时无可见焦点环');
          await shot(p.page, '1440-keyboard-focus-trend-point.png', { fullPage: false });
          await p.page.keyboard.press('Enter');
          // Enter 只“选中”该数据点；打开异常名单的按钮位于图表上方的详情条
          // （DOM 顺序在趋势点之前），因此用 Shift+Tab 逆向走回该按钮再 Enter。
          const viewBtn = p.page
            .locator('button[aria-label*="异常职工名单"]')
            .first();
          await viewBtn.waitFor({ state: 'visible' });
          let reachedView = false;
          let viewFocus = null;
          for (let i = 0; i < 6; i += 1) {
            await p.page.keyboard.press('Shift+Tab');
            const info = await focusInfo();
            if (info.label.includes('异常职工名单')) {
              reachedView = true;
              viewFocus = info;
              break;
            }
          }
          assert(reachedView, 'Shift+Tab 未能到达“查看异常职工名单”按钮');
          assert(viewFocus && viewFocus.visibleFocus, '异常名单按钮键盘焦点无可见焦点环');
          await p.page.keyboard.press('Enter');
          await p.page
            .getByRole('heading', { name: '异常职工名单' })
            .waitFor({ state: 'visible' });
          await p.page.keyboard.press('Escape');
          await waitUntil(
            async () => (await p.page.getByRole('heading', { name: '异常职工名单' }).count()) === 0 || !(await p.page.getByRole('heading', { name: '异常职工名单' }).isVisible().catch(() => false)),
            'Escape 应关闭异常名单',
            5000,
          );
        } finally {
          await p.ctx.close().catch(() => {});
        }
      },
      () => null,
    );

    // ------------------------------------------------------------------
    // prefers-reduced-motion
    // ------------------------------------------------------------------
    await step(
      'reduced-motion：媒体查询生效、全局过渡被抑制，E02 新密码下今日/我的申请/报表可操作',
      async () => {
        assert(adminPage, '管理员页面不可用');
        const scanTransitions = `(() => {
          let max = 0;
          for (const el of document.querySelectorAll('*')) {
            const cs = getComputedStyle(el);
            for (const part of (cs.transitionDuration || '').split(',')) {
              const v = parseFloat(part);
              if (Number.isFinite(v)) max = Math.max(max, v);
            }
          }
          return max;
        })()`;
        await gotoPath(adminPage, '/dashboard');
        await waitHeading(adminPage, '工作台');
        await adminPage.locator('a[aria-label^="查看待审批申请，共"]').first().waitFor({ state: 'visible' });
        const normalMax = await adminPage.evaluate(scanTransitions);
        assert(normalMax > 0.001, `正常模式未检测到过渡时长（${normalMax}s），无法对比 reduced-motion`);

        const p = await createPage(browser, 'reduced-motion', { reducedMotion: 'reduce' });
        try {
          await uiLogin(p.page, 'e02', NEW_PW.e02, '/today');
          await p.page.getByText('服务器时间').first().waitFor({ state: 'visible' });
          const media = await p.page.evaluate(
            () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          );
          assert(media === true, 'prefers-reduced-motion 媒体查询未生效');
          const reducedMax = await p.page.evaluate(scanTransitions);
          assert(
            reducedMax <= 0.001,
            `reduced-motion 下仍存在过渡时长 ${reducedMax}s（正常模式为 ${normalMax}s）`,
          );
          await shot(p.page, 'reduced-1440-e02-today.png', { fullPage: true });

          await gotoPath(p.page, '/requests');
          await waitHeading(p.page, '我的申请');
          await p.page.getByRole('tab', { name: /加班/ }).click();
          await p.page.getByRole('button', { name: '申请加班' }).first().waitFor({ state: 'visible' });
          await waitUntil(async () => (await p.page.locator('article').count()) >= 1, 'reduced-motion 下我的申请应加载');
          await checkNoOverflow(p.page, 'reduced-motion 我的申请');
          await shot(p.page, 'reduced-1440-e02-requests-overtime.png', { fullPage: true });

          await gotoPath(p.page, '/report');
          await waitHeading(p.page, '月度报表');
          await p.page.getByText('加班（小时）').filter({ visible: true }).first().waitFor({ state: 'visible' });
          await shot(p.page, 'reduced-1440-e02-report.png', { fullPage: true });
          console.log(`      过渡时长：正常=${normalMax}s，reduced=${reducedMax}s`);
        } finally {
          await p.ctx.close().catch(() => {});
        }
      },
      () => null,
    );
  } finally {
    await browser.close().catch(() => {});
  }
}

function isAuthProbe(url) {
  return /\/api\/v1\/session(?:$|[?#])/.test(String(url || ''));
}
function computeDiagnostics() {
  const authProbeConsole = diag.consoleErrors.filter(
    (e) =>
      e.text.includes('Failed to load resource') &&
      e.text.includes('401') &&
      (isAuthProbe(e.url) || !e.url),
  );
  const consoleErrorsUnexpected = diag.consoleErrors.filter((e) => !authProbeConsole.includes(e));
  const authProbeHttp = diag.httpErrors.filter(
    (e) => e.status === 401 && e.method === 'GET' && isAuthProbe(e.url),
  );
  const httpErrorsUnexpected = diag.httpErrors.filter((e) => !authProbeHttp.includes(e));
  // SPA 切页/关闭弹层会中止仍在途的读取（net::ERR_ABORTED），属客户端主动取消而非失败；
  // 单独记录并计数，不计入“失败请求”。真正失败（连接拒绝、超时、DNS 等）仍判失败。
  const requestAborted = diag.requestFailed.filter(
    (e) => e.failure === 'net::ERR_ABORTED',
  );
  const requestFailedUnexpected = diag.requestFailed.filter(
    (e) => e.failure !== 'net::ERR_ABORTED',
  );
  // t15 回归：fresh seed05 未初始化 2026-11，正常情况下不应再为上月发任何请求。
  const novRequests = diag.requests.filter((r) => r.url.includes('2026-11'));
  return {
    requestCount: diag.requests.length,
    novRequests: novRequests.slice(0, 20),
    novRequestsCount: novRequests.length,
    consoleErrorsUnexpected: consoleErrorsUnexpected.slice(0, 30),
    consoleErrorsUnexpectedCount: consoleErrorsUnexpected.length,
    authProbeConsoleCount: authProbeConsole.length,
    pageErrors: diag.pageErrors.slice(0, 20),
    pageErrorsCount: diag.pageErrors.length,
    requestFailed: requestFailedUnexpected.slice(0, 20),
    requestFailedCount: requestFailedUnexpected.length,
    requestAborted: requestAborted.slice(0, 20),
    requestAbortedCount: requestAborted.length,
    httpErrorsUnexpected: httpErrorsUnexpected.slice(0, 30),
    httpErrorsUnexpectedCount: httpErrorsUnexpected.length,
    authProbeHttpCount: authProbeHttp.length,
  };
}

(async () => {
  let fatal = null;
  try {
    console.log(`UI 阶段4 验收开始：BASE=${BASE} OUT=${OUT}`);
    await main();
  } catch (e) {
    fatal = redact(String((e && e.stack) || e));
    console.log('FATAL ' + fatal);
  }

  const diagnostics = computeDiagnostics();
  await step(
    '诊断：无 pageerror、无未预期 console error/失败请求/HTTP≥400（登录前 401 探测除外）',
    async () => {
      assert(!fatal, '阶段4 脚本异常终止：' + String(fatal).slice(0, 800));
      assert(diagnostics.pageErrorsCount === 0, '存在未捕获 JS 异常：' + JSON.stringify(diagnostics.pageErrors));
      assert(
        diagnostics.consoleErrorsUnexpectedCount === 0,
        '存在未预期控制台错误：' + JSON.stringify(diagnostics.consoleErrorsUnexpected),
      );
      assert(
        diagnostics.requestFailedCount === 0,
        '存在失败请求：' + JSON.stringify(diagnostics.requestFailed),
      );
      assert(
        diagnostics.httpErrorsUnexpectedCount === 0,
        '存在未预期 HTTP≥400：' + JSON.stringify(diagnostics.httpErrorsUnexpected),
      );
      assert(
        diagnostics.novRequestsCount === 0,
        '不应请求未初始化的上月 2026-11：' + JSON.stringify(diagnostics.novRequests),
      );
    },
    () => null,
  );

  const pass = results.filter((r) => r.ok).length;
  const fail = results.length - pass;
  const payload = {
    time: new Date().toISOString(),
    base: BASE,
    total: results.length,
    pass,
    fail,
    checks: results,
    diagnostics,
    screenshots,
  };
  let serialized = JSON.stringify(payload, null, 2);
  for (const secret of SECRETS) {
    if (secret) serialized = serialized.split(secret).join('***');
  }
  fs.writeFileSync(path.join(OUT, 'stage4-results.json'), serialized, 'utf8');
  console.log('=== STAGE 4 SUMMARY ===');
  console.log(`total=${results.length} pass=${pass} fail=${fail}`);
  for (const r of results) {
    if (!r.ok) console.log('  FAILED: ' + r.name + ' :: ' + r.error);
  }
  console.log('证据目录: ' + OUT);
  process.exit(fail === 0 ? 0 : 1);
})();

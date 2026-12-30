#!/usr/bin/env node
'use strict';
/*
 * 考勤系统前端接入验收（A20 + 六页面桌面/390px 端到端）
 *
 * 前置（由 acceptance/run_acceptance.sh 自动准备）：
 *   - 干净演示库（db/dev_instance.sh init --reset --demo）
 *   - 同源托管 web/dist 的后端服务（ATTENDANCE_ENV=test + 时钟文件）
 *
 * 用法：
 *   ACC_BASE=http://127.0.0.1:18181 ACC_CLOCK_FILE=/tmp/acc-ui/clock \
 *   ACC_EVIDENCE_DIR=acceptance/evidence/<run> node acceptance/ui_acceptance.cjs
 *
 * 采用独立的 headless Chromium（playwright-core，与前端联调使用的手动浏览器会话互不干扰）。
 */
const path = require('path');
const fs = require('fs');
let pw = null;
for (const cand of [process.env.PLAYWRIGHT_MODULE, '/home/lsir/.local/share/pnpm/global/5/node_modules/playwright', '/home/lsir/.local/lib/node_modules/@playwright/cli/node_modules/playwright'].filter(Boolean)) {
  try { pw = require(cand); break; } catch (_) {}
}
if (!pw) { console.error('Playwright 模块未找到：请设置 PLAYWRIGHT_MODULE 或安装 playwright'); process.exit(2); }
const { chromium } = pw;

const BASE = (process.env.ACC_BASE || 'http://127.0.0.1:18181').replace(/\/$/, '');
const CLOCK = process.env.ACC_CLOCK_FILE || '/tmp/acceptance-ui-clock';
const EVID = process.env.ACC_EVIDENCE_DIR || '/tmp/acceptance-ui-evidence';
const OUT = process.env.ACC_UI_OUT || path.join(EVID, 'ui-results.json');
fs.mkdirSync(EVID, { recursive: true });

const results = [];
function check(name, cond, detail = '') {
  const ok = !!cond;
  results.push({ name, pass: ok, detail: ok ? '' : String(detail).slice(0, 1200) });
  console.log((ok ? 'PASS  ' : 'FAIL  ') + '[A20] ' + name + (ok ? '' : ' :: ' + String(detail).slice(0, 400)));
}
function setClock(ts) {
  const tmp = CLOCK + '.tmp';
  fs.writeFileSync(tmp, ts + '\n');
  fs.renameSync(tmp, CLOCK);
}
async function shot(page, name) {
  try { await page.screenshot({ path: path.join(EVID, name + '.png') }); } catch (_) {}
}
async function clickNav(page, names) {
  for (const name of names) {
    const links = page.getByRole('link', { name });
    const n = await links.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      const l = links.nth(i);
      if (await l.isVisible().catch(() => false)) {
        await l.click();
        await page.waitForTimeout(500);
        return true;
      }
    }
  }
  return false;
}
async function login(page, user, pass, expectPath) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.locator('#login-username').waitFor({ timeout: 10000 });
  await page.fill('#login-username', user);
  await page.fill('#login-password', pass);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10000 }).catch(() => {});
  if (expectPath) {
    await page.waitForURL((u) => u.pathname.startsWith(expectPath), { timeout: 8000 }).catch(() => {});
  }
  await page.waitForTimeout(800);
}
async function bodyText(page) {
  return await page.locator('body').innerText().catch(() => '');
}
async function noOverflow(page) {
  return await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1).catch(() => false);
}

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const pageErrors = [];

    // ============================================================
    // U1 桌面：登录、今日与月历、日详情、我的申请、我的月报、断网恢复、返回刷新
    // ============================================================
    setClock('2026-06-15T10:00:00+08:00'); // 工作日，便于验证今日操作
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push('e01: ' + String(e)));

    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await page.locator('#login-username').waitFor({ timeout: 10000 });
    await shot(page, 'ui-01-login');
    await page.fill('#login-username', 'e01');
    await page.fill('#login-password', 'wrong-pass');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const badMsg = page.getByText('用户名或密码错误');
    await badMsg.first().waitFor({ timeout: 6000 }).catch(() => {});
    check('错误口令提示“用户名或密码错误”且停留在登录页',
      (await badMsg.first().isVisible().catch(() => false)) && page.url().includes('/login'),
      page.url() + ' | ' + (await bodyText(page)).slice(0, 200));

    await page.fill('#login-password', 'Emp@123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.waitForURL('**/today', { timeout: 10000 }).catch(() => {});
    await page.getByRole('button', { name: /打上班卡/ }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
    await shot(page, 'ui-02-e01-today-desktop');
    let text = await bodyText(page);
    check('职工登录后进入今日与月历（含姓名/服务器时间/今日操作）',
      page.url().endsWith('/today') && text.includes('林青') && text.includes('服务器时间') &&
      text.includes('打上班卡') && text.includes('申请请假') && text.includes('打下班卡'), page.url() + ' | ' + text.slice(0, 300));
    check('今日页展示月度记录与图例', text.includes('月度记录'), text.slice(0, 200));

    // 点 6/10 打开日详情
    const cell10 = page.getByRole('button', { name: /6月10日/ }).first();
    await cell10.click({ timeout: 5000 }).catch(() => {});
    await page.getByText('原始卡与有效卡').first().waitFor({ timeout: 5000 }).catch(() => {});
    text = await bodyText(page);
    check('点选日期打开日详情（原始卡与有效卡 + 申请时间线）',
      text.includes('原始卡与有效卡') && text.includes('申请时间线'), text.slice(0, 300));
    await shot(page, 'ui-03-day-detail');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);

    // 我的申请
    let ok = await clickNav(page, ['我的申请']);
    await page.waitForURL('**/requests', { timeout: 5000 }).catch(() => {});
    await page.getByRole('heading', { name: '我的申请' }).first().waitFor({ timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(500);
    text = await bodyText(page);
    check('我的申请页展示真实数据（待审申请）',
      ok && text.includes('我的申请') && text.includes('待审批') &&
      (text.includes('补下班') || text.includes('补卡') || text.includes('整日假')), text.slice(0, 300));
    await shot(page, 'ui-04-my-requests');

    // 刷新保持状态
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: '我的申请' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(600);
    text = await bodyText(page);
    check('我的申请页刷新后仍停留并加载数据', page.url().includes('/requests') && text.includes('待审批') && text.includes('补卡'), page.url() + ' | ' + text.slice(0, 200));

    // 我的月报（在线）：待审状态 E01 50.00%
    await clickNav(page, ['我的月报']);
    await page.waitForURL('**/report', { timeout: 5000 }).catch(() => {});
    await page.getByRole('heading', { name: '月度报表' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(600);
    text = await bodyText(page);
    check('我的月报页展示 2026-06 与 50.00%（待审状态）',
      page.url().endsWith('/report') && text.includes('月度报表') && text.includes('50.00%') && text.includes('完整出勤率'), text.slice(0, 300));

    // 返回 + 刷新（/report -> /requests -> /today）
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(600);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: '我的申请' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
    let backText = await bodyText(page);
    check('返回上一页（我的申请）并刷新后数据正常', page.url().endsWith('/requests') && backText.includes('待审批') && backText.includes('补卡'), page.url());
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(600);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /打上班卡/ }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
    check('再返回今日页并刷新后数据正常', page.url().endsWith('/today') && (await bodyText(page)).includes('月度记录'), page.url());

    // 断网 -> 错误提示 -> 恢复 -> 重试
    await ctx.setOffline(true);
    await clickNav(page, ['我的月报']);
    await page.waitForTimeout(1200);
    text = await bodyText(page);
    const offlineSeen = text.includes('无法连接到服务') || text.includes('月度报表读取失败') || text.includes('请求失败');
    check('断网访问“我的月报”显示文字化错误', offlineSeen, text.slice(0, 300));
    await shot(page, 'ui-05-offline');
    await ctx.setOffline(false);
    const retryBtn = page.getByRole('button', { name: '重试' }).first();
    if (await retryBtn.isVisible().catch(() => false)) await retryBtn.click().catch(() => {});
    await page.waitForTimeout(1200);
    text = await bodyText(page);
    check('恢复网络并重试后月报正常加载', text.includes('50.00%') || text.includes('完整出勤率'), text.slice(0, 300));

    // ============================================================
    // U2 重复点击（打卡）与早退二次确认
    // ============================================================
    setClock('2026-06-15T09:05:00+08:00');
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => pageErrors.push('e02: ' + String(e)));
    await login(p2, 'e02', 'Emp@123456', '/today');
    await p2.getByRole('button', { name: /打上班卡/ }).first().waitFor({ timeout: 8000 }).catch(() => {});
    const inBtn = p2.getByRole('button', { name: /打上班卡/ }).first();
    await inBtn.click().catch(() => {});
    // 立刻再点一次（按钮可能已禁用/消失，忽略失败）
    await p2.getByRole('button', { name: /打上班卡/ }).first().click({ timeout: 400 }).catch(() => {});
    await p2.waitForTimeout(1500);
    let r = await ctx2.request.get(BASE + '/api/v1/attendance/day?date=2026-06-15');
    let dd = (await r.json()).data || {};
    check('重复点击“打上班卡”只生成一条原始卡（09:05）', r.status() === 200 && dd.raw_in === '09:05:00' && dd.in_source === 'RAW', JSON.stringify(dd).slice(0, 300));
    text = await bodyText(p2);
    check('打卡成功有文字反馈（09:05/已记录）', text.includes('09:05'), text.slice(0, 200));
    await shot(p2, 'ui-06-punch-done');

    setClock('2026-06-15T10:30:00+08:00');
    await p2.reload({ waitUntil: 'domcontentloaded' });
    const outBtn = p2.getByRole('button', { name: /打下班卡/ }).first();
    await outBtn.waitFor({ timeout: 8000 }).catch(() => {});
    await outBtn.click().catch(() => {});
    const confirmTitle = p2.getByText('现在打下班卡吗？').first();
    await confirmTitle.waitFor({ timeout: 5000 }).catch(() => {});
    check('早于 18:00 打下班卡出现二次确认', await confirmTitle.isVisible().catch(() => false), (await bodyText(p2)).slice(0, 200));
    await shot(p2, 'ui-07-early-out-confirm');
    await p2.getByRole('button', { name: '再等等' }).first().click().catch(() => {});
    await p2.waitForTimeout(600);
    r = await ctx2.request.get(BASE + '/api/v1/attendance/day?date=2026-06-15');
    dd = (await r.json()).data || {};
    check('取消确认后不产生下班卡', dd.effective_out === null || dd.effective_out === undefined, JSON.stringify(dd).slice(0, 200));
    await outBtn.click().catch(() => {});
    await p2.getByRole('button', { name: '确认打下班卡' }).first().click().catch(() => {});
    await p2.waitForTimeout(1500);
    r = await ctx2.request.get(BASE + '/api/v1/attendance/day?date=2026-06-15');
    dd = (await r.json()).data || {};
    check('确认后下班卡生效 10:30（早退 450 分、迟到 5 分）',
      dd.effective_out === '10:30:00' && dd.late_minutes === 5 && dd.early_minutes === 450, JSON.stringify(dd).slice(0, 400));
    text = await bodyText(p2);
    check('今日页展示打卡后的有效卡与状态文字', text.includes('10:30') && (text.includes('早退') || text.includes('异常')), text.slice(0, 300));
    await shot(p2, 'ui-08-e02-today-after-punch');

    // ============================================================
    // U3 管理端桌面：审批队列、审批对话框、月度报表、基础资料、员工月历、返回刷新
    // ============================================================
    const ctx3 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p3 = await ctx3.newPage();
    p3.on('pageerror', (e) => pageErrors.push('admin: ' + String(e)));
    await login(p3, 'admin', 'Admin@12345', '/dashboard');
    await p3.getByRole('heading', { name: '工作台' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p3.waitForTimeout(600);
    text = await bodyText(p3);
    check('管理员登录后进入工作台（/dashboard）', p3.url().endsWith('/dashboard') && text.includes('工作台'), p3.url() + ' | ' + text.slice(0, 200));
    await shot(p3, 'ui-08-admin-dashboard');
    await clickNav(p3, ['审批队列']);
    await p3.waitForURL('**/approvals', { timeout: 6000 }).catch(() => {});
    await p3.getByRole('heading', { name: '审批队列' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p3.waitForTimeout(600);
    text = await bodyText(p3);
    check('管理员可进入审批队列并看到待审申请（林青 6/10 补下班 18:01）',
      p3.url().endsWith('/approvals') && text.includes('审批队列') && text.includes('林青') && text.includes('18:01'), text.slice(0, 400));
    await shot(p3, 'ui-09-admin-approvals');

    const reviewBtn = p3.getByRole('button', { name: /审阅/ }).first();
    await reviewBtn.click().catch(() => {});
    const dialogTitle = p3.getByText(/审阅申请/).first();
    await dialogTitle.waitFor({ timeout: 5000 }).catch(() => {});
    text = await bodyText(p3);
    check('审批对话框展示当前日详情与拟议信息', text.includes('审阅申请') && text.includes('当前日详情') && text.includes('本申请拟议'), text.slice(0, 400));
    await shot(p3, 'ui-10-admin-review-dialog');
    const commentBox = p3.getByPlaceholder('填写审批意见或驳回原因…').first();
    await commentBox.fill('验收通过').catch(() => {});
    await p3.getByRole('button', { name: '通过并生效' }).first().click().catch(() => {});
    await p3.waitForTimeout(1500);
    const rq = await ctx3.request.get(BASE + '/api/v1/requests?status=PENDING&employee_id=1');
    const pend = (await rq.json()).data || {};
    check('界面批准后申请 #1 不再待审', rq.status() === 200 && !(pend.items || []).some((x) => x.id === '1'), JSON.stringify(pend).slice(0, 200));
    const rr = await ctx3.request.get(BASE + '/api/v1/reports/monthly?month=2026-06');
    const rep = (await rr.json()).data || {};
    const row1 = (rep.rows || []).find((x) => x.employee_no === 'E01') || {};
    check('界面批准后月报 E01=75.00%、全体=33.33%', row1.complete_rate === 75.0 && rep.totals && rep.totals.complete_rate === 33.33, JSON.stringify({ row1, totals: rep.totals }).slice(0, 300));

    // 审批队列刷新保留
    await p3.reload({ waitUntil: 'domcontentloaded' });
    await p3.getByRole('heading', { name: '审批队列' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p3.waitForTimeout(500);
    check('审批队列刷新后仍正常加载', p3.url().includes('/approvals') && (await bodyText(p3)).includes('审批队列'), p3.url());

    // 月度报表（桌面）
    await clickNav(p3, ['月度报表']);
    await p3.waitForURL('**/reports', { timeout: 5000 }).catch(() => {});
    await p3.getByRole('heading', { name: '月度报表' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p3.waitForTimeout(800);
    text = await bodyText(p3);
    check('月度报表页展示 75.00% / 33.33% / 研发部零分母 —',
      p3.url().endsWith('/reports') && text.includes('75.00%') && text.includes('33.33%') && text.includes('—'), text.slice(0, 400));
    await shot(p3, 'ui-11-admin-report');

    // 员工月历
    await clickNav(p3, ['员工月历']);
    await p3.waitForURL('**/calendar', { timeout: 5000 }).catch(() => {});
    await p3.getByRole('heading', { name: '员工月历' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p3.waitForTimeout(700);
    text = await bodyText(p3);
    check('员工月历页可打开并加载员工列表/月历', p3.url().endsWith('/calendar') && text.includes('员工月历') && (text.includes('林青') || text.includes('选择员工')), text.slice(0, 300));
    await shot(p3, 'ui-12-admin-employee-calendar');

    // 基础资料（三个页签）
    await clickNav(p3, ['基础资料']);
    await p3.waitForURL('**/base', { timeout: 5000 }).catch(() => {});
    await p3.getByRole('heading', { name: '基础资料' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p3.waitForTimeout(700);
    text = await bodyText(p3);
    check('基础资料页含部门/人员/工作日历页签',
      text.includes('基础资料') && text.includes('部门') && text.includes('人员') && text.includes('工作日历'), text.slice(0, 300));
    await p3.getByRole('tab', { name: /人员/ }).first().click().catch(() => {});
    await p3.waitForTimeout(700);
    text = await bodyText(p3);
    check('基础资料-人员页签展示名册', text.includes('林青') && text.includes('工号'), text.slice(0, 300));
    await shot(p3, 'ui-13-admin-base');
    await p3.getByRole('tab', { name: /工作日历/ }).first().click().catch(() => {});
    await p3.waitForTimeout(700);
    text = await bodyText(p3);
    check('基础资料-工作日历页签可打开', text.includes('工作日历') && (text.includes('初始化') || text.includes('调班') || text.includes('2026-06')), text.slice(0, 300));

    // 管理员禁用 e02 -> e02 旧会话失效并回到登录页
    const empsResp = await ctx3.request.get(BASE + '/api/v1/employees?keyword=E02');
    const emps = ((await empsResp.json()).data || {}).items || [];
    const e02id = emps.length ? emps[0].id : null;
    let disableOk = false;
    if (e02id) {
      // 用页面上下文带 CSRF 的 fetch 调 PATCH，等价管理员在界面上停用账号
      const r = await p3.evaluate(async ({ base, id }) => {
        const s = await fetch(base + '/api/v1/session', { credentials: 'include' }).then((x) => x.json());
        const res = await fetch(base + '/api/v1/employees/' + id, {
          method: 'PATCH', credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.data.csrf_token },
          body: JSON.stringify({ enabled: false }),
        });
        return res.status;
      }, { base: BASE, id: e02id });
      disableOk = r === 200;
    }
    check('管理员停用 e02 账号（API 配合页面会话）', disableOk, 'e02id=' + e02id);
    await p2.reload({ waitUntil: 'domcontentloaded' });
    await p2.waitForTimeout(1500);
    check('被停用职工的旧会话刷新后回到登录页', p2.url().includes('/login'), p2.url());
    await shot(p2, 'ui-14-e02-session-expired');

    // ============================================================
    // U4 390px 手机宽度
    // ============================================================
    const ctx4 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p4 = await ctx4.newPage();
    p4.on('pageerror', (e) => pageErrors.push('mobile: ' + String(e)));
    setClock('2026-06-15T10:30:00+08:00');
    await login(p4, 'e01', 'Emp@123456', '/today');
    await p4.getByRole('button', { name: /打上班卡/ }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p4.waitForTimeout(500);
    check('390px 今日页无横向溢出', await noOverflow(p4), await p4.evaluate(() => document.documentElement.scrollWidth + '>' + window.innerWidth).catch(() => ''));
    const bottomNavVisible = await p4.getByRole('navigation', { name: '底部导航' }).isVisible().catch(() => false);
    check('390px 显示底部导航', bottomNavVisible);
    await shot(p4, 'ui-15-mobile-today');

    await clickNav(p4, ['我的申请', '申请']);
    await p4.waitForURL('**/requests', { timeout: 5000 }).catch(() => {});
    await p4.waitForTimeout(700);
    text = await bodyText(p4);
    check('390px 我的申请可达且无横向溢出', p4.url().includes('/requests') && text.includes('我的申请') && (await noOverflow(p4)), p4.url());
    await shot(p4, 'ui-16-mobile-requests');

    await clickNav(p4, ['我的月报', '月报']);
    await p4.waitForURL('**/report', { timeout: 5000 }).catch(() => {});
    await p4.waitForTimeout(700);
    text = await bodyText(p4);
    check('390px 我的月报可达、显示完整出勤率且无横向溢出',
      p4.url().includes('/report') && text.includes('完整出勤率') && (await noOverflow(p4)), p4.url() + ' | ' + text.slice(0, 200));
    await shot(p4, 'ui-17-mobile-report');

    // 管理端 390px：审批队列与月度报表不溢出
    await p3.setViewportSize({ width: 390, height: 844 });
    await p3.goto(BASE + '/approvals', { waitUntil: 'domcontentloaded' });
    await p3.getByRole('heading', { name: '审批队列' }).first().waitFor({ timeout: 8000 }).catch(() => {});
    await p3.waitForTimeout(600);
    check('390px 审批队列可达且无横向溢出', (await bodyText(p3)).includes('审批队列') && (await noOverflow(p3)), await p3.evaluate(() => document.documentElement.scrollWidth + '>' + window.innerWidth).catch(() => ''));
    await shot(p3, 'ui-18-mobile-admin-approvals');
    await p3.goto(BASE + '/reports', { waitUntil: 'domcontentloaded' });
    await p3.waitForTimeout(1000);
    check('390px 月度报表可达且无横向溢出', (await bodyText(p3)).includes('月度报表') && (await noOverflow(p3)), await p3.evaluate(() => document.documentElement.scrollWidth + '>' + window.innerWidth).catch(() => ''));
    await shot(p3, 'ui-19-mobile-admin-report');
    await p3.setViewportSize({ width: 1440, height: 900 });

    // 控制台无未捕获运行时异常
    check('浏览器无未捕获 JS 异常（pageerror）', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));

    await ctx.close().catch(() => {});
    await ctx2.close().catch(() => {});
    await ctx3.close().catch(() => {});
    await ctx4.close().catch(() => {});
  } catch (e) {
    check('UI 验收脚本未中断', false, String(e && e.stack ? e.stack : e));
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  const failed = results.filter((r) => !r.pass);
  console.log('\n=== UI SUMMARY ===');
  console.log(`total=${results.length} pass=${results.length - failed.length} fail=${failed.length}`);
  failed.forEach((r) => console.log('FAILED:', r.name, '::', r.detail.slice(0, 200)));
  fs.writeFileSync(OUT, JSON.stringify({
    base: BASE, generated_at: new Date().toISOString(),
    total: results.length, pass: results.length - failed.length, fail: failed.length, results,
  }, null, 1));
  process.exit(failed.length ? 1 : 0);
})();

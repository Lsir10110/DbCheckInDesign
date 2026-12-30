const pw = require('/home/lsir/.local/share/pnpm/global/5/node_modules/playwright');
const BASE = 'http://127.0.0.1:18181';
const out = {};
async function login(page, u, p) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#login-username', u);
  await page.fill('#login-password', p);
  await page.getByRole('button', { name: '登录' }).click();
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), null, { timeout: 8000 });
}
const probe = () => {
  const nameOf = (el) => {
    const al = el.getAttribute('aria-label');
    if (al && al.trim()) return al.trim();
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\s+/).map(id => (document.getElementById(id)?.innerText || '').trim()).join(' ').trim(); if (t) return t; }
    const txt = (el.innerText || el.value || '').trim();
    if (txt) return txt.slice(0, 60);
    const ttl = el.getAttribute('title');
    if (ttl && ttl.trim()) return ttl.trim();
    const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt');
    if (imgAlt && imgAlt.trim()) return imgAlt.trim();
    return '';
  };
  const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const els = [...document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="tab"], [role="link"], [role="switch"], [role="menuitem"], [role="option"]')].filter(vis);
  const noName = [];
  const small = [];
  const unlabeled = [];
  for (const el of els) {
    const r = el.getBoundingClientRect();
    const tag = el.tagName.toLowerCase();
    const label = (el.getAttribute('aria-label') || el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const nm = nameOf(el);
    if (!nm) noName.push({ tag, type: el.getAttribute('type'), id: el.id, cls: String(el.className).slice(0, 40) });
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      const type = (el.getAttribute('type') || '').toLowerCase();
      const hasLabel = el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title');
      if (!hasLabel && !['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(type)) unlabeled.push({ tag, type, id: el.id, name: el.getAttribute('name') });
    }
    if (r.width < 24 || r.height < 24) {
      if (tag === 'a' && r.height < 24) {
        // inline text links are exempt from the 24px target minimum (WCAG 2.2 2.5.8)
      } else {
        small.push({ tag, text: label, w: Math.round(r.width), h: Math.round(r.height), id: el.id });
      }
    }
  }
  return {
    overflow: document.documentElement.scrollWidth > window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth,
    interactive: els.length, noName: noName.slice(0, 20), noNameCount: noName.length,
    unlabeled: unlabeled.slice(0, 20), unlabeledCount: unlabeled.length,
    smallTargets: small.slice(0, 25), smallTargetsCount: small.length,
  };
};
(async () => {
  const browser = await pw.chromium.launch({ headless: true });
  try {
    for (const vp of [{ width: 1440, height: 900 }, { width: 375, height: 844 }]) {
      const key = vp.width;
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      await login(page, 'admin', 'Admin@12345');
      const adminRoutes = ['/dashboard', '/approvals', '/reports', '/base'];
      for (const route of adminRoutes) {
        await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1200);
        out[`admin ${route} @${key}`] = await page.evaluate(probe);
      }
      await ctx.close();
      const ctx2 = await browser.newContext({ viewport: vp });
      const p2 = await ctx2.newPage();
      await login(p2, 'e01', 'E01New@2026!');
      for (const route of ['/today', '/requests', '/reports']) {
        await p2.goto(BASE + route, { waitUntil: 'domcontentloaded' });
        await p2.waitForTimeout(1000);
        out[`e01 ${route} @${key}`] = await p2.evaluate(probe);
      }
      await ctx2.close();
    }
  } finally { await browser.close(); }
  console.log(JSON.stringify(out, null, 2));
})();

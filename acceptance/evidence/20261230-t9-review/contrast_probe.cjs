const pw = require('/home/lsir/.local/share/pnpm/global/5/node_modules/playwright');
const BASE = 'http://127.0.0.1:18181';
const contrastFn = () => {
  const parse = (s) => { const m = String(s).match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]]; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const blend = (fg, bg) => [fg[0] * fg[3] + bg[0] * (1 - fg[3]), fg[1] * fg[3] + bg[1] * (1 - fg[3]), fg[2] * fg[3] + bg[2] * (1 - fg[3])];
  const out = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const el = n.parentElement;
      if (!el || el.closest('script,style,noscript,svg title,[aria-hidden="true"]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let node;
  while ((node = walker.nextNode())) {
    const el = node.parentElement;
    if (!el || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const fg = parse(cs.color); if (!fg) continue;
    const bgLayers = []; let skip = false; let op = 1;
    for (let a = el; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.opacity !== '1') { skip = true; break; }
      if (a !== document.documentElement && s.backgroundImage !== 'none') { skip = true; break; }
      const bg = parse(s.backgroundColor);
      if (bg && bg[3] > 0) bgLayers.push(bg);
      if (a === document.body) break;
    }
    if (skip || !bgLayers.length) continue;
    let bg = [255, 255, 255];
    for (let i = bgLayers.length - 1; i >= 0; i--) bg = blend(bgLayers[i], bg);
    const fgComp = fg[3] < 1 ? blend(fg, bg) : fg;
    const fs = parseFloat(cs.fontSize); const fw = parseInt(cs.fontWeight, 10) || 400;
    const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
    const r = ratio(fgComp, bg);
    const min = large ? 3 : 4.5;
    if (r + 0.01 < min) {
      const text = node.nodeValue.trim().replace(/\s+/g, ' ').slice(0, 50);
      const key = [text, Math.round(r * 10), cs.color, cs.backgroundColor, fs].join('|');
      if (seen.has(key)) continue; seen.add(key);
      out.push({ text, ratio: Math.round(r * 100) / 100, min, fg: cs.color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(',')})`, fs, fw, tag: el.tagName, cls: String(el.className).slice(0, 70) });
    }
  }
  return out.sort((a, b) => a.ratio - b.ratio).slice(0, 40);
};
async function login(page, u, p) {
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#login-username', u); await page.fill('#login-password', p);
  await page.getByRole('button', { name: '登录' }).click();
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), null, { timeout: 8000 });
}
(async () => {
  const browser = await pw.chromium.launch({ headless: true });
  const res = {};
  try {
    for (const vp of [{ width: 1440, height: 900 }, { width: 375, height: 844 }]) {
      const tag = vp.width;
      let ctx = await browser.newContext({ viewport: vp }); let page = await ctx.newPage();
      await login(page, 'admin', 'Admin@12345');
      for (const route of ['/dashboard', '/approvals', '/reports', '/base']) {
        await page.goto(BASE + route, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(900);
        res[`admin ${route} @${tag}`] = await page.evaluate(contrastFn);
      }
      await ctx.close();
      ctx = await browser.newContext({ viewport: vp }); page = await ctx.newPage();
      await login(page, 'e01', 'E01New@2026!');
      for (const route of ['/today', '/requests', '/reports']) {
        await page.goto(BASE + route, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(900);
        res[`e01 ${route} @${tag}`] = await page.evaluate(contrastFn);
      }
      await ctx.close();
    }
  } finally { await browser.close(); }
  console.log(JSON.stringify(res, null, 2));
})();

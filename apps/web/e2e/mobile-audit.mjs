import { chromium } from 'playwright-core';
const base = 'http://localhost:8100', out = process.env.SHOT_DIR + '/mobile';
const W = +(process.env.VW || 390);
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM, args: ['--no-sandbox'] });
const routes = {
  admin: ['/', '/notifications', '/day', '/planning', '/visits', '/rcpa', '/campaigns', '/attendance', '/corrections', '/claims', '/targets', '/secondary', '/map', '/reports', '/invoices', '/payments', '/stock', '/parties', '/sales-reports', '/doctors', '/chemists', '/products', '/holidays', '/team', '/payslips', '/hr', '/handover', '/assistant', '/billing', '/settings', '/account'],
  ravi: ['/', '/day', '/planning', '/visits', '/rcpa', '/attendance', '/claims', '/targets', '/secondary', '/payments', '/doctors', '/payslips'],
};
for (const [u, list] of Object.entries(routes)) {
  const ctx = await browser.newContext({ viewport: { width: W, height: 800 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  await p.goto(base + '/login');
  await p.getByLabel('Company code').fill('demo-pharma'); await p.getByLabel('Username').fill(u); await p.getByLabel('Password').fill('Demo@12345');
  await p.getByRole('button', { name: 'Sign in' }).click(); await p.locator('main.main').waitFor();
  for (const r of list) {
    await p.goto(base + r); await p.waitForTimeout(700);
    const res = await p.evaluate(() => {
      const vw = window.innerWidth, bad = [], small = [], zoom = [];
      const inScroller = (el) => { for (let e = el.parentElement; e; e = e.parentElement) { const o = getComputedStyle(e).overflowX; if ((o === 'auto' || o === 'scroll') && e.scrollWidth > e.clientWidth) return true; } return false; };
      document.querySelectorAll('main *').forEach((el) => {
        const b = el.getBoundingClientRect(); if (!b.width || !b.height) return;
        if (b.right > vw + 1 && !inScroller(el)) bad.push((el.tagName + '.' + (el.className?.baseVal ?? el.className)).slice(0, 40));
      });
      document.querySelectorAll('main button, main a.btn, main a, main select, main input:not([type=checkbox]):not([type=radio]), .phonebar a, .phonebar button').forEach((el) => {
        const b = el.getBoundingClientRect(); if (!b.width || !b.height) return;
        if (b.height < 36) small.push(`${el.tagName}:${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 18)}(${Math.round(b.height)})`);
      });
      document.querySelectorAll('main input, main select, main textarea').forEach((el) => { if (parseFloat(getComputedStyle(el).fontSize) < 16 && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'file') zoom.push(el.tagName); });
      const scrollers = [...document.querySelectorAll('main *')].filter((e) => { const o = getComputedStyle(e).overflowX; return (o === 'auto' || o === 'scroll') && e.scrollWidth > e.clientWidth + 1; }).map((e) => e.className.toString().slice(0, 20));
      return { page: document.documentElement.scrollWidth > vw + 1, bad: [...new Set(bad)].slice(0, 4), small: [...new Set(small)].slice(0, 5), nsmall: small.length, zoom: zoom.length, scrollers: scrollers.length };
    });
    const flag = res.page || res.bad.length || res.nsmall || res.zoom || res.scrollers;
    console.log(`${flag ? '!' : '.'} ${u}${r}`.padEnd(26), res.page ? 'PAGE-OVERFLOW ' : '', res.bad.length ? 'wide:' + res.bad.join('|') + ' ' : '', res.scrollers ? `h-scroll×${res.scrollers} ` : '', res.nsmall ? `small×${res.nsmall}:${res.small.slice(0, 3).join(',')} ` : '', res.zoom ? `zoomInputs×${res.zoom}` : '');
    await p.screenshot({ path: `${out}/${W}-${u}${r === '/' ? '-home' : r.replace(/\//g, '-')}.png`, fullPage: false });
  }
}
await browser.close();

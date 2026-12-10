// Checks the built site (run `npm run build` first): every public page is real HTML with the tags search engines
// and answer engines need, and the facts (prices, names) agree everywhere. `npm run test:seo`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const ORIGIN = 'https://dose.milarch.in';
const routes = JSON.parse(fs.readFileSync(path.join(dist, '.pages', 'routes.json'), 'utf8'));
const read = (f) => fs.readFileSync(path.join(dist, f), 'utf8');
const pages = Object.entries(routes).map(([p, f]) => ({ p, html: read(path.join('.pages', f)) }));
const one = (html, re) => (html.match(re) || [])[1];
const ld = (html) => JSON.parse(one(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/));
const types = (html) => ld(html)['@graph'].map((n) => n['@type']);

test('every public route is prerendered', () => {
  for (const p of ['/', '/features', '/pricing', '/faq', '/pharma-field-force-software-india', '/contact', '/terms', '/privacy', '/dpa', '/refund-policy', '/delivery']) {
    assert.ok(routes[p], `${p} missing from routes.json`);
  }
});

test('each page has unique title and description, canonical, OG and Twitter tags', () => {
  const titles = new Set(), descs = new Set();
  for (const { p, html } of pages) {
    const title = one(html, /<title>([^<]+)<\/title>/);
    const desc = one(html, /<meta name="description" content="([^"]+)"/);
    assert.ok(title && title.length <= 70, `${p} title: ${title}`);
    assert.ok(desc && desc.length >= 50 && desc.length <= 200, `${p} description length ${desc?.length}`);
    assert.equal((html.match(/<title>/g) || []).length, 1, `${p} has one <title>`);
    assert.equal((html.match(/<meta name="description"/g) || []).length, 1, `${p} has one description`);
    assert.ok(!titles.has(title) && !descs.has(desc), `${p} duplicates another page`);
    titles.add(title); descs.add(desc);
    assert.equal(one(html, /<link rel="canonical" href="([^"]+)"/), ORIGIN + p);
    assert.equal(one(html, /<meta property="og:url" content="([^"]+)"/), ORIGIN + p);
    assert.match(one(html, /<meta property="og:image" content="([^"]+)"/), /^https:\/\/dose\.milarch\.in\/og\/.+\.png$/);
    assert.equal(one(html, /<meta name="twitter:card" content="([^"]+)"/), 'summary_large_image');
    assert.doesNotMatch(html, /<meta name="robots" content="[^"]*noindex/, `${p} must be indexable`);
  }
});

test('each page has real content in #root and exactly one h1', () => {
  for (const { p, html } of pages) {
    const body = one(html, /<div id="root">([\s\S]*)<\/div>/);
    assert.ok(body && body.replace(/<[^>]+>/g, '').length > 400, `${p} has too little text`);
    assert.equal((body.match(/<h1[\s>]/g) || []).length, 1, `${p} h1 count`);
    for (const img of body.match(/<img [^>]*>/g) || []) {
      assert.match(img, /alt="/, `${p}: ${img}`);
      assert.match(img, /width="\d+"/, `${p}: ${img}`);
    }
  }
});

test('structured data parses and has the right types', () => {
  const byPath = Object.fromEntries(pages.map(({ p, html }) => [p, types(html)]));
  for (const t of Object.values(byPath)) assert.ok(t.includes('Organization') && t.includes('WebSite'));
  assert.ok(byPath['/'].includes('SoftwareApplication'));
  assert.ok(byPath['/pricing'].includes('SoftwareApplication'));
  assert.ok(byPath['/faq'].includes('FAQPage'));
  assert.ok(byPath['/pharma-field-force-software-india'].includes('Article'));
  assert.ok(byPath['/features'].includes('BreadcrumbList'));
  assert.ok(!byPath['/'].includes('BreadcrumbList'));
  const app = ld(pages.find((x) => x.p === '/').html)['@graph'].find((n) => n['@type'] === 'SoftwareApplication');
  const price = (name) => app.offers.find((o) => o.name === name).price;
  assert.deepEqual([price('Starter'), price('Growth'), price('Enterprise')], ['299', '499', '799']);
  assert.ok(app.offers.every((o) => o.priceCurrency === 'INR'));
  assert.equal(app.aggregateRating, undefined, 'no made-up ratings');
});

test('FAQPage answers match the visible FAQ', () => {
  const { html } = pages.find((x) => x.p === '/faq');
  const faq = ld(html)['@graph'].find((n) => n['@type'] === 'FAQPage');
  assert.ok(faq.mainEntity.length >= 20);
  for (const q of faq.mainEntity) assert.ok(html.includes(q.name.replace(/&/g, '&amp;').replace(/'/g, '&#x27;')), `visible: ${q.name}`);
});

test('internal links point at real pages', () => {
  const app = /^\/(login|signup|platform)/;
  for (const { p, html } of pages) {
    for (const href of html.match(/href="\/[^"#]*"/g) || []) {
      const to = href.slice(6, -1).split('?')[0];
      if (/\.(css|js|png|svg|ico|webmanifest|txt|webp)$/.test(to)) continue;
      assert.ok(routes[to] || app.test(to), `${p} links to unknown ${to}`);
    }
  }
});

test('robots.txt, sitemap.xml and llms.txt agree', () => {
  const robots = read('robots.txt'), sitemap = read('sitemap.xml'), llms = read('llms.txt'), full = read('llms-full.txt');
  assert.match(robots, /^Sitemap: https:\/\/dose\.milarch\.in\/sitemap\.xml$/m);
  for (const d of ['/api/', '/platform', '/login']) assert.match(robots, new RegExp(`^Disallow: ${d}$`, 'm'));
  assert.match(robots, /^User-agent: GPTBot$/m);
  assert.match(robots, /^User-agent: ClaudeBot$/m);
  for (const p of Object.keys(routes)) assert.ok(sitemap.includes(`<loc>${ORIGIN}${p}</loc>`), `sitemap has ${p}`);
  assert.doesNotMatch(sitemap, /platform|login|signup/);
  for (const t of [llms, full]) for (const s of ['₹299', '₹499', '₹799', 'Milarch Pharmacy Private Limited']) assert.ok(t.includes(s), s);
  assert.ok(full.length > 10000, 'llms-full.txt has the page text');
});

test('the app shell itself is not dressed up as a public page', () => {
  const shell = read('index.html');
  assert.match(shell, /<div id="root"><\/div>/);
  assert.doesNotMatch(shell, /rel="canonical"|og:url/);
});

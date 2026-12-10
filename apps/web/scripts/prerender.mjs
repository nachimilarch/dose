// After `vite build` (client) and `vite build --ssr src/prerender.tsx` (into dist-ssr), write one HTML file per
// public page into dist/.pages/, plus sitemap.xml, llms.txt and llms-full.txt into dist/.
// The API serves dist/.pages/<name>.html for those paths (apps/api/src/web.js); express.static never serves dot-folders.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const ssr = await import(pathToFileURL(path.join(root, 'dist-ssr', 'prerender.js')).href);
const { render, PUBLIC_ROUTES, jsonLdFor, llmsTxt, sitemapXml, ORIGIN, OG_IMAGE, ENTITY } = ssr;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const pageFile = (p) => (p === '/' ? 'home' : p.slice(1).replace(/\//g, '_')) + '.html';

const shell = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
if (!shell.includes('<div id="root"></div>')) throw new Error('dist/index.html has no empty #root: run vite build first');

function head(r) {
  const url = `${ORIGIN}${r.path}`;
  const ld = JSON.stringify(jsonLdFor(r.path)).replace(/</g, '\\u003c');
  return [
    `<title>${esc(r.title)}</title>`,
    `<meta name="description" content="${esc(r.description)}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />`,
    `<link rel="canonical" href="${url}" />`,
    `<link rel="alternate" hreflang="en-IN" href="${url}" />`,
    `<link rel="alternate" type="text/plain" title="llms.txt" href="${ORIGIN}/llms.txt" />`,
    `<meta property="og:type" content="${r.kind === 'article' ? 'article' : 'website'}" />`,
    `<meta property="og:site_name" content="${ENTITY.name}" />`,
    `<meta property="og:locale" content="en_IN" />`,
    `<meta property="og:title" content="${esc(r.title)}" />`,
    `<meta property="og:description" content="${esc(r.description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${OG_IMAGE}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="DOSE: every doctor call planned, detailed and proven" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(r.title)}" />`,
    `<meta name="twitter:description" content="${esc(r.description)}" />`,
    `<meta name="twitter:image" content="${OG_IMAGE}" />`,
    ...(r.path === '/' ? [`<link rel="preload" as="image" href="/marketing/desk-manager.webp" fetchpriority="high" />`] : []),
    `<script type="application/ld+json">${ld}</script>`,
  ].join('\n    ');
}

function page(r) {
  const body = render(r.path);
  if (!body || body.length < 500) throw new Error(`Prerender of ${r.path} is empty`);
  let html = shell
    .replace(/<title>[\s\S]*?<\/title>\s*/, '')
    .replace(/<meta name="description"[^>]*>\s*/, '')
    .replace('</head>', `  ${head(r)}\n  </head>`);
  // A signed-in visitor to / goes to their app home: boot.js clears the marketing HTML before it paints.
  const boot = r.path === '/' ? '\n    <script src="/boot.js"></script>' : '';
  html = html.replace('<div id="root"></div>', `<div id="root">${body}</div>${boot}`);
  return html;
}

// Plain text of the page's <main> (or whole body), for llms-full.txt.
function text(html) {
  const main = html.match(/<main[\s\S]*?<\/main>/)?.[0] ?? html;
  return main
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
    .replace(/<\/(h[1-6])>/g, '\n').replace(/<h([1-6])[^>]*>/g, (_, n) => '\n' + '#'.repeat(Number(n) + 1) + ' ')
    .replace(/<li[^>]*>/g, '\n- ').replace(/<\/(p|div|section|tr|summary|details|ul|ol|header|article)>/g, '\n')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

fs.mkdirSync(path.join(dist, '.pages'), { recursive: true });
const full = [llmsTxt().split('\n## Pages')[0].trim(), ''];
for (const r of PUBLIC_ROUTES) {
  const html = page(r);
  fs.writeFileSync(path.join(dist, '.pages', pageFile(r.path)), html);
  if (r.kind !== 'legal' || r.path === '/contact') full.push(`\n---\n\n# ${r.title}\nURL: ${ORIGIN}${r.path}\n\n${text(render(r.path))}`);
  console.log(`prerendered ${r.path.padEnd(36)} ${(html.length / 1024).toFixed(1)} kB`);
}
const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(dist, 'sitemap.xml'), sitemapXml(today));
fs.writeFileSync(path.join(dist, 'llms.txt'), llmsTxt());
fs.writeFileSync(path.join(dist, 'llms-full.txt'), full.join('\n') + '\n');
fs.writeFileSync(path.join(dist, '.pages', 'routes.json'), JSON.stringify(Object.fromEntries(PUBLIC_ROUTES.map((r) => [r.path, pageFile(r.path)])), null, 2));
fs.rmSync(path.join(root, 'dist-ssr'), { recursive: true, force: true });
console.log('wrote sitemap.xml, llms.txt, llms-full.txt');

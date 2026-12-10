// Serves the built web app (apps/web/dist) for search engines, AI crawlers and people.
// - Public marketing and policy pages get their prerendered HTML (dist/.pages, written by apps/web/scripts/prerender.mjs).
// - Every other page is the signed-in app: the SPA shell with `X-Robots-Tag: noindex`.
// - Hashed build assets are cached for a year; HTML is always revalidated.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

const YEAR = 'public, max-age=31536000, immutable';
const HTML = 'no-cache';
const NOINDEX = 'noindex, nofollow';

export function serveWeb(app, webDist) {
  const shellFile = path.join(webDist, 'index.html');
  if (!fs.existsSync(shellFile)) return false;

  // Path -> prerendered file. Missing (an older build) means every page falls back to the shell, still indexable for '/'.
  let pages = {};
  const routesFile = path.join(webDist, '.pages', 'routes.json');
  if (fs.existsSync(routesFile)) {
    try { pages = JSON.parse(fs.readFileSync(routesFile, 'utf8')); } catch { pages = {}; }
  }

  app.use(express.static(webDist, {
    index: false,
    maxAge: '1h',
    setHeaders(res, file) {
      const rel = path.relative(webDist, file).split(path.sep).join('/');
      if (rel.startsWith('assets/')) res.setHeader('Cache-Control', YEAR);
      else if (rel.endsWith('.html')) { res.setHeader('Cache-Control', HTML); res.setHeader('X-Robots-Tag', NOINDEX); }
      else if (/^(robots\.txt|sitemap\.xml|llms(-full)?\.txt)$/.test(rel)) res.setHeader('Cache-Control', 'public, max-age=3600');
    },
  }));

  app.get('/{*splat}', (req, res) => {
    const p = req.path;
    // /features/ -> /features (one URL per page)
    if (p.length > 1 && p.endsWith('/') && pages[p.replace(/\/+$/, '')]) {
      const q = req.originalUrl.slice(req.path.length);
      return res.redirect(301, p.replace(/\/+$/, '') + q);
    }
    const file = pages[p];
    if (file && fs.existsSync(path.join(webDist, '.pages', file))) {
      res.setHeader('Cache-Control', HTML);
      return res.sendFile(path.join(webDist, '.pages', file), { dotfiles: 'allow' });
    }
    // A missing file (an old asset, /wp-login.php, ...) is a real 404, not the app.
    if (/\.[a-z0-9]{1,8}$/i.test(p)) return res.status(404).type('text/plain').send('Not found');
    res.setHeader('Cache-Control', HTML);
    // The signed-in app and the operator console are never indexed. '/' is only the shell when no prerender exists.
    if (!(p === '/' && !pages['/'])) res.setHeader('X-Robots-Tag', NOINDEX);
    return res.sendFile(shellFile);
  });
  return true;
}

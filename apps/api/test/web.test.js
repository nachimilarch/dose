// Public pages are served prerendered and indexable; the app shell is noindex; assets are cached for a year. No database needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { serveWeb } from '../src/web.js';

let server, base, dir;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dose-web-'));
  fs.mkdirSync(path.join(dir, '.pages'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
  fs.writeFileSync(path.join(dir, '.pages', 'home.html'), '<!doctype html><title>Home</title><h1>Every doctor call</h1>');
  fs.writeFileSync(path.join(dir, '.pages', 'features.html'), '<!doctype html><title>Features</title><h1>Features</h1>');
  fs.writeFileSync(path.join(dir, '.pages', 'routes.json'), JSON.stringify({ '/': 'home.html', '/features': 'features.html' }));
  fs.writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dir, 'robots.txt'), 'User-agent: *\nAllow: /\n');
  fs.writeFileSync(path.join(dir, 'llms.txt'), '# DOSE\n');
  const app = express();
  serveWeb(app, dir);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const get = (p, opts) => fetch(base + p, { redirect: 'manual', ...opts });

test('home and public pages are prerendered and indexable', async () => {
  for (const [p, h1] of [['/', 'Every doctor call'], ['/features', 'Features']]) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('x-robots-tag'), null, p);
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    assert.match(await r.text(), new RegExp(`<h1>${h1}</h1>`));
  }
});

test('app pages get the SPA shell with noindex', async () => {
  for (const p of ['/day', '/platform', '/platform/companies', '/login', '/some/unknown']) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow', p);
    assert.match(await r.text(), /<div id="root"><\/div>/);
  }
});

test('trailing slash redirects to the one canonical URL', async () => {
  const r = await get('/features/?utm_source=x');
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), '/features?utm_source=x');
});

test('robots.txt and llms.txt are real text files, not the app', async () => {
  for (const p of ['/robots.txt', '/llms.txt']) {
    const r = await get(p);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/plain/);
    assert.doesNotMatch(await r.text(), /<div id="root">/);
  }
});

test('hashed assets are immutable; missing files are 404; prerender folder is not browsable', async () => {
  const a = await get('/assets/index-abc123.js');
  assert.equal(a.status, 200);
  assert.equal(a.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal((await get('/assets/index-old999.js')).status, 404);
  assert.equal((await get('/wp-login.php')).status, 404);
  const hidden = await get('/.pages/home.html');
  assert.notEqual(await hidden.text(), '<!doctype html><title>Home</title><h1>Every doctor call</h1>');
  const shell = await get('/index.html');
  assert.equal(shell.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('without a dist folder nothing is mounted', () => {
  assert.equal(serveWeb(express(), path.join(dir, 'nope')), false);
});

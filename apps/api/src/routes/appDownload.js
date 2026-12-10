// Public download of the DOSE Android app (no sign-in).
// The APK is not in the git repo: it sits on the server in APP_DOWNLOADS_DIR (default <repo>/downloads), as
//   android.apk   the signed release build (apps/mobile: npm run apk)
//   android.json  { "versionName": "1.1", "versionCode": 2, "updatedAt": "2026-12-10" }   (size and checksum are worked out here)
import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const router = Router();
const dir = () => process.env.APP_DOWNLOADS_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../downloads');

let cached = null; // { mtimeMs, size, meta }
function android() {
  const apk = path.join(dir(), 'android.apk');
  let st;
  try { st = fs.statSync(apk); } catch { return null; }
  if (!st.isFile()) return null;
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return { apk, ...cached.meta };
  let info = {};
  try { info = JSON.parse(fs.readFileSync(path.join(dir(), 'android.json'), 'utf8')); } catch { /* version unknown */ }
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex');
  const meta = {
    versionName: typeof info.versionName === 'string' ? info.versionName : null,
    versionCode: Number.isInteger(info.versionCode) ? info.versionCode : null,
    updatedAt: typeof info.updatedAt === 'string' ? info.updatedAt : st.mtime.toISOString().slice(0, 10),
    sizeBytes: st.size,
    sha256,
  };
  cached = { mtimeMs: st.mtimeMs, size: st.size, meta };
  return { apk, ...meta };
}

router.get('/app/android', (req, res) => {
  const a = android();
  if (!a) return res.json({ available: false });
  const { apk, ...meta } = a;
  res.json({ available: true, ...meta, url: '/api/app/android/download' });
});

router.get('/app/android/download', (req, res, next) => {
  const a = android();
  if (!a) return res.status(404).json({ error: 'The Android app is not available right now.' });
  const name = `DOSE${a.versionName ? `-${a.versionName.replace(/[^\w.-]/g, '')}` : ''}.apk`;
  res.setHeader('Cache-Control', 'no-cache');
  res.download(a.apk, name, { headers: { 'Content-Type': 'application/vnd.android.package-archive' } }, (err) => {
    if (err && !res.headersSent) next(err);
  });
});

export default router;

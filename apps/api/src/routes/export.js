import { Router } from 'express';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import rateLimit from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { createBackup } from '../backup/backup.js';
import { audit } from '../lib/audit.js';

const router = Router();
const limiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 3, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'You can download your data a few times every ten minutes. Please wait and try again.' } });

// A company's admin can download all their own data (JSON lines per table + uploaded files) at any time, even when the plan has lapsed.
// Password hashes are left out.
router.get('/export', requireAuth, requireRole('admin'), limiter, async (req, res, next) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cipher-export-'));
  try {
    audit(req, 'data.company_export');
    const r = await createBackup(req.org.id, { destDir: dir, includeSecrets: false, encrypt: false, record: false });
    res.download(r.file, `${req.org.slug}-data-export.tgz`, (err) => {
      fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      if (err && !res.headersSent) next(err);
    });
  } catch (e) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    next(e);
  }
});

export default router;

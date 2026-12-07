import { Router } from 'express';
import multer from 'multer';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { saveTenantFile, deleteTenantFile, resolveTenantFile, sniffImage } from '../files/storage.js';

const router = Router();
router.use(requireAuth, requireWritableSubscription);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 20 } });
const MAX_ASSETS_PER_PRODUCT = 60;

router.get('/products/:id/detailing', async (req, res) => {
  const [rows] = await req.db.query(
    'SELECT id, original_name, mime_type, size_bytes, sort_order FROM detailing_assets WHERE product_id = ? ORDER BY sort_order, id',
    [req.params.id]
  );
  res.json(rows.map((r) => ({ ...r, url: `/api/detailing/${r.id}/file` })));
});

router.post('/products/:id/detailing', requireRole('admin'), upload.array('images', 20), async (req, res) => {
  const [[product]] = await req.db.query('SELECT id FROM products WHERE id = ?', [req.params.id]);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  if (!req.files?.length) return res.status(400).json({ error: 'Attach one or more images in the "images" field' });

  const [[{ n, maxSort }]] = await req.db.query('SELECT COUNT(*) AS n, COALESCE(MAX(sort_order), 0) AS maxSort FROM detailing_assets WHERE product_id = ?', [product.id]);
  if (n + req.files.length > MAX_ASSETS_PER_PRODUCT) return res.status(400).json({ error: `A product can have at most ${MAX_ASSETS_PER_PRODUCT} detailing images` });

  const saved = [];
  const rejected = [];
  let order = maxSort;
  for (const f of req.files) {
    const kind = sniffImage(f.buffer);
    if (!kind) { rejected.push({ name: f.originalname, reason: 'Not a PNG, JPEG or WebP image' }); continue; }
    const rel = await saveTenantFile(req.org.id, 'detailing', f.buffer, kind.ext);
    const [r] = await req.db.query(
      'INSERT INTO detailing_assets (product_id, file_path, original_name, mime_type, size_bytes, sort_order, uploaded_by) VALUES (?,?,?,?,?,?,?)',
      [product.id, rel, f.originalname.slice(0, 200), kind.mime, f.size, ++order, req.user.id]
    );
    saved.push({ id: r.insertId, url: `/api/detailing/${r.insertId}/file` });
  }
  res.status(201).json({ saved, rejected });
});

// Authenticated file download. The id is looked up inside THIS company's database only.
router.get('/detailing/:assetId/file', async (req, res) => {
  const [[a]] = await req.db.query('SELECT file_path, mime_type FROM detailing_assets WHERE id = ?', [req.params.assetId]);
  const abs = a ? resolveTenantFile(req.org.id, a.file_path) : null;
  if (!abs) return res.sendStatus(404);
  res.set('Content-Type', a.mime_type).set('X-Content-Type-Options', 'nosniff').set('Cache-Control', 'private, max-age=300');
  res.sendFile(abs, (err) => err && !res.headersSent && res.sendStatus(404));
});

router.delete('/detailing/:assetId', requireRole('admin'), async (req, res) => {
  const [[a]] = await req.db.query('SELECT file_path FROM detailing_assets WHERE id = ?', [req.params.assetId]);
  if (!a) return res.status(404).json({ error: 'Not found' });
  await req.db.query('DELETE FROM detailing_assets WHERE id = ?', [req.params.assetId]);
  await deleteTenantFile(req.org.id, a.file_path);
  res.json({ ok: true });
});

export default router;

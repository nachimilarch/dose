import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole, requireWritableSubscription } from '../middleware/auth.js';
import { registerImporter } from '../imports/engine.js';

const router = Router();
router.use(requireAuth, requireWritableSubscription);

const num = (max) =>
  z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number({ invalid_type_error: 'must be a number' }).min(0, 'cannot be negative').max(max, 'is too large').nullable()
  );
const productSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(150),
  packaging: z.string().trim().max(40).nullish().transform((v) => v || null),
  hsn_code: z.string().trim().max(20).nullish().transform((v) => v || null),
  gst_percent: num(100),
  pts: num(10_000_000),
  ptr: num(10_000_000),
  mrp: num(10_000_000),
});

router.get('/products', async (req, res) => {
  const [rows] = await req.db.query(
    `SELECT p.*, (SELECT COUNT(*) FROM detailing_assets d WHERE d.product_id = p.id) AS detailing_count
       FROM products p WHERE p.is_active = 1 ORDER BY p.name`
  );
  res.json(rows);
});

router.post('/products', requireRole('admin'), async (req, res) => {
  const body = productSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const p = body.data;
  try {
    const [r] = await req.db.query(
      'INSERT INTO products (code, name, packaging, hsn_code, gst_percent, pts, ptr, mrp) VALUES (?,?,?,?,?,?,?,?)',
      [p.code, p.name, p.packaging, p.hsn_code, p.gst_percent, p.pts, p.ptr, p.mrp]
    );
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A product with this code already exists' });
    throw e;
  }
});

router.put('/products/:id', requireRole('admin'), async (req, res) => {
  const body = productSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  const p = body.data;
  const [r] = await req.db.query(
    'UPDATE products SET code=?, name=?, packaging=?, hsn_code=?, gst_percent=?, pts=?, ptr=?, mrp=? WHERE id=?',
    [p.code, p.name, p.packaging, p.hsn_code, p.gst_percent, p.pts, p.ptr, p.mrp, req.params.id]
  );
  if (!r.affectedRows) return res.status(404).json({ error: 'Product not found' });
  res.json({ ok: true });
});

router.delete('/products/:id', requireRole('admin'), async (req, res) => {
  // Soft delete keeps history (targets, DCRs) intact.
  const [r] = await req.db.query('UPDATE products SET is_active = 0 WHERE id = ?', [req.params.id]);
  if (!r.affectedRows) return res.status(404).json({ error: 'Product not found' });
  res.json({ ok: true });
});

// ---------------- bulk import (CSV / XLSX) ----------------
registerImporter(router, {
  path: 'products',
  kind: 'products',
  templateName: 'products-template.csv',
  templateCsv: 'code,name,packaging,hsn_code,gst_percent,pts,ptr,mrp\nP001,Sample Tablet 10x10,10x10,30049099,12,85.00,95.00,120.00\n',
  // Header aliases so a company can upload the sheet it already has (including Cipher's old column names).
  aliases: {
    code: ['code', 'product_code', 'product code', 'item code', 'sku'],
    name: ['name', 'product_name', 'product name', 'item name', 'product'],
    packaging: ['packaging', 'pack', 'packing'],
    hsn_code: ['hsn_code', 'hsn', 'hsn code'],
    gst_percent: ['gst_percent', 'gst', 'gst %', 'gst%'],
    pts: ['pts', 'price to stockist'],
    ptr: ['ptr', 'price to retailer'],
    mrp: ['mrp'],
  },
  required: ['code', 'name'],
  schema: productSchema,
  keyOf: (p) => `c:${p.code}`,
  async commit(conn, items) {
    let inserted = 0, updated = 0;
    // Classify by existence: affectedRows can't tell "updated" from "unchanged" reliably.
    const [existing] = await conn.query('SELECT code FROM products WHERE code IN (?)', [items.map((i) => i.data.code)]);
    const known = new Set(existing.map((r) => r.code));
    for (const { data: p } of items) {
      await conn.query(
        `INSERT INTO products (code, name, packaging, hsn_code, gst_percent, pts, ptr, mrp)
         VALUES (?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE name=VALUES(name), packaging=VALUES(packaging), hsn_code=VALUES(hsn_code),
           gst_percent=VALUES(gst_percent), pts=VALUES(pts), ptr=VALUES(ptr), mrp=VALUES(mrp), is_active=1`,
        [p.code, p.name, p.packaging, p.hsn_code, p.gst_percent, p.pts, p.ptr, p.mrp]
      );
      if (known.has(p.code)) updated++; else inserted++;
    }
    return { inserted, updated };
  },
});

export default router;

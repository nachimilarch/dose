import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { platform } from '../db/platform.js';
import { getTenant } from '../db/tenants.js';
import { saveTenantFile, deleteTenantFile, resolveTenantFile, sniffImage } from '../files/storage.js';

export const publicLogo = Router();
export const settings = Router();

const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #5B52A3');
const textField = (n) => z.string().trim().max(n);
const settingsSchema = z
  .object({
    company_name: textField(150).min(2),
    tagline: textField(150),
    primary_color: colour,
    accent_color: colour,
    address: textField(300),
    phone: textField(30),
    email: z.string().trim().email().max(190).or(z.literal('')),
    website: textField(190),
    gst_number: textField(20),
    dl_number: textField(100), // drug licence number(s), printed on invoices
    sample_limit_mode: z.enum(['off', 'warn', 'block']), // UCPMP yearly sample limit per doctor (lib/ucpmp.js)
    bank_details: textField(300),
    invoice_terms: textField(500),
    professional_tax: z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, 'Enter an amount like 200').or(z.literal('')),
    leave_entitlement: z.string().trim().regex(/^\d{1,3}$/, 'Whole days, e.g. 18').or(z.literal('')),
    invoice_prefix: z.string().trim().max(4, 'Invoice prefix: 4 characters at most, because GST allows 16 for the whole invoice number').regex(/^[A-Za-z0-9/-]*$/, 'Letters, digits, / and - only'),
    tour_deadline_day: z.string().trim().regex(/^\d{1,2}$/, 'A day of the month, 1 to 28, or 0 for none').refine((v) => Number(v) <= 28, 'Choose a day from 1 to 28, or 0 for none'),
    geofence_radius_m: z.string().trim().regex(/^\d{2,4}$/, 'Metres, e.g. 100').refine((v) => Number(v) >= 25 && Number(v) <= 1000, 'Choose between 25 and 1000 metres'),
  })
  .partial()
  .strict();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

// Public logo file for the login screen (a logo is not sensitive).
publicLogo.get('/public/logo/:slug', async (req, res) => {
  const [[org]] = await platform.query("SELECT id FROM organizations WHERE slug = ? AND status = 'active'", [req.params.slug.toLowerCase()]);
  const tenant = org ? await getTenant(org.id) : null;
  if (!tenant) return res.sendStatus(404);
  const [[row]] = await tenant.db.query("SELECT value FROM settings WHERE `key` = 'logo_path'");
  const abs = row?.value ? resolveTenantFile(org.id, row.value) : null;
  if (!abs) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=300');
  res.sendFile(abs, (err) => err && !res.headersSent && res.sendStatus(404));
});

settings.use(requireAuth);

settings.get('/settings', async (req, res) => {
  const [rows] = await req.db.query('SELECT `key`, value FROM settings');
  // Only what this page edits: rules with their own screens (retention, assistant, two-step sign-in) stay out.
  const out = Object.fromEntries(rows.filter((r) => r.key in settingsSchema.shape).map((r) => [r.key, r.value]));
  out.logo_url = rows.some((r) => r.key === 'logo_path' && r.value) ? `/api/public/logo/${req.org.slug}` : null;
  res.json(out);
});

settings.put('/settings', requireRole('admin'), async (req, res) => {
  // The page sends every field back. Unchanged ones are left alone, so an older value that today's rules refuse (a long invoice prefix) does not block the rest.
  const [rows] = await req.db.query('SELECT `key`, value FROM settings');
  const now = new Map(rows.map((r) => [r.key, r.value]));
  const body = settingsSchema.safeParse(Object.fromEntries(Object.entries(req.body ?? {}).filter(([k, v]) => !now.has(k) || now.get(k) !== v)));
  if (!body.success) return res.status(400).json({ error: body.error.issues[0].message });
  for (const [k, v] of Object.entries(body.data)) {
    await req.db.query('INSERT INTO settings (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [k, v]);
  }
  if (body.data.company_name) await platform.query('UPDATE organizations SET name = ? WHERE id = ?', [body.data.company_name, req.org.id]);
  res.json({ ok: true });
});

settings.post('/settings/logo', requireRole('admin'), upload.single('logo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Attach an image in the "logo" field' });
  const kind = sniffImage(req.file.buffer);
  if (!kind) return res.status(400).json({ error: 'Logo must be a PNG, JPEG or WebP image' });
  const [[old]] = await req.db.query("SELECT value FROM settings WHERE `key` = 'logo_path'");
  const rel = await saveTenantFile(req.org.id, 'branding', req.file.buffer, kind.ext);
  await req.db.query("INSERT INTO settings (`key`, value) VALUES ('logo_path', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [rel]);
  if (old?.value) await deleteTenantFile(req.org.id, old.value);
  res.json({ logo_url: `/api/public/logo/${req.org.slug}` });
});

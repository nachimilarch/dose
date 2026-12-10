import multer from 'multer';
import { parse } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';

/** Shared helpers for row schemas. */
export const optText = (max) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const optNum = (max, { min = 0 } = {}) =>
  z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number({ invalid_type_error: 'must be a number' }).min(min, `cannot be below ${min}`).max(max, 'is too large').nullable()
  );
/** Accepts 2026-03-31 or 31-03-2026 / 31/03/2026 (day first, as written in India). Blank = none. */
export const optDate = z.preprocess((v) => {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  return dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : s;
}, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date like 2026-03-31 or 31-03-2026').refine((s) => {
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, 'is not a real date').nullable());

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

async function readRows(file) {
  if (file.originalname.toLowerCase().endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(file.buffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      rows.push(row.values.slice(1).map((v) => {
        if (v instanceof Date) return v.toISOString().slice(0, 10);
        return v && typeof v === 'object' && 'result' in v ? v.result : v;
      }));
    });
    return rows;
  }
  return parse(file.buffer.toString('utf8'), { bom: true, skip_empty_lines: true, relax_column_count: true });
}

const headerMap = (headers, aliases) => {
  const map = {};
  for (const [field, names] of Object.entries(aliases)) {
    const idx = headers.findIndex((h) => names.includes(String(h).trim().toLowerCase()));
    if (idx >= 0) map[field] = idx;
  }
  return map;
};

/**
 * Adds  GET /<path>/import/template  and  POST /<path>/import?mode=preview|commit  to a router.
 * Flow: read file -> map headers -> validate each row -> (optional) cross-check against existing data -> commit in one transaction.
 *
 * spec: {
 *   path, kind, templateName, templateCsv, aliases, required:[field...], schema (zod, per row),
 *   keyOf(data) -> string    // rows sharing a key within one file are rejected
 *   maxRows?                 // default 5000
 *   prepare?(db, items, req) // -> { items, errors, refusal? }  (cross-checks, e.g. resolving usernames); runs for preview too
 *   afterCommit?(req, items, result)
 *   commit(conn, items, ctx) // -> { inserted, updated, extra? }
 * }
 */
export function registerImporter(router, spec) {
  const maxRows = spec.maxRows ?? 5000;
  router.get(`/${spec.path}/import/template`, requireRole('admin'), requireAddon('insights'), (req, res) => {
    res.type('text/csv').attachment(spec.templateName).send(spec.templateCsv);
  });

  router.post(`/${spec.path}/import`, requireRole('admin'), requireAddon('insights'), // Growth feature (setup and the trial have it)
    upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Attach a .csv or .xlsx file in the "file" field' });
    const commit = req.query.mode === 'commit';
    let rows;
    try {
      rows = await readRows(req.file);
    } catch {
      return res.status(400).json({ error: 'Could not read the file. Upload a valid .csv or .xlsx' });
    }
    if (rows.length < 2) return res.status(400).json({ error: 'The file has no data rows' });
    if (rows.length - 1 > maxRows) return res.status(400).json({ error: `Too many rows (max ${maxRows} per upload)` });

    const map = headerMap(rows[0], spec.aliases);
    const missing = spec.required.filter((f) => map[f] === undefined);
    if (missing.length) {
      return res.status(400).json({ error: `The first row must contain ${spec.required.map((f) => `"${f}"`).join(' and ')} columns (see the template)` });
    }

    let items = [];
    let errors = [];
    const seen = new Set();
    rows.slice(1).forEach((r, i) => {
      const rowNo = i + 2;
      const obj = {};
      for (const [field, idx] of Object.entries(map)) obj[field] = r[idx] == null ? '' : String(r[idx]).trim();
      const parsed = spec.schema.safeParse(obj);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return errors.push({ row: rowNo, message: `${issue.path.join('.') || 'row'}: ${issue.message}` });
      }
      const key = spec.keyOf(parsed.data);
      if (seen.has(key)) return errors.push({ row: rowNo, message: `Duplicate of an earlier row in this file (${key.replace(/^[a-z]:/, '')})` });
      seen.add(key);
      items.push({ row: rowNo, data: parsed.data });
    });

    if (spec.prepare && items.length) {
      const out = await spec.prepare(req.db, items, req);
      if (out.refusal) return res.status(409).json({ error: out.refusal }); // file-level refusal, e.g. over the seat limit
      items = out.items;
      errors = errors.concat(out.errors).sort((a, b) => a.row - b.row);
    }

    let result = { inserted: 0, updated: 0, extra: undefined };
    if (commit && items.length) {
      const conn = await req.db.getConnection();
      try {
        await conn.beginTransaction();
        result = await spec.commit(conn, items, req);
        await conn.commit();
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
      if (spec.afterCommit) await spec.afterCommit(req, items, result);
    }

    await req.db.query(
      'INSERT INTO import_jobs (kind, file_name, status, total_rows, valid_rows, inserted_rows, updated_rows, errors, created_by) VALUES (?,?,?,?,?,?,?,?,?)',
      [spec.kind, req.file.originalname.slice(0, 200), commit ? 'committed' : 'previewed', rows.length - 1, items.length, result.inserted, result.updated, JSON.stringify(errors.slice(0, 200)), req.user.id]
    );

    res.json({
      mode: commit ? 'commit' : 'preview',
      totalRows: rows.length - 1,
      validRows: items.length,
      errorRows: errors.length,
      inserted: result.inserted,
      updated: result.updated,
      errors: errors.slice(0, 50),
      sample: items.slice(0, 5).map((i) => spec.sample ? spec.sample(i.data) : i.data),
      ...(result.extra ? { extra: result.extra } : {}),
    });
  });
}

import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireWritableSubscription, teamUserIds } from '../middleware/auth.js';
import { requireAddon } from '../middleware/addons.js';
import { todayIST, dateStr, monthStr, bad, scope, inClause, range, managesUser, sendCsv } from '../lib/access.js';
import { geofenceRadius, haversineMetres, MAX_PIN_ACCURACY_M } from '../lib/geo.js';
import { tx, BookError, num, r2 } from '../lib/books.js';
import { recompute } from './secondary.js';

/**
 * Chemist and stockist calls (same location check as doctor calls) and the orders taken on them. Every order line also
 * becomes a secondary-sales row, so target achievement follows what reps actually sell.
 */
const router = Router();
router.use(['/chemists', '/chemist-visits', '/orders'], requireAuth, requireWritableSubscription);

const nowTimeIST = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false });
const isStockist = (c) => /stockist/i.test(c?.type ?? '');
const hasPin = (c) => c.latitude != null && c.longitude != null;

/** Can the signed-in person call on this chemist? Their own list; managers also their team's; admin any. */
async function chemistAccess(req, chemistId) {
  const [[c]] = await req.db.query(
    `SELECT c.id, c.name, c.type, c.address, c.phone, c.latitude, c.longitude, c.location_set_at, u.full_name AS location_set_by_name
       FROM chemists c LEFT JOIN users u ON u.id = c.location_set_by WHERE c.id = ? AND c.is_active = 1`, [chemistId]);
  if (!c) return { status: 404, error: 'Chemist not found' };
  if (req.user.role === 'admin') return { c, own: true };
  const [rows] = await req.db.query('SELECT user_id FROM chemist_assignments WHERE chemist_id = ?', [chemistId]);
  const ids = rows.map((r) => r.user_id);
  if (ids.includes(req.user.id)) return { c, own: true };
  if (req.user.role !== 'L1') {
    const team = await teamUserIds(req.db, req.user.id);
    if (ids.some((i) => team.includes(i))) return { c, own: true, joint: true };
  }
  return { status: 403, error: 'That chemist is not assigned to you or your team' };
}

// ---- the rep's own list, with today's status ----
router.get('/chemists/mine', async (req, res) => {
  const who = req.query.userId ? Number(req.query.userId) : req.user.id;
  if (who !== req.user.id && !(await managesUser(req, who))) return res.status(403).json({ error: 'Not allowed to view that person\'s chemists' });
  const [rows] = await req.db.query(
    `SELECT c.id, c.name, c.type, c.address, (c.latitude IS NOT NULL) AS has_location,
            (SELECT MAX(v.visit_date) FROM chemist_visits v WHERE v.chemist_id = c.id) AS last_visit,
            EXISTS(SELECT 1 FROM chemist_visits v WHERE v.chemist_id = c.id AND v.user_id = ? AND v.visit_date = ?) AS visited_today
       FROM chemists c JOIN chemist_assignments a ON a.chemist_id = c.id WHERE c.is_active = 1 AND a.user_id = ? ORDER BY c.name`, [who, todayIST(), who]);
  res.json(rows.map((r) => ({ ...r, has_location: !!r.has_location, visited_today: !!r.visited_today, stockist: isStockist(r) })));
});

router.get('/chemists/:id/call-kit', async (req, res) => {
  const a = await chemistAccess(req, Number(req.params.id));
  if (a.error) return res.status(a.status).json({ error: a.error });
  const c = a.c;
  const [products] = await req.db.query('SELECT id, name, pts, ptr, mrp FROM products WHERE is_active = 1 ORDER BY name');
  const [stockists] = await req.db.query("SELECT id, name FROM chemists WHERE is_active = 1 AND type LIKE '%stockist%' AND id <> ? ORDER BY name", [c.id]);
  const [[done]] = await req.db.query('SELECT id, visit_time FROM chemist_visits WHERE user_id = ? AND chemist_id = ? AND visit_date = ?', [req.user.id, c.id, todayIST()]);
  res.json({
    chemist: { id: c.id, name: c.name, type: c.type, stockist: isStockist(c), address: c.address, latitude: hasPin(c) ? Number(c.latitude) : null, longitude: hasPin(c) ? Number(c.longitude) : null, locationSetBy: c.location_set_by_name },
    canReport: a.own, radiusM: await geofenceRadius(req.db),
    products: products.map((p) => ({ id: p.id, name: p.name, rate: rateFor(c, p) })),
    stockists, reportedToday: done ? { visitId: done.id, time: done.visit_time } : null,
  });
});

/** Orders to a stockist are priced at PTS, to a retailer at PTR (MRP when the company has not set either). */
function rateFor(chemist, p) {
  const r = isStockist(chemist) ? num(p.pts) || num(p.ptr) : num(p.ptr) || num(p.pts);
  return r || num(p.mrp);
}

// ---- pin the chemist's shop (first call), reset ----
const pinSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100000).optional() });
router.put('/chemists/:id/location', async (req, res) => {
  const p = pinSchema.safeParse(req.body);
  if (!p.success) return bad(res, p);
  const a = await chemistAccess(req, Number(req.params.id));
  if (a.error) return res.status(a.status).json({ error: a.error });
  if (hasPin(a.c)) return res.status(409).json({ code: 'LOCATION_SET', error: 'This location is already set. Reset it first if it is wrong.' });
  if (p.data.accuracy != null && p.data.accuracy > MAX_PIN_ACCURACY_M) return res.status(422).json({ code: 'POOR_ACCURACY', error: `Your GPS is only accurate to about ${Math.round(p.data.accuracy)} m. Step outside or wait a moment, then try again.` });
  const [r] = await req.db.query('UPDATE chemists SET latitude = ?, longitude = ?, location_set_by = ?, location_set_at = NOW() WHERE id = ? AND latitude IS NULL', [p.data.lat, p.data.lng, req.user.id, a.c.id]);
  if (!r.affectedRows) return res.status(409).json({ code: 'LOCATION_SET', error: 'Someone set this location a moment ago. Reload and try again.' });
  res.json({ ok: true });
});
router.delete('/chemists/:id/location', async (req, res) => {
  const a = await chemistAccess(req, Number(req.params.id));
  if (a.error) return res.status(a.status).json({ error: a.error });
  await req.db.query('UPDATE chemists SET latitude = NULL, longitude = NULL, location_set_by = NULL, location_set_at = NULL WHERE id = ?', [a.c.id]);
  res.json({ ok: true });
});

// ---- orders ----
const lineSchema = z.object({
  productId: z.number().int().positive(),
  qty: z.number().int().min(1).max(1_000_000),
  freeQty: z.number().int().min(0).max(1_000_000).default(0),
  scheme: z.string().trim().max(120).optional(),
});
const orderBody = z.object({ stockistId: z.number().int().positive().nullable().optional(), lines: z.array(lineSchema).min(1).max(60), note: z.string().trim().max(255).optional() });

/** Saves an order and its secondary-sales rows inside an open transaction. Returns the order id and total. */
async function createOrder(conn, { userId, chemist, stockistId, visitId, date, lines, note, clientRef, by }) {
  if (stockistId) {
    const [[s]] = await conn.query('SELECT id, type FROM chemists WHERE id = ? AND is_active = 1', [stockistId]);
    if (!s || !isStockist(s)) throw new BookError('Choose a stockist from the list');
    if (stockistId === chemist.id) throw new BookError('A stockist cannot supply itself');
  }
  const merged = new Map();
  for (const l of lines) {
    const m = merged.get(l.productId);
    if (m) { m.qty += l.qty; m.freeQty += l.freeQty; m.scheme = l.scheme || m.scheme; } else merged.set(l.productId, { ...l });
  }
  const [prods] = await conn.query('SELECT id, pts, ptr, mrp FROM products WHERE id IN (?) AND is_active = 1', [[...merged.keys()]]);
  if (prods.length !== merged.size) throw new BookError('Choose active products only');
  const priced = prods.map((p) => { const l = merged.get(p.id); const rate = rateFor(chemist, p); return { ...l, rate, value: r2(rate * l.qty) }; });
  const total = r2(priced.reduce((s, l) => s + l.value, 0));
  const [r] = await conn.query(
    'INSERT INTO chemist_orders (user_id, chemist_id, stockist_id, chemist_visit_id, order_date, total_value, note, client_ref) VALUES (?,?,?,?,?,?,?,?)',
    [userId, chemist.id, stockistId ?? null, visitId ?? null, date, total, note ?? null, clientRef ?? null]);
  await conn.query('INSERT INTO chemist_order_lines (order_id, product_id, qty, free_qty, rate, value, scheme) VALUES ?', [priced.map((l) => [r.insertId, l.productId, l.qty, l.freeQty, l.rate, l.value, l.scheme ?? null])]);
  for (const l of priced) {
    await conn.query('INSERT INTO secondary_sales (user_id, product_id, sale_date, qty, value, created_by, order_id) VALUES (?,?,?,?,?,?,?)', [userId, l.productId, date, l.qty, l.value, by ?? userId, r.insertId]);
    await recompute(conn, userId, l.productId, date.slice(0, 7));
  }
  return { id: r.insertId, total };
}

// ---- a chemist or stockist call, optionally with the order taken ----
const visitSchema = z.object({
  chemistId: z.number().int().positive(),
  visitDate: dateStr.optional(),
  visitTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
  outcome: z.string().trim().max(255).optional(),
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).optional(),
  clientRef: z.string().trim().min(8).max(40).optional(),
  order: orderBody.optional(),
});

router.post('/chemist-visits', async (req, res) => {
  const p = visitSchema.safeParse(req.body);
  if (!p.success) {
    const missingGps = p.error.issues.some((i) => i.path[0] === 'lat' || i.path[0] === 'lng');
    return missingGps ? res.status(400).json({ code: 'LOCATION_REQUIRED', error: 'Your current location is needed to report a call' }) : bad(res, p);
  }
  const d = p.data, today = todayIST(), date = d.visitDate ?? today;
  if (date > today) return res.status(400).json({ error: 'Call date cannot be in the future' });
  if (d.clientRef) {
    const [[prev]] = await req.db.query('SELECT id FROM chemist_visits WHERE user_id = ? AND client_ref = ?', [req.user.id, d.clientRef]);
    if (prev) return res.status(200).json({ id: prev.id, duplicate: true });
  }
  const a = await chemistAccess(req, d.chemistId);
  if (a.error) return res.status(a.status).json({ error: a.error });
  if (!a.own) return res.status(403).json({ error: 'That chemist is not assigned to you' });
  if (!hasPin(a.c)) return res.status(409).json({ code: 'LOCATION_NOT_SET', error: 'Set the shop location before reporting' });
  const radiusM = await geofenceRadius(req.db);
  const distanceM = Math.round(haversineMetres(d.lat, d.lng, Number(a.c.latitude), Number(a.c.longitude)));
  if (distanceM > radiusM) return res.status(422).json({ code: 'OUT_OF_RANGE', distanceM, radiusM, error: `You are ${distanceM} m from the shop. Move within ${radiusM} m to report.` });
  const [[already]] = await req.db.query('SELECT id FROM chemist_visits WHERE user_id = ? AND chemist_id = ? AND visit_date = ?', [req.user.id, d.chemistId, date]);
  if (already) return res.status(409).json({ code: 'ALREADY_REPORTED', id: already.id, error: 'This chemist is already reported for that day' });

  let out;
  try {
    out = await tx(req.db, async (conn) => {
      const [r] = await conn.query(
        'INSERT INTO chemist_visits (user_id, chemist_id, visit_date, visit_time, outcome, latitude, longitude, distance_m, accuracy_m, client_ref) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [req.user.id, d.chemistId, date, d.visitTime ?? nowTimeIST(), d.outcome ?? null, d.lat, d.lng, distanceM, d.accuracy == null ? null : Math.round(d.accuracy), d.clientRef ?? null]);
      let order = null;
      if (d.order) order = await createOrder(conn, { userId: req.user.id, chemist: a.c, stockistId: d.order.stockistId, visitId: r.insertId, date, lines: d.order.lines, note: d.order.note, clientRef: d.clientRef ? `v:${d.clientRef}`.slice(0, 40) : null });
      return { id: r.insertId, order };
    });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY' && d.clientRef) {
      const [[prev]] = await req.db.query('SELECT id FROM chemist_visits WHERE user_id = ? AND client_ref = ?', [req.user.id, d.clientRef]);
      if (prev) return res.status(200).json({ id: prev.id, duplicate: true });
    }
    throw e;
  }
  res.status(201).json({ id: out.id, distanceM, radiusM, orderId: out.order?.id ?? null, orderTotal: out.order?.total ?? null });
});

router.get('/chemist-visits', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'v.user_id'), r = range(req.query, 'v.visit_date');
  const [rows] = await req.db.query(
    `SELECT v.id, v.user_id, us.full_name AS user_name, v.chemist_id, c.name AS chemist_name, c.type AS chemist_type, v.visit_date, v.visit_time, v.outcome, v.distance_m,
            (SELECT COALESCE(SUM(o.total_value),0) FROM chemist_orders o WHERE o.chemist_visit_id = v.id AND o.status = 'Placed') AS order_value
       FROM chemist_visits v JOIN users us ON us.id = v.user_id JOIN chemists c ON c.id = v.chemist_id
      WHERE 1=1 ${u.sql} ${r.sql} ORDER BY v.visit_date DESC, v.visit_time DESC LIMIT 500`, [...u.args, ...r.args]);
  res.json(rows.map((x) => ({ ...x, order_value: num(x.order_value) })));
});

// ---- stand-alone orders (taken by phone, or added after the call) ----
router.post('/orders', async (req, res) => {
  const p = orderBody.extend({ chemistId: z.number().int().positive(), date: dateStr.optional(), clientRef: z.string().trim().min(8).max(40).optional() }).safeParse(req.body);
  if (!p.success) return bad(res, p);
  const d = p.data, date = d.date ?? todayIST();
  if (date > todayIST()) return res.status(400).json({ error: 'The order date cannot be in the future' });
  if (d.clientRef) {
    const [[prev]] = await req.db.query('SELECT id, total_value FROM chemist_orders WHERE user_id = ? AND client_ref = ?', [req.user.id, d.clientRef]);
    if (prev) return res.status(200).json({ id: prev.id, total: num(prev.total_value), duplicate: true });
  }
  const a = await chemistAccess(req, d.chemistId);
  if (a.error) return res.status(a.status).json({ error: a.error });
  const out = await tx(req.db, (conn) => createOrder(conn, { userId: req.user.id, chemist: a.c, stockistId: d.stockistId, date, lines: d.lines, note: d.note, clientRef: d.clientRef }));
  res.status(201).json(out);
});

router.get('/orders', async (req, res) => {
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'o.user_id'), r = range(req.query, 'o.order_date');
  const ch = req.query.chemistId ? { sql: ' AND o.chemist_id = ?', args: [Number(req.query.chemistId)] } : { sql: '', args: [] };
  const [rows] = await req.db.query(
    `SELECT o.id, o.user_id, us.full_name AS user_name, o.chemist_id, c.name AS chemist_name, o.stockist_id, st.name AS stockist_name, o.order_date, o.status, o.total_value, o.note
       FROM chemist_orders o JOIN users us ON us.id = o.user_id JOIN chemists c ON c.id = o.chemist_id LEFT JOIN chemists st ON st.id = o.stockist_id
      WHERE 1=1 ${u.sql} ${r.sql} ${ch.sql} ORDER BY o.order_date DESC, o.id DESC LIMIT 500`, [...u.args, ...r.args, ...ch.args]);
  const lines = rows.length ? (await req.db.query(
    `SELECT l.order_id, p.name AS product_name, l.qty, l.free_qty, l.rate, l.value, l.scheme FROM chemist_order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id IN (?) ORDER BY l.id`, [rows.map((x) => x.id)]))[0] : [];
  res.json(rows.map((o) => ({ ...o, total_value: num(o.total_value), lines: lines.filter((l) => l.order_id === o.id).map((l) => ({ ...l, rate: num(l.rate), value: num(l.value) })) })));
});

/** Cancel an order: its secondary-sales rows go and the targets' achieved figures are recalculated. */
router.post('/orders/:id/cancel', async (req, res) => {
  await tx(req.db, async (conn) => {
    const [[o]] = await conn.query('SELECT id, user_id, status, order_date FROM chemist_orders WHERE id = ? FOR UPDATE', [Number(req.params.id)]);
    if (!o) throw new BookError('Order not found', 404);
    if (o.user_id !== req.user.id && !(await managesUser(req, o.user_id))) throw new BookError('Not allowed', 403);
    if (o.status === 'Cancelled') throw new BookError('Already cancelled', 409);
    const [rows] = await conn.query('SELECT DISTINCT product_id FROM secondary_sales WHERE order_id = ?', [o.id]);
    await conn.query('DELETE FROM secondary_sales WHERE order_id = ?', [o.id]);
    const month = (o.order_date instanceof Date ? o.order_date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : String(o.order_date)).slice(0, 7);
    for (const r of rows) await recompute(conn, o.user_id, r.product_id, month);
    await conn.query("UPDATE chemist_orders SET status = 'Cancelled', cancelled_by = ?, cancelled_at = NOW() WHERE id = ?", [req.user.id, o.id]);
  });
  res.json({ ok: true });
});

/** Orders by product, chemist, stockist and rep for a month: the secondary-sales view for managers (Growth). */
router.get('/orders/report', requireAddon('insights'), async (req, res) => {
  const m = monthStr.safeParse(req.query.month || todayIST().slice(0, 7));
  if (!m.success) return bad(res, m);
  const s = await scope(req);
  if (s.error) return res.status(403).json({ error: s.error });
  const u = inClause(s.ids, 'o.user_id');
  const base = `FROM chemist_orders o JOIN chemist_order_lines l ON l.order_id = o.id WHERE o.status = 'Placed' AND DATE_FORMAT(o.order_date,'%Y-%m') = ? ${u.sql}`;
  const args = [m.data, ...u.args];
  const [byProduct] = await req.db.query(`SELECT p.name AS name, SUM(l.qty) AS qty, SUM(l.free_qty) AS free_qty, SUM(l.value) AS value ${base.replace('WHERE', 'JOIN products p ON p.id = l.product_id WHERE')} GROUP BY p.id ORDER BY value DESC`, args);
  const [byChemist] = await req.db.query(`SELECT c.name AS name, COUNT(DISTINCT o.id) AS orders, SUM(l.value) AS value ${base.replace('WHERE', 'JOIN chemists c ON c.id = o.chemist_id WHERE')} GROUP BY c.id ORDER BY value DESC LIMIT 200`, args);
  const [byStockist] = await req.db.query(`SELECT COALESCE(st.name, 'Direct (no stockist)') AS name, COUNT(DISTINCT o.id) AS orders, SUM(l.value) AS value ${base.replace('WHERE', 'LEFT JOIN chemists st ON st.id = o.stockist_id WHERE')} GROUP BY st.id ORDER BY value DESC`, args);
  const [byRep] = await req.db.query(`SELECT us.full_name AS name, COUNT(DISTINCT o.id) AS orders, SUM(l.value) AS value ${base.replace('WHERE', 'JOIN users us ON us.id = o.user_id WHERE')} GROUP BY o.user_id ORDER BY value DESC`, args);
  const shape = (rows) => rows.map((r) => ({ ...r, value: num(r.value), ...(r.qty != null && { qty: num(r.qty), free_qty: num(r.free_qty) }), ...(r.orders != null && { orders: num(r.orders) }) }));
  const out = { month: m.data, byProduct: shape(byProduct), byChemist: shape(byChemist), byStockist: shape(byStockist), byRep: shape(byRep) };
  if (req.query.format === 'csv') return sendCsv(res, `orders-${m.data}.csv`, [{ key: 'name', label: 'Chemist' }, { key: 'orders', label: 'Orders' }, { key: 'value', label: 'Value (INR)' }], out.byChemist);
  res.json(out);
});

export default router;

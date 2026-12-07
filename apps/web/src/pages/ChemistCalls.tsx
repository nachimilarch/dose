import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { IoArrowBack, IoCheckmarkCircle, IoLocate, IoRefresh, IoTrashOutline } from 'react-icons/io5';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { enqueue, isOfflineError, istDate, istTime, useQueue } from '../offline';
import { Empty, daysAgo, inr, isoDay, prettyDate, usePeople } from './fieldKit';
import { GpsLine, Radar, metres, useFix } from './VisitFlow';

type Mine = { id: number; name: string; type: string | null; address: string | null; has_location: boolean; last_visit: string | null; visited_today: boolean; stockist: boolean };
type Kit = {
  chemist: { id: number; name: string; type: string | null; stockist: boolean; address: string | null; latitude: number | null; longitude: number | null; locationSetBy: string | null };
  canReport: boolean; radiusM: number; products: { id: number; name: string; rate: number }[]; stockists: { id: number; name: string }[]; reportedToday: { visitId: number; time: string } | null;
};
type OrderRow = { id: number; user_id: number; user_name: string; chemist_name: string; stockist_name: string | null; order_date: string; status: 'Placed' | 'Cancelled'; total_value: number; note: string | null; lines: { product_name: string; qty: number; free_qty: number; scheme: string | null; value: number }[] };
type Report = { month: string; byProduct: { name: string; qty: number; free_qty: number; value: number }[]; byChemist: { name: string; orders: number; value: number }[]; byStockist: { name: string; orders: number; value: number }[]; byRep: { name: string; orders: number; value: number }[] };
type Line = { productId: string; qty: string; freeQty: string; scheme: string };

/** The chemists and stockists a rep calls on, today's orders, and (for managers) the order report. */
export function ChemistCalls() {
  const { me } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const manager = me?.user.role !== 'L1';
  const [tab, setTab] = useState<'mine' | 'orders' | 'report'>('mine');
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [locked, setLocked] = useState(false);
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const queued = useQueue(me?.user.id).filter((q) => q.chemistId);
  const waiting = useMemo(() => new Set(queued.map((q) => q.chemistId)), [queued.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { api<Mine[]>('/chemists/mine').then(setMine).catch((e) => toast(errMsg(e), true)); }, [toast]);
  const loadOrders = useCallback(() => { api<OrderRow[]>(`/orders?from=${daysAgo(30)}`).then(setOrders).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { if (tab === 'orders') loadOrders(); }, [tab, loadOrders]);
  useEffect(() => {
    if (tab !== 'report') return;
    api<Report>(`/orders/report?month=${month}`).then((r) => { setLocked(false); setReport(r); }).catch((e) => { if (e instanceof ApiError && e.code === 'ADDON_REQUIRED') setLocked(true); else toast(errMsg(e), true); });
  }, [tab, month, toast]);

  async function cancel(id: number) {
    if (!confirm('Cancel this order? Its sales are taken out of target achievement.')) return;
    try { await api(`/orders/${id}/cancel`, { method: 'POST' }); toast('Order cancelled'); loadOrders(); } catch (e) { toast(errMsg(e), true); }
  }

  return (
    <>
      <div className="page-head"><div><h1>Chemist &amp; stockist calls</h1><p className="muted">Call on your chemists and stockists, check in at the shop, and take their orders. Orders count towards your targets.</p></div></div>
      <section className="panel">
        <div className="toolbar"><div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>My chemists</button>
          <button role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>Orders</button>
          {manager && <button role="tab" aria-selected={tab === 'report'} className={tab === 'report' ? 'on' : ''} onClick={() => setTab('report')}>Order report</button>}
        </div></div>

        {tab === 'mine' && (mine && mine.length === 0
          ? <Empty title="No chemists on your list" text="Ask your manager or admin to assign chemists and stockists to you." />
          : <div className="table-wrap"><table className="grid"><thead><tr><th>Chemist</th><th>Type</th><th>Last call</th><th>Today</th><th /></tr></thead>
            <tbody>{(mine ?? []).map((c) => (
              <tr key={c.id}><td><strong>{c.name}</strong><div className="muted">{c.address ?? ''}</div></td><td>{c.stockist ? 'Stockist' : c.type || 'Chemist'}</td><td>{c.last_visit ? prettyDate(c.last_visit.slice(0, 10)) : 'Never'}</td>
                <td>{c.visited_today ? <span className="tag approved">Reported</span> : waiting.has(c.id) ? <span className="tag pending">Saved offline</span> : <span className="tag off">Not yet</span>}</td>
                <td className="r">{!c.visited_today && !waiting.has(c.id) && <button className="btn primary" onClick={() => nav(`/chemist-call/${c.id}`)}>Start call</button>}</td></tr>))}</tbody></table></div>)}

        {tab === 'orders' && (orders && orders.length === 0
          ? <Empty title="No orders in the last 30 days" text="Orders taken on chemist and stockist calls appear here." />
          : <div className="table-wrap"><table className="grid"><thead><tr><th>Date</th><th>Rep</th><th>Chemist</th><th>Via</th><th>Items</th><th className="r">Value</th><th>Status</th><th /></tr></thead>
            <tbody>{(orders ?? []).map((o) => (
              <tr key={o.id}><td>{prettyDate(o.order_date.slice(0, 10))}</td><td>{o.user_name}</td><td>{o.chemist_name}</td><td>{o.stockist_name ?? '–'}</td>
                <td>{o.lines.map((l) => `${l.product_name} ×${l.qty}${l.free_qty ? ` +${l.free_qty} free` : ''}${l.scheme ? ` (${l.scheme})` : ''}`).join(', ')}</td>
                <td className="num r">{inr(o.total_value)}</td><td><span className={`tag ${o.status === 'Placed' ? 'approved' : 'rejected'}`}>{o.status}</span></td>
                <td className="r">{o.status === 'Placed' && (o.user_id === me?.user.id || manager) && <button className="btn quiet danger" onClick={() => cancel(o.id)} aria-label="Cancel order"><IoTrashOutline /></button>}</td></tr>))}</tbody></table></div>)}

        {tab === 'report' && manager && (locked
          ? <Empty title="Order report comes with the Growth plan" text="Entering orders is included in every plan. An admin can upgrade from Billing to see them by product, chemist, stockist and rep." />
          : <>
            <div className="toolbar"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" /></div>
            {report && [['By rep', report.byRep], ['By stockist', report.byStockist], ['By product', report.byProduct], ['Top chemists', report.byChemist]].map(([title, rows]) => (
              <div key={title as string} className="pad"><h3>{title as string}</h3>
                {(rows as Report['byRep']).length === 0 ? <p className="muted">No orders this month.</p> :
                  <div className="table-wrap"><table className="grid"><tbody>{(rows as Report['byRep']).map((r) => <tr key={r.name}><td>{r.name}</td><td className="num r">{'orders' in r ? `${(r as { orders: number }).orders} orders` : `${(r as unknown as { qty: number }).qty} units`}</td><td className="num r">{inr(r.value)}</td></tr>)}</tbody></table></div>}
              </div>))}
          </>)}
      </section>
    </>
  );
}

/** One chemist or stockist call: check in at the shop, optionally take an order, report. */
export function ChemistCall() {
  const { chemistId } = useParams();
  const { me } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [kit, setKit] = useState<Kit | null>(null);
  const [step, setStep] = useState<'pin' | 'check' | 'done'>('check');
  const [outcome, setOutcome] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [stockistId, setStockistId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState<{ queued: boolean; total: number | null } | null>(null);
  const { fix, error, retry } = useFix(step !== 'done');

  const load = useCallback(async () => {
    try { const k = await api<Kit>(`/chemists/${chemistId}/call-kit`); setKit(k); setStep(k.reportedToday ? 'done' : k.chemist.latitude == null ? 'pin' : 'check'); }
    catch (e) { toast(errMsg(e), true); }
  }, [chemistId, toast]);
  useEffect(() => { setKit(null); load(); }, [load]);
  if (!kit) return null;
  const c = kit.chemist;
  const clinic = c.latitude != null ? { lat: c.latitude, lng: c.longitude! } : null;
  const dist = fix && clinic ? Math.round(metres(fix, clinic)) : null;
  const inside = dist != null && dist <= kit.radiusM;
  const rate = (pid: string) => kit.products.find((p) => String(p.id) === pid)?.rate ?? 0;
  const total = lines.reduce((s, l) => s + rate(l.productId) * (Number(l.qty) || 0), 0);
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));

  async function pin() {
    if (!fix) return;
    setBusy(true);
    try { await api(`/chemists/${c.id}/location`, { method: 'PUT', json: { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } }); toast('Shop location saved'); await load(); }
    catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  async function resetPin() {
    if (!confirm(`Clear the saved location of ${c.name}? You will pin it again from where you stand.`)) return;
    try { await api(`/chemists/${c.id}/location`, { method: 'DELETE' }); await load(); } catch (e) { toast(errMsg(e), true); }
  }
  async function report() {
    if (!fix) return;
    setBusy(true); setMsg('');
    const when = new Date();
    const valid = lines.filter((l) => l.productId && Number(l.qty) > 0);
    const json = {
      chemistId: c.id, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, outcome: outcome.trim() || undefined, clientRef: crypto.randomUUID(), visitDate: istDate(when), visitTime: istTime(when),
      order: valid.length ? { stockistId: stockistId ? Number(stockistId) : undefined, lines: valid.map((l) => ({ productId: Number(l.productId), qty: Number(l.qty), freeQty: Number(l.freeQty) || 0, scheme: l.scheme.trim() || undefined })) } : undefined,
    };
    try {
      const r = await api<{ orderTotal: number | null }>('/chemist-visits', { json, timeoutMs: 15000 });
      setDone({ queued: false, total: r.orderTotal }); setStep('done');
    } catch (e) {
      if (isOfflineError(e) && me) { enqueue(me.user.id, { id: json.clientRef, path: '/chemist-visits', json, label: `Call report: ${c.name}`, chemistId: c.id }); setDone({ queued: true, total: valid.length ? total : null }); setStep('done'); }
      else if (e instanceof ApiError && e.code === 'OUT_OF_RANGE') setMsg(e.message);
      else if (e instanceof ApiError && e.code === 'ALREADY_REPORTED') setStep('done');
      else if (e instanceof ApiError && e.code === 'LOCATION_NOT_SET') await load();
      else toast(errMsg(e), true);
    } finally { setBusy(false); }
  }

  return (
    <div className="visit">
      <div className="page-head"><div><p><Link to="/chemist-calls"><IoArrowBack style={{ verticalAlign: '-2px' }} /> Chemist calls</Link></p><h1>{c.name}</h1><p>{c.stockist ? 'Stockist' : c.type || 'Chemist'}{c.address ? ` · ${c.address}` : ''}</p></div></div>

      {step === 'pin' && (
        <section className="panel pad visit-card">
          <h2>Set the shop location</h2>
          <p className="muted" style={{ margin: '6px 0 16px' }}>Stand at the shop counter. Every later call is checked against this pin (within {kit.radiusM} m).</p>
          <GpsLine fix={fix} error={error} />
          <div className="visit-actions">
            <button className="btn primary big" disabled={!fix || fix.accuracy > 100 || busy} onClick={pin}><IoLocate /> {busy ? 'Saving…' : 'Save as shop location'}</button>
            <button className="btn" onClick={retry}><IoRefresh /> Check again</button>
          </div>
        </section>
      )}

      {step === 'check' && clinic && (
        <section className="panel pad visit-card check">
          <div className="check-grid">
            <Radar radiusM={kit.radiusM} clinic={clinic} fix={fix} />
            <div>
              <h2>Location check</h2>
              <GpsLine fix={fix} error={error} />
              {dist != null && <p className={`distance ${inside ? 'in' : 'out'}`}><strong>{dist} m</strong> from the shop <span className={`tag ${inside ? 'approved' : 'rejected'}`}>{inside ? 'Inside' : 'Outside'} {kit.radiusM} m</span></p>}
              {msg && <div className="banner warn" role="alert">{msg}</div>}
              {inside && <>
                <label className="field" style={{ marginTop: 12 }}><span className="lbl">Notes (optional)</span><input className="input" value={outcome} maxLength={255} onChange={(e) => setOutcome(e.target.value)} placeholder="e.g. Stock checked, order taken" /></label>
                <fieldset className="give-items">
                  <legend>Order (optional)</legend>
                  {lines.map((l, i) => (
                    <div key={i} className="order-line">
                      <select className="input" value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value })} aria-label="Product"><option value="">Product…</option>{kit.products.map((p) => <option key={p.id} value={p.id}>{p.name}{p.rate ? ` (${inr(p.rate)})` : ''}</option>)}</select>
                      <input className="input" type="number" min={1} inputMode="numeric" placeholder="Qty" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} aria-label="Quantity" />
                      <input className="input" type="number" min={0} inputMode="numeric" placeholder="Free" value={l.freeQty} onChange={(e) => setLine(i, { freeQty: e.target.value })} aria-label="Free units" />
                      <input className="input" placeholder="Scheme" maxLength={120} value={l.scheme} onChange={(e) => setLine(i, { scheme: e.target.value })} aria-label="Scheme" />
                      <button className="btn quiet danger" type="button" onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))} aria-label="Remove line"><IoTrashOutline /></button>
                    </div>))}
                  <button className="btn" type="button" onClick={() => setLines((ls) => [...ls, { productId: '', qty: '', freeQty: '', scheme: '' }])}>+ Add product</button>
                  {lines.length > 0 && <>
                    {kit.stockists.length > 0 && !c.stockist && <label className="field" style={{ marginTop: 10 }}><span className="lbl">Supply through stockist</span><select className="input" value={stockistId} onChange={(e) => setStockistId(e.target.value)}><option value="">Direct / not decided</option>{kit.stockists.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
                    <p className="muted" style={{ marginTop: 8 }}>Order value: <strong>{inr(total)}</strong> (free units are not charged)</p></>}
                </fieldset>
              </>}
              <div className="visit-actions">
                <button className="btn primary big" disabled={!inside || busy} onClick={report}>{busy ? 'Reporting…' : 'Submit report'}</button>
                <button className="btn" onClick={() => { setMsg(''); retry(); }}><IoRefresh /> Check again</button>
              </div>
              {dist != null && !inside && <p className="muted" style={{ fontSize: 13 }}>Standing at the shop but shown far away? <button className="linklike" onClick={resetPin}>Reset shop location</button></p>}
            </div>
          </div>
        </section>
      )}

      {step === 'done' && (
        <section className="panel pad visit-card done">
          <IoCheckmarkCircle size={54} color="var(--teal)" />
          <h2>{c.name} reported</h2>
          <p className="muted">{done?.queued ? 'No network right now. The report is saved on this phone and will upload by itself when you are back online.' : done?.total ? `Order of ${inr(done.total)} recorded.` : 'This call is already in today’s report.'}</p>
          <div className="visit-actions" style={{ justifyContent: 'center' }}><button className="btn primary big" onClick={() => nav('/chemist-calls')}>Back to chemist calls</button></div>
        </section>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { PrintFrame } from '../components/PrintFrame';
import { Empty, inr, isoDay, prettyDate } from './fieldKit';
import type { Party } from './Parties';
import type { Batch } from './Stock';

type Invoice = { id: number; invoice_no: string; invoice_date: string; party: string; bill_type: string; grand: number; status: string; paid: number; balance: number };
type Note = { id: number; note_no: string; note_date: string; party: string; total: number; remarks: string | null };
type L = { batchId: string; qty: string; free: string; rate: string };
const blank: L = { batchId: '', qty: '', free: '0', rate: '' };

/** One form for invoices and for credit/debit notes: the only differences are the parties offered, the free-goods column and the endpoint. */
function DocForm({ kind, onClose, onDone }: { kind: 'invoice' | 'credit' | 'debit'; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [parties, setParties] = useState<Party[]>([]); const [stock, setStock] = useState<Batch[]>([]);
  const [partyId, setPartyId] = useState(''); const [date, setDate] = useState(isoDay(new Date()));
  const [billType, setBillType] = useState('PTS'); const [discount, setDiscount] = useState('0'); const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<L[]>([{ ...blank }]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const isInvoice = kind === 'invoice';
  useEffect(() => {
    api<Party[]>(`/parties?type=${kind === 'debit' ? 'vendor' : 'customer'}`).then((p) => setParties(p.filter((x) => x.is_active)));
    api<Batch[]>(`/stock${isInvoice ? '?inStock=1' : ''}`).then(setStock);
  }, [kind, isInvoice]);
  const setLine = (i: number, k: keyof L, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const ls = lines.map((l) => ({ batchId: Number(l.batchId), qty: Number(l.qty), ...(isInvoice ? { free: Number(l.free) || 0 } : {}), ...(l.rate ? { rate: Number(l.rate) } : {}) }));
    try {
      const body = isInvoice ? { partyId: Number(partyId), date, billType, discountPct: Number(discount) || 0, notes: notes || undefined, lines: ls } : { partyId: Number(partyId), date, remarks: notes || undefined, lines: ls };
      const r = await api<{ invoice_no?: string; note_no?: string; invoiceNo?: string; noteNo?: string; ewayBill?: boolean }>(isInvoice ? '/invoices' : `/notes/${kind}`, { json: body });
      toast(`Created ${r.invoice_no ?? r.invoiceNo ?? r.note_no ?? r.noteNo ?? ''}`.trim());
      if (r.ewayBill) toast('This invoice is over ₹50,000. Make an e-way bill on the government portal before the goods move.', true);
      onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  const title = isInvoice ? 'New invoice' : kind === 'credit' ? 'New credit note (sales return)' : 'New debit note (purchase return)';
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="doc-form" disabled={busy}>Create</button></>}>
      <form id="doc-form" onSubmit={submit}>
        <div className="row">
          <Field label={kind === 'debit' ? 'Vendor' : 'Customer'}><select className="input" value={partyId} onChange={(e) => setPartyId(e.target.value)} required><option value="">Choose</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Date"><input className="input" type="date" value={date} max={isoDay(new Date())} onChange={(e) => setDate(e.target.value)} required /></Field>
        </div>
        {isInvoice && <div className="row">
          <Field label="Bill at"><select className="input" value={billType} onChange={(e) => setBillType(e.target.value)}><option>PTS</option><option>PTR</option><option>MRP</option></select></Field>
          <Field label="Discount %"><input className="input" type="number" min="0" max="100" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} /></Field>
        </div>}
        {lines.map((l, i) => (
          <div className="row" key={i}>
            <Field label={i === 0 ? 'Product / batch' : ''}><select className="input" value={l.batchId} onChange={(e) => setLine(i, 'batchId', e.target.value)} required aria-label={`Batch ${i + 1}`}><option value="">Choose</option>{stock.map((b) => <option key={b.batch_id} value={b.batch_id}>{b.name} · {b.batch} · {b.qty} in stock</option>)}</select></Field>
            <Field label={i === 0 ? 'Qty' : ''}><input className="input" type="number" min="1" value={l.qty} onChange={(e) => setLine(i, 'qty', e.target.value)} required aria-label={`Quantity ${i + 1}`} /></Field>
            {isInvoice && <Field label={i === 0 ? 'Free' : ''}><input className="input" type="number" min="0" value={l.free} onChange={(e) => setLine(i, 'free', e.target.value)} aria-label={`Free ${i + 1}`} /></Field>}
            <Field label={i === 0 ? 'Rate (optional)' : ''}><input className="input" type="number" min="0" step="0.01" value={l.rate} onChange={(e) => setLine(i, 'rate', e.target.value)} aria-label={`Rate ${i + 1}`} /></Field>
          </div>))}
        <button type="button" className="btn quiet" onClick={() => setLines((ls) => [...ls, { ...blank }])}>Add another line</button>
        {lines.length > 1 && <button type="button" className="btn quiet danger" onClick={() => setLines((ls) => ls.slice(0, -1))}>Remove last line</button>}
        <Field label={isInvoice ? 'Notes on the invoice' : 'Reason'}><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={isInvoice ? 400 : 255} /></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

export function Invoices() {
  const { me } = useAuth();
  const toast = useToast();
  const admin = me?.user.role === 'admin';
  const [tab, setTab] = useState<'invoices' | 'credit' | 'debit'>('invoices');
  const [q, setQ] = useState('');
  const [inv, setInv] = useState<Invoice[] | null>(null); const [notes, setNotes] = useState<Note[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [view, setView] = useState<{ path: string; title: string } | null>(null);
  const load = useCallback(() => {
    if (tab === 'invoices') api<Invoice[]>(`/invoices?q=${encodeURIComponent(q)}`).then(setInv).catch((e) => toast(errMsg(e), true));
    else api<Note[]>(`/notes/${tab}`).then(setNotes).catch((e) => toast(errMsg(e), true));
  }, [tab, q, toast]);
  useEffect(() => { setNotes(null); const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  async function cancel(i: Invoice) {
    if (!window.confirm(`Cancel invoice ${i.invoice_no}? The stock goes back on the shelf.`)) return;
    try { await api(`/invoices/${i.id}/cancel`, { method: 'POST' }); toast('Invoice cancelled'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  return (
    <>
      <div className="page-head"><div><h1>Invoices</h1><p className="muted">GST invoices, and credit or debit notes for returns.</p></div>{admin && <button className="btn primary" onClick={() => setAdding(true)}>{tab === 'invoices' ? 'New invoice' : tab === 'credit' ? 'New credit note' : 'New debit note'}</button>}</div>
      <section className="panel">
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Documents">
            <button role="tab" aria-selected={tab === 'invoices'} className={tab === 'invoices' ? 'on' : ''} onClick={() => setTab('invoices')}>Invoices</button>
            <button role="tab" aria-selected={tab === 'credit'} className={tab === 'credit' ? 'on' : ''} onClick={() => setTab('credit')}>Credit notes</button>
            <button role="tab" aria-selected={tab === 'debit'} className={tab === 'debit' ? 'on' : ''} onClick={() => setTab('debit')}>Debit notes</button>
          </div>
          {tab === 'invoices' && <input className="input" placeholder="Search number or customer" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search invoices" />}
        </div>
        {tab === 'invoices' ? (inv && !inv.length ? <Empty title="No invoices yet" text={admin ? 'Create your first invoice once you have customers and stock.' : 'Nothing here yet.'} /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>No.</th><th>Date</th><th>Customer</th><th>Bill at</th><th className="r">Amount</th><th className="r">Balance</th><th>Status</th><th /></tr></thead>
            <tbody>{(inv ?? []).map((i) => <tr key={i.id}><td><strong>{i.invoice_no}</strong></td><td className="nowrap">{prettyDate(i.invoice_date.slice(0, 10))}</td><td>{i.party}</td><td>{i.bill_type}</td><td className="num r">{inr(i.grand)}</td><td className="num r">{i.status === 'cancelled' ? '–' : inr(i.balance)}</td>
              <td><span className={`tag ${i.status === 'active' ? (i.balance <= 0.005 ? 'approved' : 'pending') : 'rejected'}`}>{i.status === 'active' ? (i.balance <= 0.005 ? 'Paid' : 'Open') : 'Cancelled'}</span></td>
              <td className="r nowrap"><button className="btn quiet" onClick={() => setView({ path: `/invoices/${i.id}/html`, title: `Invoice ${i.invoice_no}` })}>View / print</button>{admin && i.status === 'active' && <button className="btn quiet danger" onClick={() => cancel(i)}>Cancel</button>}</td></tr>)}</tbody></table></div>))
          : (notes && !notes.length ? <Empty title="No notes yet" text="Notes you create appear here." /> : (
            <div className="table-wrap"><table className="grid"><thead><tr><th>No.</th><th>Date</th><th>{tab === 'debit' ? 'Vendor' : 'Customer'}</th><th>Reason</th><th className="r">Amount</th><th /></tr></thead>
              <tbody>{(notes ?? []).map((n) => <tr key={n.id}><td><strong>{n.note_no}</strong></td><td className="nowrap">{prettyDate(n.note_date.slice(0, 10))}</td><td>{n.party}</td><td>{n.remarks ?? '–'}</td><td className="num r">{inr(n.total)}</td>
                <td className="r"><button className="btn quiet" onClick={() => setView({ path: `/notes/${tab}/${n.id}/html`, title: `Note ${n.note_no}` })}>View / print</button></td></tr>)}</tbody></table></div>))}
      </section>
      {adding && <DocForm kind={tab === 'invoices' ? 'invoice' : tab} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {view && <PrintFrame path={view.path} title={view.title} onClose={() => setView(null)} />}
    </>
  );
}

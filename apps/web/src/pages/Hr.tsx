import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { downloadWithAuth } from '../components/ImportDialog';
import { Field, Modal, errMsg, useToast } from '../components/ui';
import { PrintFrame } from '../components/PrintFrame';
import { Empty, inr, isoDay } from './fieldKit';

type Emp = { id: number; full_name: string; designation: string | null; role: string; status: string; emp_code: string | null; doj: string | null; hq: string | null; bank_name: string | null; account_no: string | null; pan: string | null; basic: string | null; hra: string | null; special_allowance: string | null; conveyance: string | null; da_per_day: string | null; pf_applicable?: number | null; esi_applicable?: number | null; tds_monthly?: string | null; uan?: string | null; esi_no?: string | null };
type Rate = { id: number; scope_user_id: number; person: string | null; area: string; distance_km: string; cost_per_km: string };
type Adj = { id: number; user_id: number; full_name: string; kind: 'arrear' | 'deduction'; label: string; amount: string; reference: string | null };
type Slip = { monthLabel: string; employee: { name: string }; attendance: { workingDays: number; daysReported: number; absentDays: number; approvedLeaveDays: number }; earnings: Record<string, number>; exStationDetail: { date: string; hq: string; amount: number; rateMissing: boolean }[]; arrears: { label: string; amount: number }[]; otherDeductions: { label: string; amount: number }[]; deductions: { lop: number; professionalTax: number; pf: number; esi: number; tds: number }; reimbursements: number; totals: { earnings: number; deductions: number }; netPay: number };
type Issued = { id: number; user_id: number; full_name: string; net_pay: string; issued_at: string };

function Salary() {
  const toast = useToast();
  const [rows, setRows] = useState<Emp[] | null>(null); const [edit, setEdit] = useState<Emp | null>(null);
  const load = useCallback(() => { api<Emp[]>('/hr/employees').then(setRows).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  return (
    <section className="panel">
      {rows && !rows.length ? <Empty title="No employees yet" text="Add people under Team first." /> : (
        <div className="table-wrap"><table className="grid"><thead><tr><th>Employee</th><th>Code</th><th>HQ</th><th className="r">Basic</th><th className="r">Allowances</th><th className="r">Daily allowance</th><th /></tr></thead>
          <tbody>{(rows ?? []).map((e) => { const set = Number(e.basic) > 0; return (
            <tr key={e.id}><td><strong>{e.full_name}</strong><br /><span className="muted">{e.designation ?? e.role}{e.status !== 'active' ? ` · ${e.status}` : ''}</span></td><td>{e.emp_code ?? '–'}</td><td>{e.hq ?? '–'}</td>
              <td className="num r">{set ? inr(e.basic!) : <span className="tag pending">Not set</span>}</td><td className="num r">{set ? inr(Number(e.hra) + Number(e.special_allowance) + Number(e.conveyance)) : '–'}</td><td className="num r">{set ? inr(e.da_per_day ?? 0) : '–'}</td>
              <td className="r"><button className="btn quiet" onClick={() => setEdit(e)}>{set ? 'Edit' : 'Set up'}</button></td></tr>); })}</tbody></table></div>)}
      {edit && <EmpForm emp={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); load(); }} />}
    </section>
  );
}

function EmpForm({ emp, onClose, onDone }: { emp: Emp; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ empCode: emp.emp_code ?? '', doj: emp.doj?.slice(0, 10) ?? '', hq: emp.hq ?? '', bankName: emp.bank_name ?? '', accountNo: emp.account_no ?? '', pan: emp.pan ?? '', basic: emp.basic ?? '0', hra: emp.hra ?? '0', specialAllowance: emp.special_allowance ?? '0', conveyance: emp.conveyance ?? '0', daPerDay: emp.da_per_day ?? '0', tdsMonthly: emp.tds_monthly ?? '0', uan: emp.uan ?? '', esiNo: emp.esi_no ?? '' });
  const [pf, setPf] = useState(!!emp.pf_applicable); const [esi, setEsi] = useState(!!emp.esi_applicable);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    const n = (v: string) => Number(v) || 0;
    try { await api(`/hr/employees/${emp.id}`, { method: 'PUT', json: { empCode: f.empCode || null, doj: f.doj || null, hq: f.hq || null, bankName: f.bankName || null, accountNo: f.accountNo || null, pan: f.pan || null, basic: n(f.basic), hra: n(f.hra), specialAllowance: n(f.specialAllowance), conveyance: n(f.conveyance), daPerDay: n(f.daPerDay), pfApplicable: pf, esiApplicable: esi, tdsMonthly: n(f.tdsMonthly), uan: f.uan || null, esiNo: f.esiNo || null } }); toast('Saved'); onDone(); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Salary: ${emp.full_name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" form="emp-form" disabled={busy}>Save</button></>}>
      <form id="emp-form" onSubmit={submit}>
        <div className="row"><Field label="Employee code"><input className="input" value={f.empCode} onChange={set('empCode')} maxLength={30} /></Field><Field label="Date of joining"><input className="input" type="date" value={f.doj} onChange={set('doj')} /></Field><Field label="Headquarters"><input className="input" value={f.hq} onChange={set('hq')} maxLength={80} /></Field></div>
        <h3>Monthly pay (₹)</h3>
        <div className="row"><Field label="Basic"><input className="input" type="number" min="0" step="0.01" value={f.basic} onChange={set('basic')} /></Field><Field label="HRA"><input className="input" type="number" min="0" step="0.01" value={f.hra} onChange={set('hra')} /></Field></div>
        <div className="row"><Field label="Special allowance"><input className="input" type="number" min="0" step="0.01" value={f.specialAllowance} onChange={set('specialAllowance')} /></Field><Field label="Conveyance"><input className="input" type="number" min="0" step="0.01" value={f.conveyance} onChange={set('conveyance')} /></Field></div>
        <Field label="Daily allowance (₹ per day reported)"><input className="input" type="number" min="0" step="0.01" value={f.daPerDay} onChange={set('daPerDay')} /></Field>
        <h3>Bank and tax</h3>
        <div className="row"><Field label="Bank"><input className="input" value={f.bankName} onChange={set('bankName')} maxLength={80} /></Field><Field label="Account no."><input className="input" value={f.accountNo} onChange={set('accountNo')} maxLength={30} /></Field><Field label="PAN"><input className="input" value={f.pan} onChange={set('pan')} maxLength={10} /></Field></div>
        <h3>PF, ESI and TDS</h3>
        <p className="muted"><small>PF is 12% of basic (wages capped at ₹15,000). ESI is 0.75% of gross, only while gross is ₹21,000 or less. TDS is the fixed monthly amount you enter, not a calculation. Leave all off to deduct nothing.</small></p>
        <div className="row"><label className="check"><input type="checkbox" checked={pf} onChange={(e) => setPf(e.target.checked)} /> Deduct PF</label><label className="check"><input type="checkbox" checked={esi} onChange={(e) => setEsi(e.target.checked)} /> Deduct ESI</label></div>
        <div className="row"><Field label="TDS (₹ per month)"><input className="input" type="number" min="0" step="0.01" value={f.tdsMonthly} onChange={set('tdsMonthly')} /></Field><Field label="UAN"><input className="input" value={f.uan} onChange={set('uan')} maxLength={20} /></Field><Field label="ESI no."><input className="input" value={f.esiNo} onChange={set('esiNo')} maxLength={20} /></Field></div>
        {error && <p className="error-text" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

function ExStation({ people }: { people: Emp[] }) {
  const toast = useToast();
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [f, setF] = useState({ area: '', distanceKm: '', costPerKm: '', userId: '0' });
  const load = useCallback(() => { api<Rate[]>('/hr/exstation-rates').then(setRates).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  async function add(e: FormEvent) {
    e.preventDefault();
    try { await api('/hr/exstation-rates', { method: 'PUT', json: { area: f.area, distanceKm: Number(f.distanceKm), costPerKm: Number(f.costPerKm), userId: Number(f.userId) } }); setF({ ...f, area: '', distanceKm: '', costPerKm: '' }); toast('Rate saved'); load(); }
    catch (err) { toast(errMsg(err), true); }
  }
  async function remove(r: Rate) { try { await api(`/hr/exstation-rates/${r.id}`, { method: 'DELETE' }); load(); } catch (e) { toast(errMsg(e), true); } }
  return (
    <>
      <p className="muted" style={{ marginBottom: 8 }}>For doctors marked <strong>ex-station</strong>, a person earns one allowance per day per headquarters: distance × cost per km × 2 (there and back). Set the distance here. A person's own rate overrides the company-wide one.</p>
      <form className="panel pad inline-form" onSubmit={add}>
        <label className="field grow"><span className="lbl">Headquarters / town</span><input className="input" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} maxLength={80} required placeholder="Must match the doctor's HQ" /></label>
        <label className="field"><span className="lbl">Distance (km)</span><input className="input" type="number" min="0" step="0.1" value={f.distanceKm} onChange={(e) => setF({ ...f, distanceKm: e.target.value })} required /></label>
        <label className="field"><span className="lbl">₹ per km</span><input className="input" type="number" min="0" step="0.01" value={f.costPerKm} onChange={(e) => setF({ ...f, costPerKm: e.target.value })} required /></label>
        <label className="field"><span className="lbl">Applies to</span><select className="input" value={f.userId} onChange={(e) => setF({ ...f, userId: e.target.value })}><option value="0">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
        <button className="btn primary">Save rate</button>
      </form>
      <section className="panel">
        {rates && !rates.length ? <Empty title="No ex-station rates" text="Add the towns your team travels to." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Town</th><th>Applies to</th><th className="r">Distance</th><th className="r">₹ / km</th><th className="r">Per day</th><th /></tr></thead>
            <tbody>{(rates ?? []).map((r) => <tr key={r.id}><td><strong>{r.area}</strong></td><td>{r.person ?? 'Everyone'}</td><td className="num r">{Number(r.distance_km)} km</td><td className="num r">{inr(r.cost_per_km)}</td><td className="num r">{inr(Number(r.distance_km) * Number(r.cost_per_km) * 2)}</td><td className="r"><button className="btn quiet danger" onClick={() => remove(r)}>Remove</button></td></tr>)}</tbody></table></div>)}
      </section>
    </>
  );
}

function Payslips({ people }: { people: Emp[] }) {
  const toast = useToast();
  const [month, setMonth] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return isoDay(d).slice(0, 7); });
  const [userId, setUserId] = useState(''); const [lopMode, setLopMode] = useState<'lop' | 'none'>('lop');
  const [slip, setSlip] = useState<Slip | null>(null); const [error, setError] = useState('');
  const [issued, setIssued] = useState<Issued[] | null>(null); const [adjs, setAdjs] = useState<Adj[]>([]);
  const [view, setView] = useState<string | null>(null);
  const [adj, setAdj] = useState({ kind: 'arrear', label: '', amount: '' });
  const loadLists = useCallback(() => {
    api<Issued[]>(`/hr/payslips?month=${month}`).then(setIssued).catch((e) => toast(errMsg(e), true));
    api<Adj[]>(`/hr/adjustments?month=${month}`).then(setAdjs).catch(() => {});
  }, [month, toast]);
  useEffect(() => { loadLists(); }, [loadLists]);
  const preview = useCallback(() => {
    setSlip(null); setError('');
    if (userId) api<Slip>(`/hr/payslips/preview?userId=${userId}&month=${month}&lopMode=${lopMode}`).then(setSlip).catch((e) => setError(errMsg(e)));
  }, [userId, month, lopMode]);
  useEffect(preview, [preview]);
  async function issue() {
    try { await api('/hr/payslips', { json: { userId: Number(userId), month, lopMode } }); toast('Payslip issued'); loadLists(); } catch (e) { toast(errMsg(e), true); }
  }
  async function addAdj(e: FormEvent) {
    e.preventDefault();
    try { await api('/hr/adjustments', { json: { userId: Number(userId), month, kind: adj.kind, label: adj.label, amount: Number(adj.amount) } }); setAdj({ ...adj, label: '', amount: '' }); loadLists(); preview(); }
    catch (err) { toast(errMsg(err), true); }
  }
  async function delAdj(a: Adj) { try { await api(`/hr/adjustments/${a.id}`, { method: 'DELETE' }); loadLists(); preview(); } catch (e) { toast(errMsg(e), true); } }
  const row = (l: string, v: number, neg = false) => v !== 0 && <tr key={l}><td>{l}</td><td className="num r">{neg ? '− ' : ''}{inr(v)}</td></tr>;
  const mine = adjs.filter((a) => String(a.user_id) === userId);
  return (
    <>
      <section className="panel pad">
        <div className="toolbar">
          <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" />
          <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Employee"><option value="">Choose an employee</option>{people.filter((p) => Number(p.basic) > 0).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
          <select className="input" value={lopMode} onChange={(e) => setLopMode(e.target.value as 'lop' | 'none')} aria-label="Absent days"><option value="lop">Deduct loss of pay for absent days</option><option value="none">No loss-of-pay deduction</option></select>
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        {slip && (
          <>
            <p className="muted">{slip.employee.name} · {slip.monthLabel} · {slip.attendance.daysReported} of {slip.attendance.workingDays} working days reported{slip.attendance.approvedLeaveDays ? `, ${slip.attendance.approvedLeaveDays} on approved leave` : ''}, {slip.attendance.absentDays} absent</p>
            <div className="table-wrap"><table className="grid"><thead><tr><th>Earnings</th><th className="r">₹</th></tr></thead>
              <tbody>{row('Basic', slip.earnings.basic)}{row('HRA', slip.earnings.hra)}{row('Special allowance', slip.earnings.specialAllowance)}{row('Conveyance', slip.earnings.conveyance)}{row('Daily allowance', slip.earnings.dailyAllowance)}{row('Ex-station allowance', slip.earnings.exStation)}{slip.arrears.map((a) => row(`Arrear: ${a.label}`, a.amount))}
                <tr><td><strong>Total earnings</strong></td><td className="num r"><strong>{inr(slip.totals.earnings)}</strong></td></tr></tbody>
              <thead><tr><th>Deductions</th><th /></tr></thead>
              <tbody>{row('Loss of pay', slip.deductions.lop, true)}{row('Professional tax', slip.deductions.professionalTax, true)}{row('Provident fund (PF)', slip.deductions.pf, true)}{row('ESI', slip.deductions.esi, true)}{row('Income tax (TDS)', slip.deductions.tds, true)}{slip.otherDeductions.map((a) => row(a.label, a.amount, true))}
                <tr><td><strong>Total deductions</strong></td><td className="num r"><strong>{inr(slip.totals.deductions)}</strong></td></tr></tbody>
              <tbody>{slip.reimbursements > 0 && <tr><td>Approved expenses (reimbursed)</td><td className="num r">{inr(slip.reimbursements)}</td></tr>}<tr><td><strong>Net pay</strong></td><td className="num r"><strong>{inr(slip.netPay)}</strong></td></tr></tbody></table></div>
            {slip.exStationDetail.some((d) => d.rateMissing) && <p className="error-text" role="alert">Some ex-station days have no rate set for their town, so they earn nothing yet. Add the rate under Ex-station.</p>}
            <button className="btn primary" onClick={issue}>Issue payslip</button>
          </>)}
        {userId && (
          <form className="inline-form" onSubmit={addAdj} style={{ marginTop: 16 }}>
            <label className="field"><span className="lbl">Adjustment</span><select className="input" value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value })}><option value="arrear">Arrear / incentive (adds)</option><option value="deduction">Deduction (subtracts)</option></select></label>
            <label className="field grow"><span className="lbl">Label</span><input className="input" value={adj.label} onChange={(e) => setAdj({ ...adj, label: e.target.value })} maxLength={60} required /></label>
            <label className="field"><span className="lbl">Amount (₹)</span><input className="input" type="number" min="0.01" step="0.01" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} required /></label>
            <button className="btn">Add</button>
          </form>)}
        {mine.length > 0 && <ul className="checklist">{mine.map((a) => <li key={a.id}><div className="t">{a.label} · {a.kind === 'arrear' ? '+' : '−'}{inr(a.amount)}</div><button className="btn quiet danger" onClick={() => delAdj(a)}>Remove</button></li>)}</ul>}
      </section>
      <section className="panel">
        <div className="pad toolbar"><h2>Issued for this month</h2><span className="spacer" />{issued && issued.length > 0 && <button className="btn" onClick={() => downloadWithAuth(`/hr/payslips?month=${month}&format=csv`, `payslips-${month}.csv`).catch((e) => toast(errMsg(e), true))}>Download CSV</button>}</div>
        {issued && !issued.length ? <Empty title="Nothing issued yet" text="Choose an employee above, check the figures and issue the payslip." /> : (
          <div className="table-wrap"><table className="grid"><thead><tr><th>Employee</th><th className="r">Net pay</th><th>Issued</th><th /></tr></thead>
            <tbody>{(issued ?? []).map((s) => <tr key={s.id}><td>{s.full_name}</td><td className="num r">{inr(s.net_pay)}</td><td className="nowrap">{String(s.issued_at).slice(0, 10)}</td><td className="r"><button className="btn quiet" onClick={() => setView(`/payslips/${s.id}/html`)}>View / print</button></td></tr>)}</tbody></table></div>)}
      </section>
      {view && <PrintFrame path={view} title="Payslip" onClose={() => setView(null)} />}
    </>
  );
}

export function Hr() {
  const [tab, setTab] = useState<'salary' | 'ex' | 'slips'>('salary');
  const [people, setPeople] = useState<Emp[]>([]);
  useEffect(() => { api<Emp[]>('/hr/employees').then(setPeople).catch(() => {}); }, [tab]);
  const tabs: ['salary' | 'ex' | 'slips', string][] = [['salary', 'Salary structures'], ['ex', 'Ex-station'], ['slips', 'Payslips']];
  return (
    <>
      <div className="page-head"><div><h1>HR &amp; payroll</h1><p className="muted">Salary structures, travel allowances and monthly payslips built from real attendance.</p></div></div>
      <div className="seg" role="tablist" aria-label="HR" style={{ marginBottom: 12 }}>{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'salary' && <Salary />}{tab === 'ex' && <ExStation people={people} />}{tab === 'slips' && <Payslips people={people} />}
    </>
  );
}

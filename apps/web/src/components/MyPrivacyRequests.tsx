import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Field, errMsg, useToast } from './ui';

type Mine = { id: number; kind: string; details: string | null; status: string; received_on: string; due_on: string; outcome: string | null };
export const REQUEST_KIND: Record<string, string> = { access: 'Copy of data', correction: 'Correction', erasure: 'Erasure', grievance: 'Grievance', withdraw_consent: 'Withdraw consent', nomination: 'Nomination', other: 'Other' };
const ASK: Record<string, string> = { correction: 'Correct something', erasure: 'Delete something', access: 'Know what is held about me', grievance: 'Raise a complaint', withdraw_consent: 'Withdraw a consent', nomination: 'Name someone to act for me', other: 'Something else' };
const STATUS: Record<string, string> = { open: 'Waiting', in_progress: 'Being looked at', done: 'Done', rejected: 'Refused' };

/** A person's own privacy requests to their company. */
export function MyPrivacyRequests() {
  const toast = useToast();
  const [rows, setRows] = useState<Mine[]>([]);
  const [f, setF] = useState({ kind: 'correction', details: '' });
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api<Mine[]>('/privacy/me/requests').then(setRows).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const r = await api<{ dueDays: number }>('/privacy/me/requests', { json: f }); toast(`Sent to your administrator. You should have an answer within ${r.dueDays} days.`); setF({ ...f, details: '' }); load(); }
    catch (err) { toast(errMsg(err), true); } finally { setBusy(false); }
  }
  return (
    <>
      <h3 style={{ marginTop: 20 }}>Ask your company about your data</h3>
      <form onSubmit={submit} style={{ maxWidth: 520, marginTop: 10 }}>
        <Field label="I want to"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(ASK).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Details"><textarea className="input" rows={3} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} minLength={5} maxLength={4000} required /></Field>
        <button className="btn" disabled={busy}>Send request</button>
      </form>
      {rows.length > 0 && <div className="table-wrap" style={{ marginTop: 14 }}><table className="grid"><thead><tr><th>Sent</th><th>Request</th><th>Answer due</th><th>Status</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td className="nowrap">{r.received_on.slice(0, 10)}</td><td>{REQUEST_KIND[r.kind] ?? r.kind}{r.details && <div className="muted small">{r.details}</div>}</td><td className="nowrap">{r.due_on.slice(0, 10)}</td><td>{STATUS[r.status] ?? r.status}{r.outcome && <div className="muted small">{r.outcome}</div>}</td></tr>)}</tbody></table></div>}
    </>
  );
}

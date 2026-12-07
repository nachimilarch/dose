import { useEffect, useState } from 'react';
import { api } from '../api';

export type Person = { id: number; full_name: string; status: string; role: string };

export const isoDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const daysAgo = (n: number) => isoDay(new Date(Date.now() - n * 86400000));
export const inr = (n: number | string) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n));
export const clock = (dt: string | null) => (dt ? dt.slice(11, 16) : '–');
export const prettyDate = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Everyone the signed-in manager can see (admins and managers only; reps never call this). */
export function usePeople(enabled: boolean) {
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => { if (enabled) api<Person[]>('/users').then(setPeople).catch(() => {}); }, [enabled]);
  return people;
}

export function DateRange({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  return (
    <>
      <label className="inline-field"><span className="sr">From</span><input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /></label>
      <label className="inline-field"><span className="sr">To</span><input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To date" /></label>
    </>
  );
}

export function PersonSelect({ people, value, onChange }: { people: Person[]; value: string; onChange: (v: string) => void }) {
  if (!people.length) return null;
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Filter by team member">
      <option value="">Everyone I can see</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
    </select>
  );
}

export const Empty = ({ title, text }: { title: string; text: string }) => (
  <div className="empty"><h2>{title}</h2><p className="muted">{text}</p></div>
);

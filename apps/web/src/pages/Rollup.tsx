import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, tokenStore } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { Empty, inr, isoDay } from './fieldKit';

type Agg = { reps: number; calls: number; chemistCalls: number; daysWorked: number; orderValue: number; targetValue: number; achievedValue: number; achievementPct: number | null; coveragePct: number | null; callsPerDay: number; trend: { calls: number; orderValue: number; daysWorked: number } };
type Group = Agg & { name: string; rank: number };
type Rep = { userId: number; name: string; group: string; calls: number; chemistCalls: number; orderValue: number; achievementPct: number | null; coveragePct: number | null; callsPerDay: number };
type Roll = { month: string; level: string; throughDay: number; total: Agg; groups: Group[]; reps: Rep[] };
type Terr = { id: number; full_name: string; role: string; area: string | null; region: string | null; zone: string | null };
type Slab = { minPct: number; ratePct: number; fixedAmount: number };
type Inc = { month: string; slabsSet: boolean; total: number; rows: { userId: number; name: string; targetValue: number; achievedValue: number; achievementPct: number | null; incentive: number; slab: Slab | null }[] };

const pc = (v: number | null) => (v == null ? '–' : `${v}%`);
const Trend = ({ v }: { v: number }) => <small style={{ color: v >= 0 ? 'var(--teal-ink)' : 'var(--danger, #c0392b)' }}>{v >= 0 ? '▲' : '▼'} {Math.abs(v)}%</small>;
async function download(path: string, name: string) {
  const r = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
  const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

/** Area / region / zone roll-ups, incentives from target achievement, and the territory editor. */
export function Rollup() {
  const { me } = useAuth();
  const toast = useToast();
  const admin = me?.user.role === 'admin';
  const [tab, setTab] = useState<'roll' | 'inc' | 'terr'>('roll');
  const [month, setMonth] = useState(isoDay(new Date()).slice(0, 7));
  const [level, setLevel] = useState('area');
  const [open, setOpen] = useState('');
  const [roll, setRoll] = useState<Roll | null>(null);
  const [inc, setInc] = useState<Inc | null>(null);
  const [slabs, setSlabs] = useState<Slab[] | null>(null);
  const [terr, setTerr] = useState<Terr[] | null>(null);
  const [dirty, setDirty] = useState<Record<number, Terr>>({});

  const load = useCallback(() => {
    if (tab === 'roll') api<Roll>(`/rollup?month=${month}&level=${level}`).then(setRoll).catch((e) => toast(errMsg(e), true));
    if (tab === 'inc') api<Inc>(`/incentives?month=${month}`).then(setInc).catch((e) => toast(errMsg(e), true));
    if (tab === 'terr') api<Terr[]>('/territories').then((r) => { setTerr(r); setDirty({}); }).catch((e) => toast(errMsg(e), true));
  }, [tab, month, level, toast]);
  useEffect(() => { load(); }, [load]);

  async function saveSlabs() {
    if (!slabs) return;
    try { await api('/incentive-slabs', { method: 'PUT', json: { slabs } }); toast('Slabs saved'); setSlabs(null); load(); } catch (e) { toast(errMsg(e), true); }
  }
  async function editSlabs() { setSlabs(await api<Slab[]>('/incentive-slabs').catch(() => [])); }
  async function saveTerr() {
    const rows = Object.values(dirty).map((t) => ({ userId: t.id, area: t.area || null, region: t.region || null, zone: t.zone || null }));
    if (!rows.length) return;
    try { await api('/territories', { method: 'PUT', json: { rows } }); toast('Territories saved'); load(); } catch (e) { toast(errMsg(e), true); }
  }
  const setT = (t: Terr, k: 'area' | 'region' | 'zone', v: string) => {
    const n = { ...(dirty[t.id] ?? t), [k]: v };
    setDirty({ ...dirty, [t.id]: n });
    setTerr((terr ?? []).map((x) => (x.id === t.id ? n : x)));
  };

  const t = roll?.total;
  return (
    <>
      <div className="page-head"><div><h1>Roll-up</h1><p className="muted">Results by area, region, zone or manager, compared with the same days last month, plus incentives from target achievement.</p></div></div>
      <div className="tabs" role="tablist">
        {([['roll', 'Roll-up'], ['inc', 'Incentives'], ...(admin ? [['terr', 'Territories']] : [])] as [string, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k as 'roll')}>{l}</button>
        ))}
      </div>

      {tab !== 'terr' && <div className="toolbar"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month" style={{ width: 'auto' }} />
        {tab === 'roll' && <select className="input" value={level} onChange={(e) => { setLevel(e.target.value); setOpen(''); }} aria-label="Group by"><option value="area">By area</option><option value="region">By region</option><option value="zone">By zone</option><option value="manager">By manager</option></select>}
        <span className="spacer" />
        <button className="btn" onClick={() => download(tab === 'roll' ? `/rollup?month=${month}&level=${level}&format=csv` : `/incentives?month=${month}&format=csv`, `${tab === 'roll' ? 'rollup' : 'incentives'}-${month}.csv`)}>Download CSV</button></div>}

      {tab === 'roll' && roll && t && (
        <>
          <div className="stats" role="group" aria-label="Totals">
            <div className="stat"><span className="muted">Doctor calls</span><strong>{t.calls}</strong><Trend v={t.trend.calls} /></div>
            <div className="stat"><span className="muted">Order value</span><strong>{inr(t.orderValue)}</strong><Trend v={t.trend.orderValue} /></div>
            <div className="stat"><span className="muted">Achievement</span><strong>{pc(t.achievementPct)}</strong></div>
            <div className="stat"><span className="muted">Coverage</span><strong>{pc(t.coveragePct)}</strong></div>
          </div>
          <section className="panel"><div className="table-wrap"><table className="grid">
            <thead><tr><th>#</th><th>{level[0].toUpperCase() + level.slice(1)}</th><th className="r">Reps</th><th className="r">Calls</th><th className="r">Chemist calls</th><th className="r">Orders</th><th className="r">Target</th><th className="r">Achieved</th><th className="r">Ach.</th><th className="r">Coverage</th></tr></thead>
            <tbody>{roll.groups.length === 0 && <tr><td colSpan={10}><Empty title="Nothing to show" text="No reps in your team yet." /></td></tr>}
              {roll.groups.map((g) => (<Fragment key={g.name}>
                <tr onClick={() => setOpen(open === g.name ? '' : g.name)} style={{ cursor: 'pointer' }}>
                  <td>{g.rank}</td><td><strong>{g.name}</strong></td><td className="num r">{g.reps}</td>
                  <td className="num r">{g.calls} <Trend v={g.trend.calls} /></td><td className="num r">{g.chemistCalls}</td>
                  <td className="num r">{inr(g.orderValue)} <Trend v={g.trend.orderValue} /></td>
                  <td className="num r">{inr(g.targetValue)}</td><td className="num r">{inr(g.achievedValue)}</td><td className="num r">{pc(g.achievementPct)}</td><td className="num r">{pc(g.coveragePct)}</td>
                </tr>
                {open === g.name && roll.reps.filter((r) => r.group === g.name).map((r) => (
                  <tr key={`${g.name}-${r.userId}`} style={{ background: 'var(--surface-2, #f6f6fb)' }}><td /><td>&nbsp;&nbsp;{r.name}</td><td /><td className="num r">{r.calls}</td><td className="num r">{r.chemistCalls}</td><td className="num r">{inr(r.orderValue)}</td><td /><td /><td className="num r">{pc(r.achievementPct)}</td><td className="num r">{pc(r.coveragePct)}</td></tr>
                ))}
              </Fragment>))}
            </tbody></table></div></section>
          <p className="muted"><small>Trend compares the first {roll.throughDay} days of {month} with the same days of the month before. Click a row to see its reps. Set areas, regions and zones under Territories (admin).</small></p>
        </>
      )}

      {tab === 'inc' && inc && (
        <section className="panel">
          <div className="pad"><div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <div><strong>Total incentive: {inr(inc.total)}</strong>{!inc.slabsSet && <p className="muted">No slabs are set, so nobody earns an incentive yet.{admin ? ' Set slabs below.' : ' Ask an admin to set slabs.'}</p>}</div>
            {admin && <button className="btn" onClick={editSlabs}>Edit slabs</button>}</div></div>
          {slabs && (
            <div className="pad"><h3>Slabs</h3><p className="muted"><small>A rep earns the highest slab whose achievement they reach: rate % of the value achieved, plus the fixed amount.</small></p>
              {slabs.map((s, i) => (
                <div className="row" key={i} style={{ gap: 8, marginBottom: 6 }}>
                  <input className="input" type="number" min={0} value={s.minPct} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, minPct: Number(e.target.value) } : x)))} aria-label="From achievement %" style={{ width: 110 }} placeholder="From %" />
                  <input className="input" type="number" min={0} step="0.1" value={s.ratePct} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, ratePct: Number(e.target.value) } : x)))} aria-label="Rate %" style={{ width: 110 }} placeholder="Rate %" />
                  <input className="input" type="number" min={0} value={s.fixedAmount} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, fixedAmount: Number(e.target.value) } : x)))} aria-label="Fixed amount" style={{ width: 130 }} placeholder="Fixed Rs" />
                  <button className="btn" onClick={() => setSlabs(slabs.filter((_, j) => j !== i))}>Remove</button>
                </div>))}
              <div className="row" style={{ gap: 8 }}><button className="btn" onClick={() => setSlabs([...slabs, { minPct: 100, ratePct: 1, fixedAmount: 0 }])}>Add slab</button><button className="btn primary" onClick={saveSlabs}>Save slabs</button><button className="btn" onClick={() => setSlabs(null)}>Cancel</button></div></div>)}
          <div className="table-wrap"><table className="grid"><thead><tr><th>Rep</th><th className="r">Target</th><th className="r">Achieved</th><th className="r">Ach.</th><th>Slab</th><th className="r">Incentive</th></tr></thead>
            <tbody>{inc.rows.length === 0 && <tr><td colSpan={6}><Empty title="No targets this month" text="Incentives are worked out for reps who have a target." /></td></tr>}
              {inc.rows.map((r) => <tr key={r.userId}><td>{r.name}</td><td className="num r">{inr(r.targetValue)}</td><td className="num r">{inr(r.achievedValue)}</td><td className="num r">{pc(r.achievementPct)}</td><td>{r.slab ? `${r.slab.minPct}%+ · ${r.slab.ratePct}%${r.slab.fixedAmount ? ` + ${inr(r.slab.fixedAmount)}` : ''}` : '–'}</td><td className="num r"><strong>{inr(r.incentive)}</strong></td></tr>)}</tbody></table></div>
        </section>
      )}

      {tab === 'terr' && admin && terr && (
        <section className="panel"><div className="pad"><p className="muted">Give each rep or manager an area, region and zone. These feed the roll-up.</p>
          <div className="table-wrap"><table className="grid"><thead><tr><th>Name</th><th>Area</th><th>Region</th><th>Zone</th></tr></thead>
            <tbody>{terr.map((x) => <tr key={x.id}><td>{x.full_name} <small className="muted">{x.role}</small></td>
              {(['area', 'region', 'zone'] as const).map((k) => <td key={k}><input className="input" value={x[k] ?? ''} maxLength={80} onChange={(e) => setT(x, k, e.target.value)} aria-label={`${k} for ${x.full_name}`} /></td>)}</tr>)}</tbody></table></div>
          <div className="row" style={{ marginTop: 10 }}><button className="btn primary" disabled={!Object.keys(dirty).length} onClick={saveTerr}>Save territories</button></div></div></section>
      )}
    </>
  );
}

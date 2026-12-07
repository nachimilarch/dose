import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg, useToast } from '../components/ui';
import { Empty } from './fieldKit';
import { IoCheckmarkDoneOutline, IoMegaphoneOutline, IoNotificationsOutline, IoAlarmOutline, IoWalletOutline, IoCloudUploadOutline, IoTrophyOutline, IoShieldCheckmarkOutline, IoChevronForward } from 'react-icons/io5';
import '../notifications.css';

const KIND: Record<string, { icon: typeof IoNotificationsOutline; tone: string; label: string }> = {
  decision: { icon: IoCheckmarkDoneOutline, tone: 'teal', label: 'Decision' },
  announcement: { icon: IoMegaphoneOutline, tone: 'magenta', label: 'Announcement' },
  manual: { icon: IoMegaphoneOutline, tone: 'magenta', label: 'Announcement' },
  nudge: { icon: IoAlarmOutline, tone: 'yellow', label: 'Reminder' },
  digest: { icon: IoAlarmOutline, tone: 'yellow', label: 'Summary' },
  event: { icon: IoAlarmOutline, tone: 'yellow', label: 'Reminder' },
  payslip: { icon: IoWalletOutline, tone: 'indigo', label: 'Payslip' },
  targets: { icon: IoTrophyOutline, tone: 'indigo', label: 'Targets' },
  products: { icon: IoCloudUploadOutline, tone: 'violet', label: 'Import' },
  doctors: { icon: IoCloudUploadOutline, tone: 'violet', label: 'Import' },
  chemists: { icon: IoCloudUploadOutline, tone: 'violet', label: 'Import' },
  users: { icon: IoCloudUploadOutline, tone: 'violet', label: 'Import' },
  pre_close: { icon: IoShieldCheckmarkOutline, tone: 'indigo', label: 'Account' },
  pre_restore: { icon: IoShieldCheckmarkOutline, tone: 'indigo', label: 'Account' },
};
const kindOf = (k: string) => KIND[k] ?? { icon: IoNotificationsOutline, tone: 'indigo', label: 'Update' };

/** Server times are IST without a zone ("2026-12-05 09:12:00"); ISO strings with a zone are used as is. */
function when(s: string) {
  const iso = s.includes('T') ? s : s.replace(' ', 'T');
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + '+05:30');
  if (Number.isNaN(d.getTime())) return s;
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

type N = { id: number; kind: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string };

export function Notifications() {
  const { me } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<{ unread: number; items: N[] } | null>(null);
  const [f, setF] = useState({ title: '', body: '', role: 'all' });
  const load = useCallback(() => { api<{ unread: number; items: N[] }>('/notifications').then(setData).catch((e) => toast(errMsg(e), true)); }, [toast]);
  useEffect(() => { load(); }, [load]);
  async function markAll() { try { await api('/notifications/read', { json: {} }); load(); } catch (e) { toast(errMsg(e), true); } }
  async function markOne(id: number) { try { await api('/notifications/read', { json: { ids: [id] } }); load(); } catch { /* ignore */ } }
  async function announce(e: FormEvent) {
    e.preventDefault();
    try { const r = await api<{ sent: number }>('/notifications/announce', { json: f }); toast(`Sent to ${r.sent} people`); setF({ ...f, title: '', body: '' }); load(); } catch (err) { toast(errMsg(err), true); }
  }
  return (
    <>
      <div className="page-head"><div><h1>Notifications</h1><p className="muted">Decisions on your requests, reminders and announcements.</p></div>{data && data.unread > 0 && <button className="btn" onClick={markAll}>Mark all as read</button>}</div>
      {me?.user.role === 'admin' && (
        <form className="panel pad inline-form nt-announce" onSubmit={announce}>
          <div className="nt-announce-h"><IoMegaphoneOutline /> Send an announcement</div>
          <label className="field grow"><span className="lbl">Announcement title</span><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} minLength={2} maxLength={120} required /></label>
          <label className="field grow"><span className="lbl">Message</span><input className="input" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} minLength={2} maxLength={500} required /></label>
          <label className="field"><span className="lbl">To</span><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="all">Everyone</option><option value="L1">Field executives</option><option value="L2">Area managers</option><option value="L3">Regional managers</option></select></label>
          <button className="btn primary">Send</button>
        </form>)}
      {data && !data.items.length ? <section className="panel"><Empty title="You are all caught up" text="New notifications will show up here." /></section> : (
        [{ title: 'New', rows: (data?.items ?? []).filter((n) => !n.read_at) }, { title: 'Earlier', rows: (data?.items ?? []).filter((n) => n.read_at) }]
          .filter((g) => g.rows.length).map((g) => (
            <section className="nt-group" key={g.title}>
              <h2 className="nt-head">{g.title}{g.title === 'New' && <span className="nt-count">{g.rows.length}</span>}</h2>
              <ul className="nt-list">{g.rows.map((n) => {
                const k = kindOf(n.kind); const Icon = k.icon;
                return (
                  <li key={n.id} className={`nt-item${n.read_at ? '' : ' unread'}`}>
                    <span className={`nt-ico ${k.tone}`} aria-hidden><Icon size={20} /></span>
                    <div className="nt-body">
                      <div className="nt-top"><strong>{n.title}</strong><time dateTime={n.created_at}>{when(n.created_at)}</time></div>
                      {n.body && <p>{n.body}</p>}
                      <div className="nt-meta"><span className={`nt-tag ${k.tone}`}>{k.label}</span>
                        {n.link && <Link className="nt-open" to={n.link} onClick={() => { if (!n.read_at) markOne(n.id); }}>Open <IoChevronForward /></Link>}
                        {!n.read_at && <button className="nt-mark" onClick={() => markOne(n.id)}>Mark as read</button>}
                      </div>
                    </div>
                    {!n.read_at && <span className="nt-dot" aria-label="Unread" />}
                  </li>);
              })}</ul>
            </section>))
      )}
    </>
  );
}

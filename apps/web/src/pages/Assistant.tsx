import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { errMsg } from '../components/ui';

type Msg = { role: 'user' | 'assistant'; content: string };
const IDEAS = ['How am I doing this month?', 'Who needs attention in the team?', 'Which doctors have I not visited lately?', 'Where is my market share lowest?'];

export function Assistant() {
  const { me } = useAuth();
  const [status, setStatus] = useState<{ enabled: boolean; available: boolean; companyAllows: boolean; dailyLimit: number; used: number } | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]); const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { api<typeof status>('/ai/status').then(setStatus).catch(() => {}); }, []);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }); }, [msgs, busy]);
  async function ask(q: string, path = '/ai/chat') {
    if (busy) return;
    setError(''); setBusy(true);
    const history = msgs;
    if (path === '/ai/chat') setMsgs((m) => [...m, { role: 'user', content: q }]);
    else setMsgs((m) => [...m, { role: 'user', content: 'Give me a performance summary' }]);
    try {
      const r = await api<{ reply: string }>(path, { json: path === '/ai/chat' ? { message: q, history } : {} });
      setMsgs((m) => [...m, { role: 'assistant', content: r.reply }]);
      setStatus((s) => (s ? { ...s, used: s.used + 1 } : s));
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  function submit(e: FormEvent) { e.preventDefault(); const q = text.trim(); if (q) { setText(''); ask(q); } }
  if (status && !status.enabled) return (<><div className="page-head"><div><h1>Assistant</h1></div></div><section className="panel pad">{!status.available ? <p>The assistant is not available on this service yet.</p>
    : me?.user.role === 'admin' ? <p>The assistant is off for your company. It sends questions and work figures to an AI provider outside India, so an admin decides. <Link to="/privacy-tools">Read what is sent and turn it on</Link></p>
    : <p>The assistant is off for your company. An administrator can turn it on.</p>}</section></>);
  return (
    <>
      <div className="page-head"><div><h1>Assistant</h1><p className="muted">Ask about {me?.user.role === 'L1' ? 'your' : "your team's"} calls, reporting, RCPA and targets. It only sees what you are allowed to see.{status ? ` ${Math.max(0, status.dailyLimit - status.used)} questions left today.` : ''}</p></div>
        <button className="btn" disabled={busy} onClick={() => ask('', '/ai/insights')}>Performance summary</button></div>
      <section className="panel pad">
        {!msgs.length && <div className="actions" aria-label="Ideas">{IDEAS.map((i) => <button key={i} className="btn" onClick={() => ask(i)}>{i}</button>)}</div>}
        <div aria-live="polite" style={{ display: 'grid', gap: 10, margin: '12px 0' }}>
          {msgs.map((m, i) => <div key={i} className="panel pad" style={{ whiteSpace: 'pre-wrap', background: m.role === 'user' ? 'var(--surface-2, #f4f4f8)' : undefined }}><strong>{m.role === 'user' ? 'You' : 'Assistant'}</strong><div>{m.content}</div></div>)}
          {busy && <p className="muted">Thinking…</p>}
          <div ref={end} />
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <form className="inline-form" onSubmit={submit}>
          <label className="field grow"><span className="sr">Your question</span><input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask a question" maxLength={2000} /></label>
          <button className="btn primary" disabled={busy || !text.trim()}>Ask</button>
        </form>
      </section>
    </>
  );
}

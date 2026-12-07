import { useEffect, useRef, useState } from 'react';
import { tokenStore } from '../api';
import { Modal } from './ui';

/** Shows a server-generated printable document (invoice, note, payslip) in a locked-down frame with a Print button. No scripts can run inside it. */
export function PrintFrame({ path, title, onClose }: { path: string; title: string; onClose: () => void }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const token = tokenStore.get();
    fetch(`/api${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `Could not load (${r.status})`); return r.text(); })
      .then(setHtml)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  }, [path]);
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={!html} onClick={() => frame.current?.contentWindow?.print()}>Print / save as PDF</button></>}>
      {error && <p className="error-text" role="alert">{error}</p>}
      {html && <iframe ref={frame} title={title} srcDoc={html} sandbox="allow-same-origin allow-modals" style={{ width: '100%', height: '60vh', border: '1px solid var(--line, #ddd)', background: '#fff' }} />}
      {!html && !error && <p className="muted">Loading…</p>}
    </Modal>
  );
}

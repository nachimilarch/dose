import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth';
import { discard, flushQueue, useQueue } from '../offline';
import { useToast } from './ui';

/** Shows reports saved on the phone while offline, uploads them when the network is back, and lets a person deal with any the server refused. */
export function SyncBanner() {
  const { me } = useAuth();
  const toast = useToast();
  const uid = me?.user.id;
  const queue = useQueue(uid);
  const [online, setOnline] = useState(navigator.onLine);
  const [busy, setBusy] = useState(false);

  const sync = useCallback(async (manual = false) => {
    if (!uid) return;
    setBusy(true);
    try {
      const n = await flushQueue(uid);
      if (n) toast(`${n} saved report${n === 1 ? '' : 's'} uploaded`);
      else if (manual) toast('Nothing could be uploaded yet. Check your connection.', true);
    } finally { setBusy(false); }
  }, [uid, toast]);

  useEffect(() => {
    const on = () => { setOnline(true); sync(); }, off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    const vis = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', vis);
    sync();
    const t = window.setInterval(() => sync(), 45_000);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); document.removeEventListener('visibilitychange', vis); window.clearInterval(t); };
  }, [sync]);

  const waiting = queue.filter((q) => !q.error), failed = queue.filter((q) => q.error);
  if (!queue.length && online) return null;
  return (
    <>
      {!online && <div className="banner warn" role="status">You are offline. Calls you report are saved on this phone and upload when you are back in coverage.</div>}
      {waiting.length > 0 && (
        <div className="banner" role="status">
          {waiting.length} report{waiting.length === 1 ? '' : 's'} saved on this phone, waiting to upload.{' '}
          <button className="linklike" disabled={busy || !online} onClick={() => sync(true)}>{busy ? 'Uploading…' : 'Upload now'}</button>
        </div>
      )}
      {failed.map((q) => (
        <div key={q.id} className="banner warn" role="alert">
          {q.label} could not be saved: {q.error}{' '}
          <button className="linklike" onClick={() => uid && discard(q.id, uid)}>Discard</button>
        </div>
      ))}
    </>
  );
}

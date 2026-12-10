import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Modal, errMsg, useToast } from './ui';

type Notices = { versions: Record<string, string>; pending: { purpose: string; version: string; withdrawn: boolean }[] };

/**
 * Location tracking notice, shown once to each person (and again when its text changes). It records the acknowledgement
 * with date, version and device. It does not switch anything off: the company decides the lawful basis for tracking.
 */
export function LocationNotice() {
  const toast = useToast();
  const [notice, setNotice] = useState<{ version: string; withdrawn: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [later, setLater] = useState(false);
  useEffect(() => {
    api<Notices>('/privacy/notices').then((n) => {
      const p = n.pending.find((x) => x.purpose === 'location');
      if (p && !p.withdrawn) setNotice({ version: p.version, withdrawn: p.withdrawn });
    }).catch(() => {});
  }, []);
  if (!notice || later) return null;
  async function record(action: 'granted' | 'withdrawn') {
    setBusy(true);
    try {
      await api('/privacy/consents', { json: { purpose: 'location', version: notice!.version, action } });
      toast(action === 'granted' ? 'Thank you. Your acknowledgement is recorded.' : 'Recorded. Your administrator can see that you did not agree.');
      setNotice(null);
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  return (
    <Modal title="How DOSE uses your location" onClose={() => setLater(true)}
      footer={<>
        <button className="btn" disabled={busy} onClick={() => record('withdrawn')}>I do not agree</button>
        <button className="btn primary" disabled={busy} onClick={() => record('granted')}>I understand and agree</button>
      </>}>
      <div className="notice-body">
        <p>Your company uses DOSE to record field work. To do that, DOSE records your location:</p>
        <ul>
          <li><strong>When you clock in and clock out</strong>, to mark attendance.</li>
          <li><strong>While you are clocked in</strong>, about every 50 metres or 5 minutes, to show your route and work out distance and allowances. Your managers can see this.</li>
          <li><strong>When you report a doctor or chemist call</strong>, to check you were at the clinic.</li>
        </ul>
        <p>DOSE does not record your location when you are clocked out. Your company keeps these records under its own policy, and you can ask your administrator for a copy or a correction.</p>
        <p>If you do not agree, tell your administrator: attendance and call reports may not work without location. Read more in the <Link to="/privacy" target="_blank">Privacy Policy</Link>.</p>
      </div>
    </Modal>
  );
}

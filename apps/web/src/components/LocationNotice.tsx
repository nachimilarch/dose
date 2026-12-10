import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Modal, errMsg, useToast } from './ui';

type Notices = { versions: Record<string, string>; pending: { purpose: string; version: string; withdrawn: boolean }[] };

/**
 * Location tracking notice, shown once to each person (and again when its text changes). It records the acknowledgement
 * with date, version and device. Tracking is part of employment with notice, so there is nothing to refuse here: concerns go to the administrator.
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
  async function record(action: 'granted') {
    setBusy(true);
    try {
      await api('/privacy/consents', { json: { purpose: 'location', version: notice!.version, action } });
      toast('Thank you. Your acknowledgement is recorded.');
      setNotice(null);
    } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  return (
    <Modal title="How DOSE uses your location" onClose={() => setLater(true)}
      footer={<>
        <button className="btn primary" disabled={busy} onClick={() => record('granted')}>I have read this notice</button>
      </>}>
      <div className="notice-body">
        <p>Your company tracks location as part of your field job, and uses DOSE to do it. DOSE records your location:</p>
        <ul>
          <li><strong>When you clock in and clock out</strong>, to mark attendance.</li>
          <li><strong>While you are clocked in</strong>, about every 50 metres or 5 minutes, to show your route and work out distance and allowances. Your managers can see this.</li>
          <li><strong>When you report a doctor or chemist call</strong>, to check you were at the clinic.</li>
        </ul>
        <p>DOSE does not record your location when you are clocked out. Your company keeps these records under its own policy, and you can ask your administrator for a copy or a correction.</p>
        <p>Attendance and call reports need your location, so it is part of using DOSE for work. If you have a question or a concern, speak to your administrator. Read more in the <Link to="/privacy" target="_blank">Privacy Policy</Link>.</p>
      </div>
    </Modal>
  );
}

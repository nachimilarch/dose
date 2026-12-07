import { useEffect, useState } from 'react';
import { api } from '../api';
import { Modal, errMsg, useToast } from './ui';

/** Location helps but must never block clocking in on the web. */
export async function quickPosition(): Promise<{ lat?: number; lng?: number }> {
  try {
    if (!navigator.geolocation) return {};
    return await new Promise((resolve) =>
      navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve({}), { timeout: 6000, maximumAge: 60000 }));
  } catch { return {}; }
}

const FIELD = ['Doctor Calls', 'POB Visits', 'Payments Collection'];
const NON_FIELD = ['Meeting Day', 'Doctor Conference Day', 'Camp Setup'];

/** Cipher2.0's "What's today's work type?" dialog: three field-day and three non-field-day options. */
export function ClockInDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go() {
    setBusy(true); setError('');
    try {
      await api('/attendance/clock-in', { json: { workType: pick, ...(await quickPosition()) } });
      toast('Clocked in. Your location is tracked while you are clocked in.');
      onDone();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  const group = (label: string, opts: string[]) => (
    <fieldset className="choice-group">
      <legend>{label}</legend>
      {opts.map((o) => (
        <label key={o} className={pick === o ? 'on' : ''}>
          <input type="radio" name="worktype" value={o} checked={pick === o} onChange={() => setPick(o)} />{o}
        </label>
      ))}
    </fieldset>
  );
  return (
    <Modal title="What's today's work type?" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!pick || busy} onClick={go}>{busy ? 'Clocking in…' : 'Clock in'}</button></>}>
      {group('Field work day', FIELD)}
      {group('Non-field work day', NON_FIELD)}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

/** Sends GPS points while the person is clocked in and the app is open (Cipher2.0 tracks location from clock-in to clock-out). */
export function useLocationTracking(clockedIn: boolean) {
  useEffect(() => {
    if (!clockedIn || !navigator.geolocation || !window.isSecureContext) return;
    let last: { lat: number; lng: number; at: number } | null = null;
    const id = navigator.geolocation.watchPosition((p) => {
      const pt = { lat: p.coords.latitude, lng: p.coords.longitude, at: Date.now() };
      const moved = last ? Math.hypot((pt.lat - last.lat) * 111320, (pt.lng - last.lng) * 111320 * Math.cos((pt.lat * Math.PI) / 180)) : Infinity;
      if (last && moved < 50 && pt.at - last.at < 5 * 60000) return; // every 50 m, or every 5 minutes
      last = pt;
      api('/attendance/pings', { json: { pings: [{ lat: pt.lat, lng: pt.lng, accuracy: Math.round(p.coords.accuracy) }] } }).catch(() => {});
    }, () => {}, { enableHighAccuracy: true, maximumAge: 30000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [clockedIn]);
}

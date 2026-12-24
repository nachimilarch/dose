import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { IoArrowBack, IoCheckmarkCircle, IoChevronBack, IoChevronForward, IoClose, IoContract, IoExpand, IoLocate, IoMenu, IoNavigateOutline, IoRefresh } from 'react-icons/io5';
import { api, ApiError, tokenStore } from '../api';
import { useAuth } from '../auth';
import { enqueue, isOfflineError, istDate, istTime, queueFor, SLIDE_CACHE } from '../offline';
import { errMsg, useToast } from '../components/ui';
import { FlowSteps, type Day } from './MyDay';

type Slide = { id: number; url: string };
type Product = { id: number; name: string; slides: Slide[] };
type Kit = {
  doctor: { id: number; name: string; category: string | null; speciality: string | null; area: string | null; address: string | null; latitude: number | null; longitude: number | null; locationSetAt: string | null; locationSetBy: string | null };
  canReport: boolean; radiusM: number; products: Product[];
  detailPick?: number[]; // products ticked on the last reported call to this doctor (empty on a first call)
  reportedToday: { visitId: number; time: string } | null;
  items?: { id: number; kind: string; name: string; stock: number; givenThisYear?: number; yearlyLimit?: number }[];
};
export type Fix = { lat: number; lng: number; accuracy: number };
type Step = 'doctor' | 'pin' | 'detail' | 'check' | 'done';
const STEP_INDEX: Record<Step, number> = { doctor: 1, pin: 2, detail: 1, check: 2, done: 4 };

// ---------- GPS ----------
export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, rad = (d: number) => (d * Math.PI) / 180;
  const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

/** Watches the device position and keeps the most accurate fix seen. */
export function useFix(active: boolean) {
  const [fix, setFix] = useState<Fix | null>(null);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) return;
    setFix(null); setError('');
    if (!window.isSecureContext) { setError('Location needs a secure connection. Open DOSE over https (or on localhost) to report visits.'); return; }
    if (!navigator.geolocation) { setError('This browser cannot share your location.'); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => setFix((best) => (!best || p.coords.accuracy <= best.accuracy ? { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy } : best)),
      (e) => setError(e.code === 1 ? 'Location is blocked for this site. Allow location in your browser settings, then tap "Check again".'
        : e.code === 3 ? 'Still waiting for a GPS fix. Step outside or near a window, then tap "Check again".'
          : 'Your location is not available right now. Turn on location (GPS) and tap "Check again".'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [active, round]);
  return { fix, error, retry: () => setRound((r) => r + 1) };
}

/** Slides are protected files: fetch them with the login token and show them from memory. */
function useSlideUrls(slides: Slide[], on: boolean) {
  const [urls, setUrls] = useState<Record<number, string>>({});
  useEffect(() => {
    if (!on || !slides.length) return;
    let live = true; const made: string[] = [];
    // Slides are kept on the phone once seen (or prefetched from My day), so detailing works without coverage.
    const load = async (url: string) => {
      const cache = 'caches' in window ? await caches.open(SLIDE_CACHE).catch(() => null) : null;
      const hit = cache && (await cache.match(url));
      if (hit) return hit;
      const r = await fetch(url, { headers: { Authorization: `Bearer ${tokenStore.get()}` } });
      if (r.ok && cache) cache.put(url, r.clone()).catch(() => {});
      return r;
    };
    slides.forEach((s) => load(s.url)
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => { const u = URL.createObjectURL(b); made.push(u); if (live) setUrls((m) => ({ ...m, [s.id]: u })); })
      .catch(() => {}));
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [slides, on]);
  return urls;
}

// ---------- the page ----------
export function VisitFlow() {
  const { doctorId } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { me } = useAuth();
  const [kit, setKit] = useState<Kit | null>(null);
  const [step, setStep] = useState<Step>('doctor');
  const [shown, setShown] = useState<number[]>([]); // products actually detailed, in order
  const [picked, setPicked] = useState<number[]>([]); // products the rep chose to detail on this call
  const [result, setResult] = useState<{ distanceM: number; time: string; queued?: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      const k = await api<Kit>(`/doctors/${doctorId}/visit-kit`);
      setKit(k);
      const waiting = me ? queueFor(me.user.id).some((q) => q.path === '/visits' && q.doctorId === k.doctor.id) : false; // reported offline, not uploaded yet
      setStep(k.reportedToday || waiting ? 'done' : 'doctor');
    } catch (e) { toast(errMsg(e), true); }
  }, [doctorId, toast, me]);
  useEffect(() => { setKit(null); setShown([]); setResult(null); load(); }, [load]);

  // Tick the products remembered for this doctor from the last reported call. On a first call nothing is ticked
  // (unless there is only one product), so the rep picks what suits this doctor; that choice is saved with the report.
  const [remembered, setRemembered] = useState(false);
  useEffect(() => {
    if (!kit) return;
    const ids = kit.products.map((p) => p.id);
    // Saved in the company database with each report (doctor_detail_picks), so it follows the doctor across phones and people.
    const keep = (kit.detailPick ?? []).filter((i) => ids.includes(i));
    try { localStorage.removeItem(`dose.detailPick.${kit.doctor.id}`); } catch { /* old per-phone copy, no longer used */ }
    setRemembered(keep.length > 0);
    setPicked(keep.length ? keep : ids.length === 1 ? ids : []);
  }, [kit]);
  const togglePick = (id: number) => setPicked((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const setAllPicked = (on: boolean) => setPicked(on ? kit!.products.map((p) => p.id) : []);

  if (!kit) return null;
  const chosen = kit.products.filter((p) => picked.includes(p.id));
  const d = kit.doctor;
  const pinned = d.latitude != null && d.longitude != null;
  const startDetail = () => (kit.products.length ? setStep('detail') : setStep('check'));

  return (
    <div className="visit">
      <div className="page-head">
        <div>
          <p><Link to="/day"><IoArrowBack style={{ verticalAlign: '-2px' }} /> My day</Link></p>
          <h1>{d.name}</h1>
          <p>{[d.speciality, d.category, d.area].filter(Boolean).join(' · ') || 'Doctor call'}</p>
        </div>
      </div>
      <FlowSteps at={STEP_INDEX[step]} />

      {step === 'doctor' && (
        <section className="panel pad visit-card">
          <dl className="facts">
            <div><dt>Clinic location</dt><dd>{pinned ? <>Pinned{d.locationSetBy ? ` by ${d.locationSetBy}` : ''} <span className="tag approved">Set</span></> : <span className="tag off">Not set yet</span>}</dd></div>
            <div><dt>Reporting radius</dt><dd>{kit.radiusM} m from the clinic</dd></div>
            {!kit.products.length && <div><dt>Detailing</dt><dd>No slides for this doctor yet</dd></div>}
            {d.address && <div><dt>Address</dt><dd>{d.address}</dd></div>}
          </dl>
          {kit.canReport && kit.products.length > 0 && (
            <fieldset className="pick-products">
              <legend>Products to detail <span className="muted">({chosen.length} of {kit.products.length} selected)</span></legend>
              <p className="muted" style={{ fontSize: 13, margin: '0 0 8px' }}>{remembered
                ? 'Ticked from your last call to this doctor. Change it if needed: what you report with is remembered for next time.'
                : 'First call: tick only the products for this doctor. They will be ticked for you on the next call.'}</p>
              {kit.products.length > 1 && <div className="pick-all"><button type="button" className="linklike" onClick={() => setAllPicked(true)}>Select all</button> · <button type="button" className="linklike" onClick={() => setAllPicked(false)}>Clear</button></div>}
              <div className="pick-list">
                {kit.products.map((p) => (
                  <label key={p.id} className={picked.includes(p.id) ? 'on' : ''}>
                    <input type="checkbox" checked={picked.includes(p.id)} onChange={() => togglePick(p.id)} />
                    <span className="pn">{p.name}</span><span className="muted">{p.slides.length} slide{p.slides.length === 1 ? '' : 's'}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {!kit.canReport && <div className="banner warn" style={{ marginTop: 16 }}>This doctor is assigned to someone in your team. Only the assigned person can report the call.</div>}
          {kit.canReport && (
            <div className="visit-actions">
              {pinned
                ? <button className="btn primary big" disabled={kit.products.length > 0 && !chosen.length} onClick={startDetail}>{kit.products.length ? (chosen.length ? `Start detailing (${chosen.length} product${chosen.length === 1 ? '' : 's'})` : 'Select a product to start') : 'Go to location check'}</button>
                : <button className="btn primary big" onClick={() => setStep('pin')}><IoLocate /> Set clinic location</button>}
              {!pinned && <p className="muted">First visit to this doctor: you'll save the clinic's location from where you stand. Every report after this must be made within {kit.radiusM} m of it.</p>}
            </div>
          )}
        </section>
      )}

      {step === 'pin' && <PinStep kit={kit} onBack={() => setStep('doctor')} onPinned={async () => { await load(); setStep('doctor'); }} />}

      {step === 'detail' && (
        <Viewer key={chosen.map((p) => p.id).join('-')} products={chosen} onClose={() => setStep('doctor')} onDone={(seen) => { setShown(seen); setStep('check'); }} />
      )}

      {step === 'check' && (
        <CheckStep kit={kit} productIds={shown} pickIds={kit.products.filter((p) => picked.includes(p.id)).map((p) => p.id)} onBackToDetail={chosen.length ? () => setStep('detail') : undefined}
          onReset={async () => { await load(); setStep('pin'); }}
          onReported={(r) => { setResult(r); setStep('done'); }} />
      )}

      {step === 'done' && <DoneStep kit={kit} result={result} onNext={(id) => nav(`/visit/${id}`)} />}
    </div>
  );
}

// ---------- step: pin the clinic (first visit) ----------
function PinStep({ kit, onBack, onPinned }: { kit: Kit; onBack: () => void; onPinned: () => void }) {
  const toast = useToast();
  const { fix, error, retry } = useFix(true);
  const [busy, setBusy] = useState(false);
  const good = fix && fix.accuracy <= 100;
  async function save() {
    if (!fix) return;
    setBusy(true);
    try { await api(`/doctors/${kit.doctor.id}/location`, { method: 'PUT', json: { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } }); toast('Clinic location saved'); onPinned(); }
    catch (e) { toast(errMsg(e), true); } finally { setBusy(false); }
  }
  return (
    <section className="panel pad visit-card">
      <h2>Set {kit.doctor.name}'s clinic location</h2>
      <p className="muted" style={{ margin: '6px 0 16px' }}>Stand at the clinic entrance. This pin is what every later report is checked against, so take it only at the clinic.</p>
      <GpsLine fix={fix} error={error} />
      <div className="visit-actions">
        <button className="btn primary big" disabled={!good || busy} onClick={save}><IoLocate /> {busy ? 'Saving…' : 'Save as clinic location'}</button>
        <button className="btn" onClick={retry}><IoRefresh /> Check again</button>
        <button className="btn quiet" onClick={onBack}>Back</button>
      </div>
      {fix && !good && <p className="muted">Waiting for a more precise fix (better than 100 m) before saving.</p>}
    </section>
  );
}

export function GpsLine({ fix, error }: { fix: Fix | null; error: string }) {
  if (error) return <div className="banner warn" role="alert">{error}</div>;
  if (!fix) return <div className="gps-line"><span className="pulse" /> Finding your location…</div>;
  const q = fix.accuracy <= 20 ? 'Good' : fix.accuracy <= 60 ? 'Fair' : 'Weak';
  return <div className="gps-line"><IoNavigateOutline /> GPS accurate to about {Math.round(fix.accuracy)} m <span className={`tag ${q === 'Good' ? 'approved' : q === 'Fair' ? 'pending' : 'rejected'}`}>{q}</span></div>;
}

// ---------- step: detailing (full screen, tap or swipe like Cipher2.0) ----------
function Viewer({ products, onClose, onDone }: { products: Product[]; onClose: () => void; onDone: (productIds: number[]) => void }) {
  const [pi, setPi] = useState(0);
  const [si, setSi] = useState(0);
  const [seen, setSeen] = useState<number[]>(() => (products[0] ? [products[0].id] : []));
  const all = useMemo(() => products.flatMap((p) => p.slides), [products]); // stable, or the slides refetch on every render
  const urls = useSlideUrls(all, true);
  const touch = useRef<number | null>(null);
  const [zoom, setZoom] = useState(false); // enlarge the slide, scroll to read small print
  const [menu, setMenu] = useState(false); // floating product switcher
  const prod = products[pi];
  const slide = prod?.slides[si];
  const isLast = pi === products.length - 1 && si === prod.slides.length - 1;

  const go = useCallback((p: number, s: number) => {
    setPi(p); setSi(s); setZoom(false); setMenu(false);
    setSeen((list) => (list.includes(products[p].id) ? list : [...list, products[p].id]));
  }, [products]);
  const next = useCallback(() => {
    if (si + 1 < prod.slides.length) go(pi, si + 1);
    else if (pi + 1 < products.length) go(pi + 1, 0);
  }, [pi, si, prod, products.length, go]);
  const prev = useCallback(() => {
    if (si > 0) go(pi, si - 1);
    else if (pi > 0) go(pi - 1, products[pi - 1].slides.length - 1);
  }, [pi, si, products, go]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); next(); } else if (e.key === 'ArrowLeft') prev(); else if (e.key === 'Escape') { if (menu) setMenu(false); else onClose(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [next, prev, onClose, menu]);

  // Phones and tablets: the slides take the whole screen. Hide the app around it, and the browser / Android bars too.
  useEffect(() => enterFullScreen(), []);

  const onTouchStart = (e: TouchEvent) => { touch.current = e.touches[0].clientX; };
  const onTouchEnd = (e: TouchEvent) => {
    const x0 = touch.current; touch.current = null;
    if (x0 == null || zoom) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 40) { if (dx < 0) next(); else prev(); }
  };

  // Rendered on <body>, not inside the page: the page's ease-in animation would otherwise box it in under the app's bars.
  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`Detailing ${prod?.name ?? ''}`}>
      <div className={`stage-area${zoom ? ' zoomed' : ''}`} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {slide && (urls[slide.id] ? <img src={urls[slide.id]} alt={`${prod.name}, slide ${si + 1}`} draggable={false} /> : <div className="vload">Loading slide…</div>)}
        <button className="tap left" onClick={prev} aria-label="Previous slide" disabled={pi === 0 && si === 0}><IoChevronBack size={28} /></button>
        <button className="tap right" onClick={next} aria-label="Next slide" disabled={isLast}><IoChevronForward size={28} /></button>
      </div>
      {/* Everything below floats over the slide: no header or footer bar takes space from it. */}
      <div className="vfloat tl">
        <button className="vbtn" onClick={onClose} aria-label="Close detailing"><IoClose size={20} /></button>
        <span className="vlabel" aria-live="polite">{prod?.name} · {si + 1}/{prod?.slides.length}</span>
      </div>
      <div className="vfloat tr">
        <button className="vbtn" onClick={() => setZoom((z) => !z)} aria-pressed={zoom} aria-label={zoom ? 'Fit slide to screen' : 'Enlarge slide'}>{zoom ? <IoContract size={18} /> : <IoExpand size={18} />}</button>
        <button className="vpill" onClick={() => onDone(seen)}>{isLast ? 'Done, check location' : 'Finish detailing'}</button>
      </div>
      <div className="vfloat bl">
        {menu && <button className="vscrim" aria-label="Close product list" onClick={() => setMenu(false)} />}
        {menu && (
          <div className="vmenu" role="menu" aria-label="Products">
            <div className="vmenu-head">Product {pi + 1} of {products.length}</div>
            {products.map((p, i) => (
              <button key={p.id} role="menuitemradio" aria-checked={i === pi} className={i === pi ? 'on' : seen.includes(p.id) ? 'seen' : ''} onClick={() => go(i, 0)}>
                <span className="vtick">{seen.includes(p.id) && <IoCheckmarkCircle size={16} />}</span>
                <span className="vname">{p.name}</span>
                <span className="vcount">{p.slides.length}</span>
              </button>
            ))}
          </div>
        )}
        <button className="vbtn" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu" aria-label="Switch product"><IoMenu size={20} /></button>
      </div>
      {prod && prod.slides.length > 1 && <div className="dots" aria-hidden>{prod.slides.map((s, i) => <i key={s.id} className={i === si ? 'on' : ''} />)}</div>}
    </div>,
    document.body,
  );
}

type NativeScreen = { setImmersive?: (o: { on: boolean }) => Promise<unknown> };
const nativeScreen = (): NativeScreen | undefined =>
  (window as unknown as { Capacitor?: { Plugins?: { DoseScreen?: NativeScreen } } }).Capacitor?.Plugins?.DoseScreen;
const isTouchDevice = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;

/** Hide the app's own bars, and on phones/tablets the browser and Android system bars. Returns the undo. */
function enterFullScreen() {
  document.body.classList.add('detailing-open');
  document.body.style.overflow = 'hidden';
  const native = nativeScreen();
  let wentFull = false;
  if (native?.setImmersive) native.setImmersive({ on: true }).catch(() => {});
  else if (isTouchDevice() && !document.fullscreenElement && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => { wentFull = true; }).catch(() => {});
  }
  return () => {
    document.body.classList.remove('detailing-open');
    document.body.style.overflow = '';
    if (native?.setImmersive) native.setImmersive({ on: false }).catch(() => {});
    else if (wentFull && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
}

// ---------- step: geofence check, then report ----------
function CheckStep({ kit, productIds, pickIds, onBackToDetail, onReset, onReported }: {
  kit: Kit; productIds: number[]; pickIds: number[]; onBackToDetail?: () => void; onReset: () => void; onReported: (r: { distanceM: number; time: string; queued?: boolean }) => void;
}) {
  const toast = useToast();
  const { me } = useAuth();
  const { fix, error, retry } = useFix(true);
  const [outcome, setOutcome] = useState('');
  const [give, setGive] = useState<Record<number, number>>({}); // samples, gifts and literature handed over
  const [busy, setBusy] = useState(false);
  const [serverMsg, setServerMsg] = useState('');
  const d = kit.doctor;
  const clinic = { lat: d.latitude!, lng: d.longitude! };
  const dist = fix ? Math.round(metres(fix, clinic)) : null;
  const inside = dist != null && dist <= kit.radiusM;
  const names = kit.products.filter((p) => productIds.includes(p.id)).map((p) => p.name);

  async function report() {
    if (!fix) return;
    setBusy(true); setServerMsg('');
    const when = new Date();
    const json = { doctorId: d.id, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, productIds,
      detailPick: pickIds.length ? pickIds : undefined, // remembered for this doctor's next call
      outcome: outcome.trim() || undefined, clientRef: crypto.randomUUID(),
      // When the call really happened, so a report sent later still lands on the right day and time.
      visitDate: istDate(when), visitTime: istTime(when).slice(0, 8),
      items: Object.entries(give).filter(([, q]) => q > 0).map(([itemId, qty]) => ({ itemId: Number(itemId), qty })) };
    try {
      const r = await api<{ distanceM: number; warnings?: string[] }>('/visits', { json, timeoutMs: 15000 });
      r.warnings?.forEach((w) => toast(w, true));
      onReported({ distanceM: r.distanceM, time: when.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) });
    } catch (e) {
      if (isOfflineError(e) && me) {
        // No coverage: keep the report on the phone. The location check above already passed; the server repeats it on upload.
        enqueue(me.user.id, { id: json.clientRef, path: '/visits', json, label: `Call report: ${d.name}`, doctorId: d.id });
        onReported({ distanceM: dist ?? 0, time: when.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }), queued: true });
      }
      else if (e instanceof ApiError && (e.code === 'OUT_OF_RANGE' || e.code === 'INSUFFICIENT_STOCK' || e.code === 'SAMPLE_LIMIT')) setServerMsg(e.message);
      else if (e instanceof ApiError && e.code === 'ALREADY_REPORTED') onReported({ distanceM: dist ?? 0, time: '' });
      else if (e instanceof ApiError && e.code === 'LOCATION_NOT_SET') onReset();
      else toast(errMsg(e), true);
    } finally { setBusy(false); }
  }
  async function resetPin() {
    if (!confirm(`Clear ${d.name}'s saved clinic location? You will set a new pin from where you stand. Only do this if the saved pin is wrong.`)) return;
    try { await api(`/doctors/${d.id}/location`, { method: 'DELETE' }); toast('Clinic location cleared'); onReset(); } catch (e) { toast(errMsg(e), true); }
  }

  return (
    <section className="panel pad visit-card check">
      <div className="check-grid">
        <Radar radiusM={kit.radiusM} clinic={clinic} fix={fix} />
        <div>
          <h2>Location check</h2>
          <GpsLine fix={fix} error={error} />
          {dist != null && (
            <p className={`distance ${inside ? 'in' : 'out'}`}>
              <strong>{dist} m</strong> from the clinic
              <span className={`tag ${inside ? 'approved' : 'rejected'}`}>{inside ? 'Inside' : 'Outside'} {kit.radiusM} m</span>
            </p>
          )}
          {dist != null && !inside && <p className="muted">Move within {kit.radiusM} m of the clinic (the green circle) to report this call.</p>}
          {serverMsg && <div className="banner warn" role="alert">{serverMsg}</div>}
          <p className="muted" style={{ fontSize: 13 }}>Detailed: {names.length ? names.join(', ') : 'nothing'}{onBackToDetail && <> · <button className="linklike" onClick={onBackToDetail}>back to slides</button></>}</p>
          {inside && (
            <label className="field" style={{ marginTop: 12 }}>
              <span className="lbl">Notes (optional)</span>
              <input className="input" value={outcome} maxLength={255} onChange={(e) => setOutcome(e.target.value)} placeholder="e.g. Will prescribe, samples given" />
            </label>
          )}
          {inside && !!kit.items?.length && (
            <fieldset className="give-items">
              <legend>Given in this call</legend>
              {kit.items.map((it) => (
                <label key={it.id} className="give-row">
                  <span>{it.name} <small className="muted">({it.kind}, {it.stock} in hand{it.yearlyLimit ? `; ${it.givenThisYear ?? 0} of ${it.yearlyLimit} given this year` : ''})</small>{it.yearlyLimit && (it.givenThisYear ?? 0) + (give[it.id] ?? 0) > it.yearlyLimit ? <small className="error-text"> Over the yearly limit</small> : null}</span>
                  <input className="input" type="number" min={0} max={it.stock} inputMode="numeric" value={give[it.id] ?? ''} placeholder="0" aria-label={`Quantity of ${it.name}`}
                    onChange={(e) => setGive((g) => ({ ...g, [it.id]: Math.max(0, Math.min(it.stock, Math.floor(Number(e.target.value) || 0))) }))} />
                </label>
              ))}
            </fieldset>
          )}
          <div className="visit-actions">
            <button className="btn primary big" disabled={!inside || busy} onClick={report}>{busy ? 'Reporting…' : 'Submit report'}</button>
            <button className="btn" onClick={() => { setServerMsg(''); retry(); }}><IoRefresh /> Check again</button>
          </div>
          {dist != null && !inside && (
            <p className="muted" style={{ fontSize: 13 }}>Standing at the clinic but shown far away? The saved pin may be wrong. <button className="linklike" onClick={resetPin}>Reset clinic location</button></p>
          )}
        </div>
      </div>
    </section>
  );
}

/** Clinic at the centre, the allowed radius as a circle, you as a dot (clamped to the edge when far). */
export function Radar({ radiusM, clinic, fix }: { radiusM: number; clinic: { lat: number; lng: number }; fix: Fix | null }) {
  const S = 240, C = S / 2, R = 62; // radius ring drawn at 62 px
  let you: { x: number; y: number; far: boolean; halo: number } | null = null;
  if (fix) {
    const dy = (fix.lat - clinic.lat) * 111320;
    const dx = (fix.lng - clinic.lng) * 111320 * Math.cos((clinic.lat * Math.PI) / 180);
    const px = R / radiusM; // pixels per metre
    let x = dx * px, y = -dy * px;
    const len = Math.hypot(x, y), max = C - 14;
    const far = len > max;
    if (far) { x = (x / len) * max; y = (y / len) * max; }
    you = { x: C + x, y: C + y, far, halo: Math.min(max, fix.accuracy * px) };
  }
  const inside = fix ? metres(fix, clinic) <= radiusM : false;
  return (
    <svg className="radar" viewBox={`0 0 ${S} ${S}`} role="img" aria-label={fix ? `You are ${Math.round(metres(fix, clinic))} metres from the clinic` : 'Waiting for your location'}>
      <circle cx={C} cy={C} r={C - 2} className="r-bg" />
      <circle cx={C} cy={C} r={R * 2} className="r-grid" />
      <circle cx={C} cy={C} r={R} className={`r-fence${inside ? ' in' : ''}`} />
      <text x={C} y={C - R - 6} className="r-label">{radiusM} m</text>
      <g transform={`translate(${C} ${C})`}><path d="M0,-14 C6,-14 9,-9 9,-5 C9,2 0,10 0,10 C0,10 -9,2 -9,-5 C-9,-9 -6,-14 0,-14Z" className="r-pin" /><circle cy={-5} r={3} fill="#fff" /></g>
      {you && <>
        {!you.far && <circle cx={you.x} cy={you.y} r={Math.max(6, you.halo)} className="r-halo" />}
        <circle cx={you.x} cy={you.y} r={7} className={`r-you${inside ? ' in' : ''}`} />
        {you.far && <text x={you.x} y={you.y + (you.y > C ? -12 : 20)} className="r-label">far</text>}
      </>}
    </svg>
  );
}

// ---------- step: done ----------
function DoneStep({ kit, result, onNext }: { kit: Kit; result: { distanceM: number; time: string; queued?: boolean } | null; onNext: (doctorId: number) => void }) {
  const [next, setNext] = useState<number | null>(null);
  const [nextName, setNextName] = useState('');
  useEffect(() => {
    api<Day>('/field/day').then((day) => { const n = day.planned.find((p) => !p.reported && p.doctorId !== kit.doctor.id); if (n) { setNext(n.doctorId); setNextName(n.name); } }).catch(() => {});
  }, [kit.doctor.id]);
  const time = result?.time || kit.reportedToday?.time?.slice(0, 5) || '';
  return (
    <section className="panel pad visit-card done">
      <IoCheckmarkCircle size={54} color="var(--teal)" />
      <h2>{kit.doctor.name} reported{time ? ` at ${time}` : ''}</h2>
      <p className="muted">{result?.queued ? 'No network right now. The report is saved on this phone and will upload by itself when you are back online.' : result ? `Reported ${result.distanceM} m from the clinic.` : 'This call is already in today’s report.'}</p>
      <div className="visit-actions" style={{ justifyContent: 'center' }}>
        {next && <button className="btn primary big" onClick={() => onNext(next)}>Next: {nextName}</button>}
        <Link className="btn" to="/day">Back to my day</Link>
      </div>
    </section>
  );
}

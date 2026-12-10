// "Download the Android app" links. The APK is served by the API from the server's downloads folder (routes/appDownload.js);
// when none is there, or when DOSE is already running inside the Android app, nothing is shown.
import { useEffect, useState } from 'react';
import { IoLogoAndroid } from 'react-icons/io5';

export type AndroidApp = { available: true; versionName: string | null; sizeBytes: number; updatedAt: string; url: string };

const inApp = () => !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MB`;
export const androidLabel = (a: AndroidApp) => [a.versionName && `Version ${a.versionName}`, mb(a.sizeBytes)].filter(Boolean).join(' · ');

let pending: Promise<AndroidApp | null> | null = null;
function load(): Promise<AndroidApp | null> {
  pending ??= fetch('/api/app/android')
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => (d?.available ? (d as AndroidApp) : null))
    .catch(() => { pending = null; return null; });
  return pending;
}

export function useAndroidApp() {
  const [app, setApp] = useState<AndroidApp | null>(null);
  useEffect(() => {
    if (inApp()) return;
    let live = true;
    load().then((a) => { if (live) setApp(a); });
    return () => { live = false; };
  }, []);
  return app;
}

/** Landing page: a button under the hero's call to action. */
export function AndroidAppButton() {
  const app = useAndroidApp();
  if (!app) return null;
  return (
    <a href={app.url} download className="mk-btn mk-btn-ghost mk-btn-lg mk-android" title={`Android 6 or later · ${androidLabel(app)}`}>
      <IoLogoAndroid aria-hidden /> Download Android app <small>{androidLabel(app)}</small>
    </a>
  );
}

/** Signed-in Home: a card for people on a phone browser or computer. */
export function AndroidAppCard() {
  const app = useAndroidApp();
  if (!app) return null;
  return (
    <section className="panel pad home-card">
      <header><h2>DOSE for Android</h2><span className="muted num">{androidLabel(app)}</span></header>
      <p className="muted">Install the app for full-screen detailing, location and camera on your Android phone. Your phone may ask you to allow installs from your browser the first time.</p>
      <div className="card-actions"><a href={app.url} download className="btn primary"><IoLogoAndroid aria-hidden /> Download Android app</a></div>
    </section>
  );
}

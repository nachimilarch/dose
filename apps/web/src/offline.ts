import { useEffect, useState } from 'react';
import { api, ApiError, tokenStore } from './api';

/**
 * Offline call reports. When the network is gone, a report is saved on the phone and uploaded later.
 * Every queued request carries a client reference, so a retry can never create a duplicate on the server.
 */
export type Queued = { id: string; userId: number; path: string; json: Record<string, unknown>; label: string; doctorId?: number; chemistId?: number; at: string; error?: string };

const KEY = 'dose.queue.v1';
const listeners = new Set<() => void>();
const read = (): Queued[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const write = (q: Queued[]) => { try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* storage full: the report stays on screen only */ } listeners.forEach((f) => f()); };

export const isOfflineError = (e: unknown) => e instanceof ApiError && e.status === 0;
export const istDate = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const istTime = (d = new Date()) => d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false });

export const queueFor = (userId: number) => read().filter((q) => q.userId === userId);

/** Saves a request for later. `json.clientRef` is required: it is what keeps a retry from duplicating the report. */
export function enqueue(userId: number, item: Omit<Queued, 'userId' | 'at' | 'error'>) {
  const q = read();
  if (!q.some((x) => x.id === item.id && x.userId === userId)) q.push({ ...item, userId, at: new Date().toISOString() });
  write(q);
}
export function discard(id: string, userId: number) { write(read().filter((x) => !(x.id === id && x.userId === userId))); }

let flushing = false;
/** Uploads what is waiting, oldest first. Stops at the first sign that the network is still down. Returns how many were sent. */
export async function flushQueue(userId: number): Promise<number> {
  if (flushing || !tokenStore.get()) return 0;
  flushing = true; let sent = 0;
  try {
    for (const item of queueFor(userId)) {
      if (item.error) continue; // needs a person: they can see why and discard it
      try {
        await api(item.path, { json: item.json, timeoutMs: 30000 });
        discard(item.id, userId); sent++;
      } catch (e) {
        if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 401) break; // try again later
        if (e.code === 'ALREADY_REPORTED') { discard(item.id, userId); continue; }
        write(read().map((x) => (x.id === item.id && x.userId === userId ? { ...x, error: e.message } : x)));
      }
    }
  } finally { flushing = false; }
  return sent;
}

/** Re-renders when the queue changes (this tab, or another one). */
export function useQueue(userId: number | undefined) {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) f(); };
    window.addEventListener('storage', onStorage);
    return () => { listeners.delete(f); window.removeEventListener('storage', onStorage); };
  }, []);
  return userId ? queueFor(userId) : [];
}

/** Warm the phone for a day without coverage: the visit kits of today's planned doctors, and their detailing slides. */
export async function prefetchDay(doctorIds: number[]) {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  if (!navigator.onLine || nav.connection?.saveData || !('caches' in window)) return;
  const slides = new Map<number, string>();
  for (const id of doctorIds.slice(0, 40)) {
    try {
      const kit = await api<{ products: { slides: { id: number; url: string }[] }[] }>(`/doctors/${id}/visit-kit`);
      kit.products.forEach((p) => p.slides.forEach((s) => slides.set(s.id, s.url)));
    } catch { /* offline or not allowed: skip */ }
  }
  const cache = await caches.open(SLIDE_CACHE);
  const todo = [...slides.values()];
  const worker = async () => {
    for (let u = todo.pop(); u; u = todo.pop()) {
      if (await cache.match(u)) continue;
      try { const r = await fetch(u, { headers: { Authorization: `Bearer ${tokenStore.get()}` } }); if (r.ok) await cache.put(u, r); } catch { return; }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}
export const SLIDE_CACHE = 'dose-slides-v1';
export async function clearSlideCache() { try { await caches.delete(SLIDE_CACHE); } catch { /* none */ } }

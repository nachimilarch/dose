export class ApiError extends Error {
  /** `data` is the server's JSON body: some errors carry a machine-readable `code` and extra fields. */
  constructor(message: string, public status: number, public data: any = null) { super(message); }
  get code(): string | undefined { return this.data?.code; }
}

const TOKEN_KEY = 'cipher.token';
export const tokenStore = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set: (t: string) => { try { localStorage.setItem(TOKEN_KEY, t); } catch { /* storage unavailable */ } },
  clear: () => { try { localStorage.removeItem(TOKEN_KEY); clearReadCache(); } catch { /* storage unavailable */ } },
};

// Offline reading: the screens a rep needs in the field are remembered after each successful load,
// and shown from memory when the network is gone. (Reports made offline are queued: see offline.ts.)
const CACHE_PREFIX = 'dose.cache.';
const CACHEABLE = [/^\/field\/day(\?|$)/, /^\/doctors\/\d+\/visit-kit$/, /^\/doctors\?mine=1$/, /^\/chemists\/mine$/, /^\/chemists\/\d+\/call-kit$/, /^\/items\/stock$/, /^\/auth\/me$/, /^\/public\/branding\//];
const cacheable = (path: string) => CACHEABLE.some((r) => r.test(path));
export function clearReadCache() {
  try { Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX)).forEach((k) => localStorage.removeItem(k)); } catch { /* storage unavailable */ }
}
const remember = (path: string, data: unknown) => { try { localStorage.setItem(CACHE_PREFIX + path, JSON.stringify(data)); } catch { /* full or unavailable */ } };
const recall = (path: string) => { try { const v = localStorage.getItem(CACHE_PREFIX + path); return v ? JSON.parse(v) : undefined; } catch { return undefined; } };

/** Ends the session on the server as well, so the token is useless if someone copied it. Works offline too: the copy here is always removed. */
export function endSession() {
  const token = tokenStore.get();
  if (token) void fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true }).catch(() => {});
  tokenStore.clear();
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

export async function api<T = any>(path: string, opts: { method?: string; json?: unknown; form?: FormData; timeoutMs?: number } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  if (opts.form) body = opts.form;
  let res: Response;
  try {
    // A weak signal can leave a request hanging for minutes: callers that can queue the work give it a deadline and treat a timeout as offline.
    res = await fetch(`/api${path}`, { method: opts.method || (body ? 'POST' : 'GET'), headers, body, signal: opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined });
  } catch {
    const method = (opts.method || (body ? 'POST' : 'GET')).toUpperCase();
    if (method === 'GET' && cacheable(path)) { const old = recall(path); if (old !== undefined) return old as T; }
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (res.ok && (opts.method || 'GET').toUpperCase() === 'GET' && !body && cacheable(path)) remember(path, data);
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

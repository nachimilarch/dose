import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { api, endSession, tokenStore, setUnauthorizedHandler } from './api';
import { applyBrand, DEFAULT_BRAND, type Brand } from './brand';
import { clearSlideCache } from './offline';

export type Me = { user: { id: number; username: string; full_name: string; role: 'admin' | 'L3' | 'L2' | 'L1' }; company: { id: number; slug: string; name: string }; email: string | null; emailVerified: boolean | null; impersonating?: string | null; addons: Addon[]; setupPending?: boolean; twoFactor?: { enabled: boolean; mustSetUp: boolean } };
export type Addon = 'billing' | 'payslips' | 'insights';

type Ctx = {
  me: Me | null;
  brand: Brand;
  loading: boolean;
  signIn: (token: string) => Promise<void>;
  signOut: () => void;
  refreshBrand: () => Promise<void>;
  reload: () => Promise<void>;
};
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);

export const fetchBrand = (slug: string) => api<Brand>(`/public/branding/${encodeURIComponent(slug)}`);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [brand, setBrand] = useState<Brand>(DEFAULT_BRAND);
  // Without a saved token there is nothing to load: render at once, so prerendered public pages never blank out.
  const [loading, setLoading] = useState(() => !!tokenStore.get());

  const signOut = useCallback(() => {
    endSession();
    clearSlideCache();
    setMe(null);
    setBrand(DEFAULT_BRAND);
    applyBrand(DEFAULT_BRAND);
  }, []);

  const load = useCallback(async () => {
    const m = await api<Me>('/auth/me');
    const b = await fetchBrand(m.company.slug);
    applyBrand(b);
    setBrand(b);
    setMe(m);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(signOut);
    if (!tokenStore.get()) { setLoading(false); return; }
    load().catch(signOut).finally(() => setLoading(false));
  }, [load, signOut]);

  const signIn = useCallback(async (token: string) => { tokenStore.set(token); await load(); }, [load]);
  const refreshBrand = useCallback(async () => { if (me) { const b = await fetchBrand(me.company.slug); applyBrand(b); setBrand(b); } }, [me]);

  return <AuthCtx.Provider value={{ me, brand, loading, signIn, signOut, refreshBrand, reload: load }}>{children}</AuthCtx.Provider>;
}

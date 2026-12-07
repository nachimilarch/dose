import { DoseLogo } from './DoseLogo';
import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';

type Toast = { id: number; text: string; bad?: boolean };
const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, bad?: boolean) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { id, text, bad }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), bad ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast${t.bad ? ' bad' : ''}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header><h2>{title}</h2><button className="btn quiet" onClick={onClose} aria-label="Close">Close</button></header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  // The label wraps its control so clicking the text focuses the input and screen readers announce it.
  return <div className="field"><label><span className="lbl">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label></div>;
}

export const CompanyMark = ({ name, logoUrl }: { name: string; logoUrl: string | null }) =>
  logoUrl ? <img src={logoUrl} alt="" /> : name.trim() === 'DOSE' ? <DoseLogo variant="mark" tone="onLight" title={null} /> : <>{name.trim().charAt(0).toUpperCase()}</>;

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IoReturnDownBackOutline, IoSearch } from 'react-icons/io5';
import type { NavItem } from '../nav';

/** Jump to any page you can see (Ctrl/Cmd + K), like Cipher2.0's command palette. */
export function Palette({ items, onClose }: { items: NavItem[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [cur, setCur] = useState(0);
  const nav = useNavigate();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const found = useMemo(() => {
    const n = q.trim().toLowerCase();
    return items.filter((i) => !n || i.label.toLowerCase().includes(n)).slice(0, 9);
  }, [items, q]);
  const go = (i?: NavItem) => { if (i) { onClose(); nav(i.to); } };
  return (
    <div className="scrim top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search pages">
        <div className="palette-in">
          <IoSearch size={20} color="var(--brand)" />
          <input ref={ref} value={q} placeholder="Search pages" aria-label="Search pages"
            onChange={(e) => { setQ(e.target.value); setCur(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setCur((c) => Math.min(c + 1, found.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setCur((c) => Math.max(c - 1, 0)); }
              else if (e.key === 'Enter') go(found[cur]);
              else if (e.key === 'Escape') onClose();
            }} />
          <kbd>esc</kbd>
        </div>
        <div className="palette-list">
          {!found.length && <p className="muted" style={{ padding: 24, textAlign: 'center' }}>Nothing matches that.</p>}
          {found.map((i, n) => (
            <button key={i.id} className={n === cur ? 'on' : ''} onMouseEnter={() => setCur(n)} onClick={() => go(i)}>
              <span className="ico"><i.icon size={17} /></span><span className="t">{i.label}</span>{n === cur && <IoReturnDownBackOutline size={16} />}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

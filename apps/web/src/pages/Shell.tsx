import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { IoChevronForward, IoEllipsisHorizontal, IoLockClosed, IoLogOutOutline, IoNotificationsOutline, IoSearch } from 'react-icons/io5';
import { visibleNav, type NavItem, type Role } from '../nav';
import { useLocationTracking } from '../components/ClockIn';
import { SyncBanner } from '../components/SyncBanner';
import { LocationNotice } from '../components/LocationNotice';
import { Palette } from '../components/Palette';
import { useCardTables } from '../hooks-tables';
import { api } from '../api';
import { errMsg, useToast } from '../components/ui';
import { useAuth } from '../auth';
import { CompanyMark } from '../components/ui';
import { PoweredBy } from '../components/DoseLogo';

export function Shell() {
  const { me, brand, signOut } = useAuth();
  const toast = useToast();
  const [writable, setWritable] = useState(true);
  const [unread, setUnread] = useState(0);
  const [clockedIn, setClockedIn] = useState(false);
  useCardTables();
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const loc = useLocation();
  useEffect(() => { setMore(false); }, [loc.pathname]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  useEffect(() => { if (me) api<{ writable: boolean }>('/summary').then((s) => setWritable(s.writable)).catch(() => {}); }, [me, loc.pathname]);
  useEffect(() => { if (me) api<{ unread: number }>('/notifications?unread=1').then((n) => setUnread(n.unread)).catch(() => {}); }, [me, loc.pathname]);
  useEffect(() => { if (me) api<{ clock_in_at: string | null; clock_out_at: string | null } | null>('/attendance/today').then((a) => setClockedIn(!!a?.clock_in_at && !a.clock_out_at)).catch(() => {}); }, [me, loc.pathname]);
  useLocationTracking(clockedIn);
  if (!me) return null;
  const role = me.user.role as Role;
  const groups = visibleNav(role, me.addons ?? []);
  const flat: NavItem[] = groups.flatMap((g) => g.items);
  const initials = (me.user.full_name || '?').replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  const badge = (id: string) => (id === 'notifications' && unread > 0 ? <span className="count">{unread}</span> : null);
  const here = (() => {
    for (const g of groups) for (const item of g.items) {
      if (item.end ? loc.pathname === item.to : loc.pathname === item.to || loc.pathname.startsWith(item.to + '/')) return { item, group: g.group };
    }
    return null;
  })();
  const phone = ['overview', 'day', 'visits', 'notifications'].map((id) => flat.find((f) => f.id === id)).filter(Boolean) as NavItem[];
  return (
    <div className="shell">
      <aside className="rail">
        <div className="org">
          <div className="mark"><CompanyMark name={brand.name} logoUrl={brand.logoUrl} /></div>
          <div><strong>{brand.name}</strong><small><PoweredBy /></small></div>
        </div>
        <nav aria-label="Main">
          {groups.map((g, gi) => (
            <div className="navblock" key={g.group || gi}>
              {g.group && <div className="navgroup">{g.group}</div>}
              {g.items.map((i) => (
                <NavLink key={i.id} to={i.to} end={i.end}>{({ isActive }) => <><NavIcon item={i} on={isActive} size={17} /><span className="lbl">{i.label}</span>{badge(i.id)}{i.locked && <IoLockClosed className="nav-lock" aria-label="Growth plan" />}</>}</NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="who">
          <NavLink to="/account" className="avatar" aria-label="Account">{initials}</NavLink>
          <div className="nm"><strong>{me.user.full_name}</strong><small>{{ admin: 'Administrator', L3: 'Regional manager', L2: 'Area manager', L1: 'Field executive' }[role]}</small></div>
          <button onClick={signOut} aria-label="Sign out" title="Sign out"><IoLogOutOutline size={19} /></button>
        </div>
      </aside>
      <div className="col">
        <header className="topbar">
          <div className="topmark"><CompanyMark name={brand.name} logoUrl={brand.logoUrl} /></div>
          {here && <div className="crumb"><NavIcon item={here.item} on size={16} /><span>{here.group && <small>{here.group}</small>}<strong>{here.item.label}</strong></span></div>}
          <button className="search" onClick={() => setPalette(true)} aria-label="Search pages"><IoSearch size={17} /><span>Search pages</span><kbd>Ctrl K</kbd></button>
          <NavLink to="/notifications" className="bell" aria-label="Notifications"><IoNotificationsOutline size={20} />{unread > 0 && <span className="dot" />}</NavLink>
        </header>
      <main className="main">
        <SyncBanner />
        {me.impersonating && (
          <div className="banner warn" role="status">
            Support access: you are signed in to {me.company.name} as an administrator on behalf of {me.impersonating}. Everything you do is on their live data.{' '}
            <button className="linklike" onClick={() => { signOut(); window.location.assign('/platform'); }}>Leave</button>
          </div>
        )}
        {me.setupPending && (
          <div className="banner" role="status">
            Your 30-day free trial starts when setup is finished. <Link to="/setup">Continue setup</Link>
          </div>
        )}
        {!writable && (
          <div className="banner warn" role="alert">
            Your subscription is inactive, so changes are paused. Your data is safe and you can still view everything.{' '}
            {role === 'admin' ? <Link to="/billing">Renew in Billing</Link> : 'Ask your administrator to renew.'}
          </div>
        )}
        {role === 'admin' && !me.impersonating && me.twoFactor && !me.twoFactor.enabled && loc.pathname !== '/account' && (
          <div className="banner" role="status">
            Your account can see everyone’s data. Protect it with two-step sign-in. <Link to="/account">Set it up</Link>
          </div>
        )}
        {me.emailVerified === false && (
          <div className="banner" role="status">
            Please verify your email address ({me.email}).{' '}
            <button className="linklike" onClick={() => api<{ message: string }>('/auth/resend-verification', { method: 'POST' }).then((r) => toast(r.message)).catch((e) => toast(errMsg(e), true))}>Resend the email</button>
          </div>
        )}
        {!me.impersonating && <LocationNotice />}
        <Outlet />
      </main>
      <nav className="phonebar" aria-label="Quick">
        {phone.map((i) => <NavLink key={i.id} to={i.to} end={i.end} className={`t-${i.tone}`}>{({ isActive }) => <><span className="pill">{isActive && i.iconOn ? <i.iconOn size={20} /> : <i.icon size={20} />}</span><span>{i.short ?? i.label.split(' ')[0]}</span>{i.id === 'notifications' && unread > 0 && <span className="pdot" />}</>}</NavLink>)}
        <button onClick={() => setMore(true)} className={more ? 'on' : ''}><span className="pill"><IoEllipsisHorizontal size={20} /></span><span>More</span></button>
      </nav>
      </div>
      {palette && <Palette items={flat} onClose={() => setPalette(false)} />}
      {more && (
        <div className="scrim sheet" onMouseDown={(e) => e.target === e.currentTarget && setMore(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="All sections">
            <header><h2>All sections</h2><button className="btn quiet" onClick={() => setMore(false)}>Close</button></header>
            <div className="body">
              {groups.filter((g) => g.group).map((g) => (
                <div key={g.group} className="moregroup"><div className="th">{g.group}</div>
                  {g.items.map((i) => <NavLink key={i.id} to={i.to} end={i.end}><NavIcon item={i} on size={18} /><span className="t">{i.label}</span>{i.locked && <IoLockClosed className="nav-lock" aria-label="Growth plan" />}<IoChevronForward size={16} /></NavLink>)}
                </div>
              ))}
              <NavLink to="/account" className="btn" style={{ width: '100%', justifyContent: 'center' }}>Account</NavLink>
              <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} onClick={signOut}>Sign out</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Nav icon in a small colour tile; the filled icon when the item is active. */
function NavIcon({ item, on, size }: { item: NavItem; on: boolean; size: number }) {
  const Icon = on && item.iconOn ? item.iconOn : item.icon;
  return <span className={`ico tile t-${item.tone ?? 'indigo'}`} aria-hidden><Icon size={size} /></span>;
}

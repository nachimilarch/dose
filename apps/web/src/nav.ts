import type { IconType } from 'react-icons';
import { IoGiftOutline, IoPieChartOutline, IoBagHandleOutline, IoShieldCheckmarkOutline, IoTodayOutline, IoGridOutline, IoNotificationsOutline, IoCalendarOutline, IoLocationOutline, IoClipboardOutline, IoMegaphoneOutline, IoTimeOutline, IoBuildOutline, IoWalletOutline, IoTrendingUpOutline, IoStorefrontOutline, IoMapOutline, IoBarChartOutline, IoReceiptOutline, IoCashOutline, IoCubeOutline, IoPeopleOutline, IoStatsChartOutline, IoMedkitOutline, IoFlaskOutline, IoAlbumsOutline, IoSunnyOutline, IoPeopleCircleOutline, IoDocumentTextOutline, IoBriefcaseOutline, IoSwapHorizontalOutline, IoSparklesOutline, IoCardOutline, IoSettingsOutline, IoFingerPrintOutline,
  IoGift, IoPieChart, IoBagHandle, IoShieldCheckmark, IoToday, IoGrid, IoNotifications, IoCalendar, IoLocation, IoClipboard, IoMegaphone, IoTime, IoBuild, IoWallet, IoTrendingUp, IoStorefront, IoMap, IoBarChart, IoReceipt, IoCash, IoCube, IoPeople, IoStatsChart, IoMedkit, IoFlask, IoAlbums, IoSunny, IoPeopleCircle, IoDocumentText, IoBriefcase, IoSwapHorizontal, IoSparkles, IoCard, IoSettings, IoFingerPrint } from 'react-icons/io5';

export type Role = 'admin' | 'L3' | 'L2' | 'L1';
export type Addon = 'billing' | 'payslips' | 'insights';
// `addon`: only shown when the company has it (the Billing add-on's pages). `plan`: shown with a lock when the plan lacks it.
export type Tone = 'indigo' | 'magenta' | 'teal' | 'yellow' | 'violet' | 'coral';
// iconOn: the filled icon shown when the item is active. tone: the colour of its icon tile (defaults to the group's).
export type NavItem = { id: string; label: string; to: string; icon: IconType; iconOn?: IconType; tone?: Tone; end?: boolean; roles?: Role[]; addon?: Addon; plan?: Addon; locked?: boolean; short?: string };
export type NavGroup = { group?: string; tone?: Tone; items: NavItem[] };

const MGR: Role[] = ['admin', 'L3', 'L2'];
const ADMIN: Role[] = ['admin'];

// One list drives the sidebar, the phone "More" sheet and the search palette (same idea as Cipher2.0's nav.js).
export const NAV: NavGroup[] = [
  { tone: 'indigo', items: [
    { id: 'overview', label: 'Home', to: '/', icon: IoGridOutline, iconOn: IoGrid, end: true },
    { id: 'notifications', label: 'Notifications', to: '/notifications', icon: IoNotificationsOutline, iconOn: IoNotifications, tone: 'magenta' },
  ] },
  { group: 'Field work', tone: 'teal', items: [
    { id: 'day', label: 'My day', short: 'My day', to: '/day', icon: IoTodayOutline, iconOn: IoToday },
    { id: 'planning', label: 'Planning', to: '/planning', icon: IoCalendarOutline, iconOn: IoCalendar },
    { id: 'visits', label: 'Call reports', short: 'Reports', to: '/visits', icon: IoLocationOutline, iconOn: IoLocation },
    { id: 'compliance', label: 'Compliance', to: '/compliance', icon: IoShieldCheckmarkOutline, iconOn: IoShieldCheckmark, plan: 'insights' },
    { id: 'chemist-calls', label: 'Chemist calls', short: 'Chemists', to: '/chemist-calls', icon: IoBagHandleOutline, iconOn: IoBagHandle },
    { id: 'items', label: 'Samples & gifts', short: 'Samples', to: '/items', icon: IoGiftOutline, iconOn: IoGift },
    { id: 'coverage', label: 'Coverage', to: '/coverage', icon: IoPieChartOutline, iconOn: IoPieChart, plan: 'insights' },
    { id: 'rollup', label: 'Roll-up', to: '/rollup', icon: IoStatsChartOutline, iconOn: IoStatsChart, roles: MGR, plan: 'insights' },
    { id: 'rcpa', label: 'RCPA', to: '/rcpa', icon: IoClipboardOutline, iconOn: IoClipboard, plan: 'insights' },
    { id: 'campaigns', label: 'Campaigns', to: '/campaigns', icon: IoMegaphoneOutline, iconOn: IoMegaphone, plan: 'insights' },
    { id: 'attendance', label: 'Attendance', to: '/attendance', icon: IoTimeOutline, iconOn: IoTime },
    { id: 'corrections', label: 'Corrections', to: '/corrections', icon: IoBuildOutline, iconOn: IoBuild },
    { id: 'claims', label: 'Expenses & leave', to: '/claims', icon: IoWalletOutline, iconOn: IoWallet },
    { id: 'targets', label: 'Targets', to: '/targets', icon: IoTrendingUpOutline, iconOn: IoTrendingUp, plan: 'insights' },
    { id: 'secondary', label: 'Secondary sales', to: '/secondary', icon: IoStorefrontOutline, iconOn: IoStorefront, plan: 'insights' },
    { id: 'map', label: 'Live map', to: '/map', icon: IoMapOutline, iconOn: IoMap, roles: MGR, plan: 'insights' },
    { id: 'reports', label: 'Reports', to: '/reports', icon: IoBarChartOutline, iconOn: IoBarChart, roles: MGR, plan: 'insights' },
  ] },
  { group: 'Sales & stock', tone: 'yellow', items: [
    { id: 'invoices', label: 'Invoices', to: '/invoices', icon: IoReceiptOutline, iconOn: IoReceipt, roles: MGR, addon: 'billing' },
    { id: 'payments', label: 'Payments', to: '/payments', icon: IoCashOutline, iconOn: IoCash, addon: 'billing' },
    { id: 'stock', label: 'Stock', to: '/stock', icon: IoCubeOutline, iconOn: IoCube, roles: MGR, addon: 'billing' },
    { id: 'parties', label: 'Customers & vendors', to: '/parties', icon: IoPeopleOutline, iconOn: IoPeople, roles: MGR, addon: 'billing' },
    { id: 'sales-reports', label: 'Sales reports', to: '/sales-reports', icon: IoStatsChartOutline, iconOn: IoStatsChart, roles: MGR, addon: 'billing' },
  ] },
  { group: 'Masters', tone: 'violet', items: [
    { id: 'doctors', label: 'Doctors', to: '/doctors', icon: IoMedkitOutline, iconOn: IoMedkit },
    { id: 'chemists', label: 'Chemists', to: '/chemists', icon: IoFlaskOutline, iconOn: IoFlask },
    { id: 'products', label: 'Products', to: '/products', icon: IoAlbumsOutline, iconOn: IoAlbums },
    { id: 'holidays', label: 'Holidays', to: '/holidays', icon: IoSunnyOutline, iconOn: IoSunny },
  ] },
  { group: 'People', tone: 'coral', items: [
    { id: 'team', label: 'Team', to: '/team', icon: IoPeopleCircleOutline, iconOn: IoPeopleCircle, roles: MGR },
    { id: 'payslips', label: 'My payslips', to: '/payslips', icon: IoDocumentTextOutline, iconOn: IoDocumentText, plan: 'payslips' },
    { id: 'hr', label: 'HR & payroll', to: '/hr', icon: IoBriefcaseOutline, iconOn: IoBriefcase, roles: ADMIN, plan: 'payslips' },
    { id: 'handover', label: 'Handover', to: '/handover', icon: IoSwapHorizontalOutline, iconOn: IoSwapHorizontal, roles: ADMIN },
    { id: 'assistant', label: 'Assistant', to: '/assistant', icon: IoSparklesOutline, iconOn: IoSparkles, plan: 'insights' },
  ] },
  { group: 'Company', tone: 'indigo', items: [
    { id: 'billing', label: 'Billing', to: '/billing', icon: IoCardOutline, iconOn: IoCard, roles: ADMIN },
    { id: 'settings', label: 'Company settings', to: '/settings', icon: IoSettingsOutline, iconOn: IoSettings, roles: ADMIN },
    { id: 'privacy', label: 'Privacy & data', to: '/privacy-tools', icon: IoFingerPrintOutline, iconOn: IoFingerPrint, roles: ADMIN },
  ] },
];

// every item carries its tone, so the phone bar and search palette can use it too
// round-robin through the palette inside each group so neighbouring icons differ
const CYCLE: Tone[] = ['teal', 'violet', 'magenta', 'yellow', 'indigo', 'coral'];
for (const g of NAV) {
  const start = CYCLE.indexOf(g.tone ?? 'indigo');
  g.items.forEach((i, n) => { i.tone ??= CYCLE[(start + n) % CYCLE.length]; });
}

export const visibleNav = (role: Role, addons: readonly string[] = []): NavGroup[] =>
  NAV.map((g) => ({ ...g, items: g.items
    .filter((i) => (!i.roles || i.roles.includes(role)) && (!i.addon || addons.includes(i.addon)))
    .map((i) => (i.plan && !addons.includes(i.plan) ? { ...i, locked: true } : i)) })).filter((g) => g.items.length);

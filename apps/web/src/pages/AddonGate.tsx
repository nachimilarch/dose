import { Link } from 'react-router-dom';
import { useAuth, type Addon } from '../auth';

const INFO: Record<Addon, { name: string; what: string; kind: 'growth' | 'addon' }> = {
  insights: { name: 'This', kind: 'growth', what: 'Growth adds RCPA, campaigns, targets and secondary sales, reports and the live map, compliance grades, Excel and CSV imports and the AI assistant.' },
  payslips: { name: 'Payslips', kind: 'addon', what: 'Salary set-up, monthly payslips from attendance with allowances and deductions, issued to each person’s app. ₹99 per user per month on Starter and Growth, included in Enterprise.' },
  billing: { name: 'Billing', kind: 'addon', what: 'GST invoices, purchases, stock and batches, customer payments, outstanding and sales reports. ₹99 per user per month on Starter and Growth, included in Enterprise.' },
};

/** Pages outside the company's plan: an upgrade prompt instead of the page. `feature` names the page (e.g. "RCPA"). */
export function NeedsAddon({ code, feature, children }: { code: Addon; feature?: string; children: JSX.Element }) {
  const { me } = useAuth();
  if (me?.addons?.includes(code)) return children;
  const a = INFO[code];
  const name = feature ?? a.name;
  const title = a.kind === 'growth' ? `${name} is part of the Growth plan` : `${name} is an add-on`;
  const action = a.kind === 'growth' ? 'Upgrade to Growth' : `Add ${a.name}`;
  return (
    <section className="panel">
      <div className="empty upgrade-gate">
        <h2>{title}</h2>
        <p className="muted" style={{ maxWidth: 480, margin: '6px auto 0' }}>{a.what}</p>
        {me?.user.role === 'admin'
          ? <Link className="btn primary" to="/billing">{action}</Link>
          : <p className="muted" style={{ marginTop: 14 }}>Ask your company admin to {a.kind === 'growth' ? 'upgrade to Growth' : `add ${a.name}`} in Billing.</p>}
      </div>
    </section>
  );
}

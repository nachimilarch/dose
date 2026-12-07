import { Link } from 'react-router-dom';
import { useAuth, type Addon } from '../auth';

const INFO: Record<Addon, { name: string; what: string; growth: boolean }> = {
  payslips: { name: 'Payslips', growth: true, what: 'Salary set-up, monthly payslips from attendance with allowances and deductions, issued to each person’s app.' },
  insights: { name: 'Advanced dashboards', growth: true, what: 'Compliance and doctor coverage, live map and routes, targets against achievement and secondary sales, for every team.' },
  billing: { name: 'Billing', growth: false, what: 'GST invoicing, stock and customer payments are no longer offered to new companies.' },
};

/** Pages outside the company's plan: an upgrade prompt instead of the page. */
export function NeedsAddon({ code, children }: { code: Addon; children: JSX.Element }) {
  const { me } = useAuth();
  if (me?.addons?.includes(code)) return children;
  const a = INFO[code];
  return (
    <section className="panel">
      <div className="empty upgrade-gate">
        <h2>{a.growth ? `${a.name} are part of the Growth plan` : `${a.name} is not part of your plan`}</h2>
        <p className="muted" style={{ maxWidth: 480, margin: '6px auto 0' }}>{a.what}</p>
        {a.growth && (me?.user.role === 'admin'
          ? <Link className="btn primary" to="/billing">Upgrade to Growth</Link>
          : <p className="muted" style={{ marginTop: 14 }}>Ask your company admin to upgrade to Growth.</p>)}
      </div>
    </section>
  );
}

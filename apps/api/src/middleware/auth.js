import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { getTenant } from '../db/tenants.js';
import { platform } from '../db/platform.js';
import { audit, requestLabel } from '../lib/audit.js';
import { isRevoked } from '../auth/sessions.js';

export const signToken = (user, orgId) =>
  jwt.sign({ sub: user.id, org: orgId, role: user.role }, config.JWT_SECRET, { expiresIn: config.JWT_TTL, algorithm: 'HS256' });

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    let payload;
    try {
      payload = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }
    if (await isRevoked(token)) return res.status(401).json({ error: 'You signed out. Please sign in again.' });
    const tenant = await getTenant(payload.org);
    if (!tenant) return res.status(401).json({ error: 'Company account is not available' });
    const [rows] = await tenant.db.query(`SELECT id, username, full_name, role, status, password_changed_at, (totp_enabled_at IS NOT NULL) AS has2fa,
        (SELECT value FROM settings WHERE \`key\` = 'require_admin_2fa') AS need2fa FROM users WHERE id = ?`, [payload.sub]);
    const user = rows[0];
    if (!user || user.status !== 'active') return res.status(401).json({ error: 'User is not active' });
    // A password change or reset signs out every session issued before it.
    if (user.password_changed_at && payload.iat < Number(user.password_changed_at)) return res.status(401).json({ error: 'Your sign-in details changed. Please sign in again.' });
    req.twoFactor = { enabled: !!user.has2fa, mustSetUp: user.role === 'admin' && !user.has2fa && user.need2fa === '1' && !payload.imp };
    delete user.password_changed_at; delete user.has2fa; delete user.need2fa;
    req.org = tenant.org;
    req.db = tenant.db; // a connection that can only see this company's database
    req.user = user;
    // While the company is in setup only its admin works; everyone else waits for the free trial to start.
    if (user.role !== 'admin' && !req.originalUrl.startsWith('/api/auth/me') && (await orgInSetup(tenant.org.id))) {
      return res.status(403).json({ code: 'SETUP_PENDING', error: 'Your company is still being set up. Your admin will let you know when DOSE is ready.' });
    }
    // The company requires two-step sign-in for admins: until this admin sets it up, only the account pages work.
    if (req.twoFactor.mustSetUp && !req.originalUrl.startsWith('/api/auth/')) {
      return res.status(403).json({ code: 'TWO_FACTOR_SETUP', error: 'Your company requires two-step sign-in for admins. Set it up on your Account page to continue.' });
    }
    if (payload.imp) {
      req.impersonator = payload.imp; // set when a platform admin entered this company for support
      // Every change made in support mode goes to the operator audit log, with who did it and as whom.
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        res.on('finish', () => {
          platform.query('INSERT INTO platform_audit (admin_id, admin_email, org_id, target_user, action, detail, ip) VALUES (?,?,?,?,?,?,?)',
            [payload.impId ?? null, payload.imp, tenant.org.id, user.username, 'support.request', `${req.method} ${req.originalUrl.split('?')[0]} → ${res.statusCode}`.slice(0, 500), req.ip])
            .catch(() => {});
        });
      }
    }
    // Company audit log: every change an admin makes (and every change made in support mode) is recorded with who, what and the result.
    if ((user.role === 'admin' || payload.imp) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.on('finish', () => {
        if (res.statusCode < 400) audit(req, 'admin.request', null, null, { request: requestLabel(req), status: res.statusCode });
      });
    }
    next();
  } catch (e) {
    next(e);
  }
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'You do not have permission to do this' });

// ---- subscription guard: when a company's trial/plan has lapsed the data stays, but writes stop ----
const subCache = new Map();

/** Can this company currently change data? (Cached for a minute.) */
export async function subscriptionWritable(orgId) {
  let c = subCache.get(orgId);
  if (!c || Date.now() - c.at > 60_000) {
    const [[s]] = await platform.query(
      `SELECT status,
              UNIX_TIMESTAMP(trial_ends_at) * 1000 AS trial_ms,
              UNIX_TIMESTAMP(grace_ends_at) * 1000 AS grace_ms,
              UNIX_TIMESTAMP(current_period_end) * 1000 AS period_ms
         FROM subscriptions WHERE org_id = ?`,
      [orgId]
    );
    c = { at: Date.now(), s };
    subCache.set(orgId, c);
  }
  const s = c.s;
  const now = Date.now();
  if (!s) return false;
  if (s.status === 'setup') return true;
  if (s.status === 'trialing') return Number(s.trial_ms || 0) > now;
  if (s.status === 'active') return true;
  if (s.status === 'past_due') return Number(s.grace_ms || 0) > now;
  if (s.status === 'canceled') return Number(s.period_ms || 0) > now; // paid period still runs
  return false;
}

export async function requireWritableSubscription(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  try {
    if (!(await subscriptionWritable(req.org.id))) {
      return res.status(402).json({ error: 'Your subscription is inactive. Your data is safe and read-only until you renew.' });
    }
    next();
  } catch (e) {
    next(e);
  }
}

export const clearSubscriptionCache = () => subCache.clear();

/** Is the company still in setup (signed up, free trial not started yet)? Shares the subscription cache. */
export async function orgInSetup(orgId) {
  await subscriptionWritable(orgId); // fills the cache
  return subCache.get(orgId)?.s?.status === 'setup';
}

/** IDs of everyone below `userId` in the reporting tree (managers see their team). */
export async function teamUserIds(db, userId) {
  const [rows] = await db.query(
    `WITH RECURSIVE team (id) AS (
       SELECT user_id FROM user_managers WHERE manager_id = ?
       UNION
       SELECT um.user_id FROM user_managers um JOIN team t ON um.manager_id = t.id
     ) SELECT id FROM team`,
    [userId]
  );
  return rows.map((r) => r.id);
}

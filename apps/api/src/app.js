import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import authRoutes from './routes/auth.js';
import account from './routes/account.js';
import twoFactor from './routes/twoFactor.js';
import { settings, publicLogo } from './routes/settings.js';
import products from './routes/products.js';
import detailing from './routes/detailing.js';
import users from './routes/users.js';
import doctors from './routes/doctors.js';
import visitFlow from './routes/visitFlow.js';
import items from './routes/items.js';
import chemistCalls from './routes/chemistCalls.js';
import coverage from './routes/coverage.js';
import expenseExtras from './routes/expenseExtras.js';
import rollup from './routes/rollup.js';
import home from './routes/home.js';
import onboarding from './routes/onboarding.js';
import field from './routes/field.js';
import masters from './routes/masters.js';
import planning from './routes/planning.js';
import rcpa from './routes/rcpa.js';
import campaigns from './routes/campaigns.js';
import reassign from './routes/reassign.js';
import reports from './routes/reports.js';
import tracking from './routes/tracking.js';
import stock from './routes/stock.js';
import invoicing from './routes/invoicing.js';
import collections from './routes/collections.js';
import distReports from './routes/distReports.js';
import secondary from './routes/secondary.js';
import hr from './routes/hr.js';
import notifications from './routes/notifications.js';
import ai from './routes/ai.js';
import summary from './routes/summary.js';
import platformRoutes from './routes/platform.js';
import exportRoutes from './routes/export.js';
import privacy from './routes/privacy.js';
import rateLimit from 'express-rate-limit';
import appDownload from './routes/appDownload.js';
import billing, { razorpayWebhook } from './routes/billing.js';
import { serveWeb } from './web.js';
import { databaseUp } from './ops/checks.js';
import { TRUSTED_PROXIES } from './lib/proxies.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function createApp() {
  const app = express();
  app.set('trust proxy', TRUSTED_PROXIES);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      // blob: lets the web app show protected detailing images it fetched with the login token.
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:', 'blob:', 'https://*.razorpay.com'],
          // Razorpay Checkout (card/UPI/netbanking window)
          'script-src': ["'self'", 'https://checkout.razorpay.com'],
          'frame-src': ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
          'connect-src': ["'self'", 'https://api.razorpay.com', 'https://lumberjack.razorpay.com'],
        },
      },
    })
  );

  // Browser features: location and camera only for DOSE itself (GPS attendance, geofenced calls, bill photos); nothing else.
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(), payment=(self "https://checkout.razorpay.com" "https://api.razorpay.com"), usb=(), interest-cohort=()');
    next();
  });

  const origins = config.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  app.use(
    cors({
      origin: (origin, cb) => (!origin || origins.includes(origin) ? cb(null, true) : cb(new Error('Origin not allowed'))),
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );
  // Webhook first: it needs the raw body for signature checking.
  app.post('/api/webhooks/razorpay', express.raw({ type: '*/*', limit: '1mb' }), razorpayWebhook);
  app.use(express.json({ limit: '200kb' }));

  // API answers hold personal data: browsers and proxies must not keep copies of them.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // A generous ceiling per address across the whole API, against scraping and floods. A whole office behind one address
  // stays well under it; sign-in, sign-up, reset and export have their own tighter limits.
  app.use('/api', rateLimit({
    windowMs: 5 * 60 * 1000, limit: 3000, standardHeaders: true, legacyHeaders: false,
    skip: (req) => process.env.NODE_ENV === 'test' || req.path === '/health',
    message: { error: 'Too many requests from your network. Please wait a few minutes and try again.' },
  }));

  // For the deploy script and an outside uptime monitor: says "down" when the database is, not only when the process is.
  app.get('/api/health', async (req, res) => ((await databaseUp()) ? res.json({ status: 'ok' }) : res.status(503).json({ status: 'down', database: false })));
  // How to report a security problem (RFC 9116).
  app.get('/.well-known/security.txt', (req, res) => {
    const base = config.APP_URL.replace(/\/$/, '');
    res.type('text/plain').send(`Contact: mailto:${config.SECURITY_CONTACT}\nExpires: ${new Date(Date.now() + 180 * 86400_000).toISOString().slice(0, 10)}T00:00:00Z\nPreferred-Languages: en\nCanonical: ${base}/.well-known/security.txt\nPolicy: ${base}/privacy\n`);
  });
  app.use('/api', appDownload); // public Android app download, before the routers that require sign-in
  app.use('/api', authRoutes);
  app.use('/api', account);
  app.use('/api', twoFactor);
  // These two carry their own auth; routers mounted below apply company auth to every /api path, so they must come first.
  app.use('/api', platformRoutes);
  app.use('/api', exportRoutes);
  app.use('/api', privacy);
  app.use('/api', publicLogo);
  app.use('/api', settings);
  app.use('/api', products);
  app.use('/api', detailing);
  app.use('/api', users);
  app.use('/api', doctors);
  app.use('/api', visitFlow);
  app.use('/api', items);
  app.use('/api', chemistCalls);
  app.use('/api', coverage);
  app.use('/api', expenseExtras);
  app.use('/api', rollup);
  app.use('/api', home);
  app.use('/api', onboarding);
  app.use('/api', field);
  app.use('/api', masters);
  app.use('/api', planning);
  app.use('/api', rcpa);
  app.use('/api', campaigns);
  app.use('/api', reassign);
  app.use('/api', reports);
  app.use('/api', tracking);
  app.use('/api', stock);
  app.use('/api', invoicing);
  app.use('/api', collections);
  app.use('/api', distReports);
  app.use('/api', secondary);
  app.use('/api', hr);
  app.use('/api', notifications);
  app.use('/api', ai);
  app.use('/api', summary);
  app.use('/api', billing);

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // Serve the built web app (apps/web/dist): prerendered public pages, noindex SPA shell for the app (see web.js).
  serveWeb(app, process.env.WEB_DIST || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.name === 'MulterError') return res.status(400).json({ error: `Upload problem: ${err.message}` });
    if (err.message === 'Origin not allowed') return res.status(403).json({ error: err.message });
    if (err.name === 'BookError' || err.constructor?.name === 'BookError') return res.status(err.status).json({ error: err.message, ...(err.shortfall && { shortfall: err.shortfall }), ...(err.code && { code: err.code }) });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    // MySQL errors carry the full statement in err.sql, which can hold a password (CREATE USER ... IDENTIFIED BY).
    if (err.sql) err.sql = '[statement hidden]';
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  });
  return app;
}

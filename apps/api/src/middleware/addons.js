import { orgAddonCodes } from '../billing/pricing.js';

const MESSAGES = {
  insights: 'This is part of the Growth plan. An admin can upgrade from Billing.',
  billing: 'Billing is an add-on on Starter and Growth, and included in Enterprise. An admin can add it from Billing.',
  payslips: 'Payslips are an add-on on Starter and Growth, and included in Enterprise. An admin can add them from Billing.',
};

/**
 * Features outside a company's plan: Growth features ('insights') come with Growth and Enterprise; Billing and Payslips
 * are per-user add-ons (included in Enterprise). A company without it gets a clear 403 the web app explains. Run after requireAuth.
 */
export const requireAddon = (code) => async (req, res, next) => {
  try {
    if ((await orgAddonCodes(req.org.id)).includes(code)) return next();
    res.status(403).json({ code: 'ADDON_REQUIRED', addon: code, error: MESSAGES[code] ?? 'This is not part of your plan.' });
  } catch (e) { next(e); }
};

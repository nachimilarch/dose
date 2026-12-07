import { orgAddonCodes, listAddons } from '../billing/pricing.js';

/**
 * Features outside a company's plan: Payslips comes with the Growth plan; Billing is no longer sold and stays only for
 * companies that already had it. A company without it gets a clear 403 the web app explains. Run after requireAuth.
 */
export const requireAddon = (code) => async (req, res, next) => {
  try {
    if ((await orgAddonCodes(req.org.id)).includes(code)) return next();
    const addon = (await listAddons()).find((a) => a.code === code);
    res.status(403).json({ code: 'ADDON_REQUIRED', addon: code, error: ['payslips', 'insights'].includes(code) ? `${addon?.name ?? code} come with the Growth plan. An admin can upgrade from Billing.` : `${addon?.name ?? code} is not part of your plan.` });
  } catch (e) { next(e); }
};

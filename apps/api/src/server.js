import { config } from './config.js';
import { createApp } from './app.js';

// DOSE's own invoices are GST tax invoices: they need the seller's legal name, address and GSTIN.
if (config.RAZORPAY_KEY_ID && (!config.SELLER_GSTIN || !config.SELLER_ADDRESS)) {
  console.warn('[config] Billing is on but SELLER_GSTIN or SELLER_ADDRESS is empty: customer invoices will be missing required GST details.');
}

createApp().listen(config.PORT, () => console.log(`DOSE API listening on :${config.PORT}`));

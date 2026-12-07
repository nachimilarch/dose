// No longer needed: with team pricing (2026-12-06) the server creates one Razorpay plan per amount and period
// (monthly or yearly) the first time a company needs it. See src/billing/pricing.js razorpayPlanFor().
console.log('Razorpay plans are created automatically. Nothing to do. RAZORPAY_PLAN_ID is no longer used.');

import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(8100),
  PLATFORM_DB_HOST: z.string().default('127.0.0.1'),
  PLATFORM_DB_PORT: z.coerce.number().default(3306),
  PLATFORM_DB_NAME: z.string().default('cipher_platform'),
  PLATFORM_DB_USER: z.string(),
  PLATFORM_DB_PASSWORD: z.string(),
  PROVISIONER_USER: z.string(),
  PROVISIONER_PASSWORD: z.string(),
  TENANT_DB_USER_HOST: z.string().default('%'),
  MASTER_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'MASTER_KEY must be 64 hex chars (openssl rand -hex 32)'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  STORAGE_DIR: z.string().default('./storage'),
  ALLOWED_ORIGINS: z.string().default(''),
  MAX_TENANT_POOLS: z.coerce.number().default(50),
  TRIAL_DAYS: z.coerce.number().default(30),
  TRIAL_SEATS: z.coerce.number().int().positive().default(5), // users a company may add during setup and the free trial
  // New sign-ups go through setup (products, detailing, team, doctors) before the free trial starts.
  ONBOARDING_REQUIRED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  JWT_TTL: z.string().default('12h'),

  // ---- Billing (all optional: without Razorpay keys, payments are simply switched off) ----
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_PLAN_ID: z.string().optional(),
  RAZORPAY_API_BASE: z.string().default('https://api.razorpay.com/v1'),
  PRICE_PER_USER_PAISE: z.coerce.number().int().positive().default(49900), // legacy per-user price, kept only for old records
  // Team-wise pricing (2026-12-06): a team is one manager plus up to TEAM_REPS reps. List prices, per month, before GST.
  TEAM_REPS: z.coerce.number().int().positive().default(8),
  TEAM_PRICE_STARTER_PAISE: z.coerce.number().int().positive().default(249900),   // Rs 2,499 per team: team reporting
  TEAM_PRICE_GROWTH_PAISE: z.coerce.number().int().positive().default(399900),    // Rs 3,999 per team: reporting + payslips
  EXTRA_REP_STARTER_PAISE: z.coerce.number().int().positive().default(29900),     // Rs 299 per rep beyond TEAM_REPS
  EXTRA_REP_GROWTH_PAISE: z.coerce.number().int().positive().default(44900),      // Rs 449 per rep beyond TEAM_REPS
  ANNUAL_MONTHS_CHARGED: z.coerce.number().int().min(1).max(12).default(10),      // annual = 2 months free
  MAX_TEAMS: z.coerce.number().int().positive().default(60),
  RAZORPAY_LAUNCH_OFFER_ID: z.string().optional(), // Razorpay offer (e.g. 20% off first 3 months) applied to new monthly subscriptions
  PRICE_INCLUDES_GST: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  GST_PERCENT: z.coerce.number().min(0).max(40).default(18),
  GRACE_DAYS: z.coerce.number().int().min(0).default(7),
  MAX_SEATS: z.coerce.number().int().default(500),
  SELLER_NAME: z.string().default('Milarch Tech'),
  SELLER_GSTIN: z.string().default(''),
  SELLER_ADDRESS: z.string().default(''),

  // ---- Backups ----
  BACKUP_DIR: z.string().default('./backups'),
  BACKUP_KEEP_DAYS: z.coerce.number().int().min(1).default(14),
  BACKUP_ENCRYPT: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),

  // ---- Notifications (all optional) ----
  EXPO_PUSH_URL: z.string().default('https://exp.host/--/api/v2/push/send'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().default('v20.0'),

  // ---- AI assistant (optional: without ANTHROPIC_API_KEY the assistant is switched off) ----
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BASE_URL: z.string().default('https://api.anthropic.com'),
  AI_MODEL: z.string().default('claude-sonnet-5-5'),
  AI_DAILY_LIMIT: z.coerce.number().int().min(1).default(40), // requests per person per day

  // ---- Email (optional: without SMTP_HOST, emails are only logged, never sent) ----
  APP_URL: z.string().default('http://localhost:8100'), // public address used in email links
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('DOSE <no-reply@localhost>'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const msg = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid configuration:\n${msg}`);
}
export const config = parsed.data;

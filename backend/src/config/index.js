import dotenv from 'dotenv';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

// Must happen before any Date is formatted: all timestamps are stored in the app timezone.
process.env.TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Real environment variables (set in a hosting panel) always win over backend/.env
dotenv.config({ path: path.join(root, '.env'), quiet: true });
const num = (name, fallback) => {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : Number(v);
};
const isProd = process.env.NODE_ENV === 'production';

// Hosting panels often hand out a single connection string: mysql://user:pass@host:3306/dbname
function dbFromUrl(raw) {
  const u = new URL(raw);
  return {
    host: u.hostname,
    port: Number(u.port) || 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
  };
}

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret === 'change-me-to-a-long-random-string') {
  if (isProd) {
    throw new Error('JWT_SECRET must be set to a long random string when NODE_ENV=production.');
  }
  jwtSecret = crypto.randomBytes(32).toString('hex');
  console.warn('[config] JWT_SECRET not set - using a temporary secret (sessions reset on restart).');
}

export const config = {
  root,
  env: process.env.NODE_ENV || 'development',
  isProd,
  port: num('PORT', 5000),
  // Uploaded documents + generated certificates. Point STORAGE_DIR outside the app folder on hosts that wipe it on redeploy.
  storageDir: process.env.STORAGE_DIR ? path.resolve(process.env.STORAGE_DIR) : path.join(root, 'storage'),
  // Public address of the portal (e.g. https://rqms.pizi.in): printed on the signed possession slip so that it can be verified
  appUrl: (process.env.APP_URL || '').replace(/\/+$/, ''),
  frontendDist: path.resolve(root, '..', 'frontend', 'dist'),
  clientOrigins: (process.env.CLIENT_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean),

  db: process.env.DATABASE_URL
    ? dbFromUrl(process.env.DATABASE_URL)
    : {
        host: process.env.DB_HOST || '127.0.0.1',
        port: num('DB_PORT', 3306),
        user: process.env.DB_USERNAME || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_DATABASE || 'rqms',
      },

  // First-run bootstrap (see src/bootstrap.js): create tables + roles + first super admin automatically.
  bootstrap: {
    enabled: process.env.AUTO_BOOTSTRAP === 'true',
    adminEmail: process.env.ADMIN_EMAIL || '',
    adminPassword: process.env.ADMIN_PASSWORD || '',
    adminName: process.env.ADMIN_NAME || 'Administrator',
    // Opt-in: also load the demo accounts (password "password") + sample data. Never enable on a public site you care about.
    seedDemo: process.env.SEED_DEMO === 'true',
    // Opt-in: load the quarter master data (idempotent, safe to leave on).
    importQuarters: process.env.IMPORT_QUARTERS === 'true',
    // One-off: delete every imported pending request (old waiting list) at the next start, then remove the variable.
    clearWaitingList: process.env.CLEAR_WAITING_LIST === 'true',
  },

  // Outgoing e-mail (password reset codes, notifications). Without SMTP_HOST nothing is sent: in development / test the
  // message is printed to the console / kept in memory so the flow can still be tried.
  // SMS (Indian DLT gateways): provider fast2sms | msg91. Nothing is sent until the provider, key and the template id are set.
  sms: {
    provider: (process.env.SMS_PROVIDER || '').toLowerCase(),
    apiKey: process.env.SMS_API_KEY || '',
    senderId: process.env.SMS_SENDER_ID || '',
    // provider "http" (TextGuru and other plain HTTP gateways): the send URL exactly as the gateway's API page shows it, with
    // {username} {password} {sender} {mobile} {message} {template} where the values go, e.g. https://host/api?user={username}&pass={password}&to={mobile}&text={message}
    username: process.env.SMS_USERNAME || '',
    password: process.env.SMS_PASSWORD || '',
    textguruUrl: process.env.SMS_TEXTGURU_URL || 'https://www.textguru.in/api/v22.0/',
    httpUrl: process.env.SMS_HTTP_URL || '',
    httpMethod: (process.env.SMS_HTTP_METHOD || 'GET').toUpperCase(),
    // the approved DLT text with {1} {2} for the variables, e.g. "Your RQMS quarter application {1} is approved by the clerk. Your priority number is {2}."
    textPriority: process.env.SMS_TEXT_PRIORITY || '',
    templates: {
      // "Your RQMS quarter application {#var#} is approved by the clerk. Your priority number is {#var#}."
      priority: process.env.SMS_TEMPLATE_PRIORITY || '',
    },
  },

  mail: {
    host: process.env.SMTP_HOST || '',
    port: num('SMTP_PORT', 465),
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : num('SMTP_PORT', 465) === 465,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || 'RQMS <no-reply@localhost>',
  },

  auth: {
    jwtSecret,
    cookieName: 'rqms_token',
    sessionMinutes: num('SESSION_LIFETIME', 120),
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    // Public employee self-registration (POST /api/auth/register). Set ALLOW_SIGNUP=false to switch it off.
    allowSignup: process.env.ALLOW_SIGNUP !== 'false',
  },

  // ---------------------------------------------------------------------------
  // RQMS domain configuration (ported 1:1 from Laravel config/rqms.php)
  // ---------------------------------------------------------------------------
  rqms: {
    // Module 4 - Priority Matrix weights
    priorityWeights: {
      essential_service: num('RQMS_W_ESSENTIAL', 50),
      sc_st: num('RQMS_W_SC_ST', 20),
      viklang: num('RQMS_W_VIKLANG', 20),
      general: num('RQMS_W_GENERAL', 0),
      seniority_per_year: num('RQMS_W_SENIORITY_PER_YEAR', 1.0), // points per completed year
      seniority_cap: num('RQMS_W_SENIORITY_CAP', 15),
      application_per_month: num('RQMS_W_APP_PER_MONTH', 1.0), // points per month waiting
      application_cap: num('RQMS_W_APP_CAP', 10),
    },
    // Module 4 - minimum completed years of service per quarter type
    eligibility: {
      minServiceYears: { I: 0, II: 0, III: 3, IV: 7, V: 12, VI: 18 },
      blockIfExistingAllotment: true,
    },
    // Quarter master data (database/data/quarters-type*.json): location given to every imported quarter
    masterData: {
      dir: path.resolve(root, '..', 'database', 'data'),
      zone: process.env.MASTER_ZONE || 'Northern Railway',
      division: process.env.MASTER_DIVISION || 'Delhi',
      station: process.env.MASTER_STATION || 'New Delhi',
    },
    // Module 10 - retention
    retirement: {
      retentionPeriodDays: num('RQMS_RETENTION_DAYS', 120),
      overstayPenaltyPerDay: num('RQMS_OVERSTAY_PENALTY', 250.0),
      expiryAlertDaysBefore: num('RQMS_RETENTION_ALERT_DAYS', 15),
    },
    // Module 9 - ordered vacation clearance steps
    vacationClearanceSteps: ['works', 'power', 'estate'],
  },
};

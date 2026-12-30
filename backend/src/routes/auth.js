import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { first, insert, isDuplicateKey, query, scalar, transaction } from '../db.js';
import { config } from '../config/index.js';
import { currentContext } from '../context.js';
import { STEP_FOR_ROLE } from '../domain.js';
import { authenticate, clearSession, issueSession, loadAuthUser, resolveSession } from '../middleware/auth.js';
import { audit, subject } from '../services/audit.js';
import { isProfileComplete, missingProfileFields } from '../services/profile.js';
import { officerProfileMissing } from '../services/officerProfile.js';
import { HttpError, emailField, hrmsIdField, phoneField, reqStr, validate } from '../utils/http.js';
import { sendMail } from '../services/mailer.js';

const router = Router();

// Compared against when the account does not exist, so response time doesn't reveal valid logins.
const DUMMY_HASH = bcrypt.hashSync('rqms-dummy-password', 10);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10_000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many login attempts. Please try again later.' },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10_000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many sign-ups from this address. Please try again later.' },
});

const registerSchema = z
  .object({
    name: reqStr('name', 120),
    email: emailField(),
    mobile: phoneField(),
    hrms_id: hrmsIdField(),
    account_type: z.preprocess((v) => (v === undefined || v === '' ? 'employee' : v), z.enum(['employee', 'officer'], { error: 'Choose Employee or Gazetted Employee.' })),
    // bcrypt only uses the first 72 bytes, so refuse longer passwords instead of silently truncating
    password: reqStr('password', 72).pipe(z.string().min(8, 'The password must be at least 8 characters.')),
    password_confirmation: reqStr('password confirmation', 72),
  })
  .refine((d) => d.password === d.password_confirmation, {
    message: 'The password confirmation does not match.',
    path: ['password_confirmation'],
  });

/** Everything the SPA needs about the signed-in user (+ sidebar work badges). */
export async function mePayload(user) {
  const badges = { applications_to_verify: 0, applications_to_decide: 0, clearances_for_me: 0, possession_to_review: 0 };

  if (user.hasPermission('application.verify')) {
    badges.applications_to_verify = await scalar("SELECT COUNT(*) FROM quarter_applications WHERE status = 'submitted'");
  }
  if (user.hasPermission('application.decide')) {
    badges.applications_to_decide = await scalar("SELECT COUNT(*) FROM quarter_applications WHERE status = 'forwarded'");
  }
  if (user.hasOwnPermission('possession.review')) { // requests waiting for approval and approved slips waiting for the signature
    badges.possession_to_review = await scalar("SELECT COUNT(*) FROM possession_slips WHERE status IN ('submitted', 'approved')");
  }
  for (const [role, step] of Object.entries(STEP_FOR_ROLE)) {
    if (user.hasRole(role)) {
      badges.clearances_for_me += await scalar(
        "SELECT COUNT(*) FROM vacation_requests WHERE status = 'in_clearance' AND current_step = ?",
        [step],
      );
    }
  }

  const officerMissing = user.roles.includes('officer') ? await officerProfileMissing(user.profile) : null;
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      mobile: user.mobile,
      hrms_id: user.hrms_id ?? null,
      roles: user.roles,
      permissions: user.permissions,
      profile: user.profile,
      profile_complete: officerMissing ? officerMissing.length === 0 : isProfileComplete(user.profile),
      missing_profile_fields: officerMissing ?? missingProfileFields(user.profile),
    },
    badges,
  };
}

// Public feature flags for the login / signup pages.
router.get('/config', (_req, res) => res.json({ signup: config.auth.allowSignup }));

// Employee self-registration. The role is fixed server-side: a client can never choose its own role.
router.post('/register', registerLimiter, async (req, res) => {
  if (!config.auth.allowSignup) {
    throw new HttpError(403, 'Self-registration is disabled. Please contact the Estate Office for an account.');
  }
  const data = validate(registerSchema, req.body);

  const role = await first('SELECT id FROM roles WHERE slug = ?', [data.account_type]);
  if (!role) throw new HttpError(500, 'Registration is not available yet: the role has not been set up.');

  // The HRMS ID identifies the employee: one account (and one profile) per HRMS ID.
  const hrmsTaken = new HttpError(422, 'An account with this HRMS ID already exists.', { hrms_id: ['An account with this HRMS ID already exists.'] });
  if (await scalar('SELECT (SELECT COUNT(*) FROM users WHERE hrms_id = ?) + (SELECT COUNT(*) FROM employee_profiles WHERE hrms_id = ?)', [data.hrms_id, data.hrms_id])) throw hrmsTaken;

  const userId = await transaction(async () => {
    let id;
    try {
      id = await insert('users', {
        name: data.name,
        email: data.email,
        mobile: data.mobile,
        hrms_id: data.hrms_id,
        password: await bcrypt.hash(data.password, 10),
        is_active: 1,
      });
    } catch (err) {
      if (isDuplicateKey(err) && /hrms/i.test(err.message)) throw hrmsTaken;
      if (isDuplicateKey(err)) {
        throw new HttpError(422, 'An account with this email already exists.', { email: ['An account with this email already exists.'] });
      }
      throw err;
    }
    await query('INSERT INTO role_user (role_id, user_id) VALUES (?, ?)', [role.id, id]);
    // An officer has no employee profile form; a bare profile row (HRMS ID) carries their applications and allotment.
    if (data.account_type === 'officer') await insert('employee_profiles', { user_id: id, hrms_id: data.hrms_id, verification_status: 'verified' });
    return id;
  });

  // No session is issued: the employee signs in afterwards, then completes the profile.
  currentContext().user = { id: userId };
  await audit('auth.register', subject('user', userId), data.account_type === 'officer' ? 'Gazetted employee self-registered' : 'Employee self-registered');

  res.status(201).json({ message: 'Account created successfully. Please sign in.' });
});

router.post('/login', loginLimiter, async (req, res) => {
  const data = validate(z.object({ email: reqStr('email'), password: reqStr('password', 255) }), req.body);

  // Allow login by email OR employee number.
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email);
  const row = isEmail
    ? await first('SELECT * FROM users WHERE email = ?', [data.email])
    : await first(
        'SELECT u.* FROM users u JOIN employee_profiles p ON p.user_id = u.id WHERE p.employee_id = ?',
        [data.email],
      );

  const valid = await bcrypt.compare(data.password, row ? row.password : DUMMY_HASH);
  if (!row || !valid) {
    throw new HttpError(422, 'The provided credentials do not match our records.', {
      email: ['The provided credentials do not match our records.'],
    });
  }
  if (!row.is_active) {
    throw new HttpError(422, 'This account is inactive. Please contact the administrator.', {
      email: ['This account is inactive. Please contact the administrator.'],
    });
  }

  issueSession(res, row.id);
  currentContext().user = { id: row.id };
  await audit('auth.login', subject('user', row.id), 'User signed in');

  res.json(await mePayload(await loadAuthUser(row.id)));
});

// Change password (signed in): needs the current password.
const newPassword = reqStr('new password', 72).pipe(z.string().min(8, 'The password must be at least 8 characters.'));
const changeSchema = z
  .object({ current_password: reqStr('current password', 255), password: newPassword, password_confirmation: reqStr('password confirmation', 72) })
  .refine((d) => d.password === d.password_confirmation, { message: 'The password confirmation does not match.', path: ['password_confirmation'] });

router.post('/change-password', authenticate, loginLimiter, async (req, res) => {
  const data = validate(changeSchema, req.body);
  const row = await first('SELECT id, password FROM users WHERE id = ?', [req.user.id]);
  if (!(await bcrypt.compare(data.current_password, row.password))) {
    throw new HttpError(422, 'The current password is incorrect.', { current_password: ['The current password is incorrect.'] });
  }
  if (data.current_password === data.password) {
    throw new HttpError(422, 'The new password must be different from the current one.', { password: ['The new password must be different from the current one.'] });
  }
  await query('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(data.password, 10), row.id]);
  await audit('auth.password_change', subject('user', row.id), 'Password changed by the user');
  res.json({ message: 'Your password has been changed.' });
});

// Forgot password (signed out), two steps. 1) the user types their e-mail ID and a 6-digit code is e-mailed to it;
// 2) they type the code with a new password. The answer to step 1 is always the same, so it never reveals whether an
// e-mail ID is registered. A code is valid for 10 minutes and allows 5 wrong tries.
const CODE_MINUTES = 10;
const MAX_CODE_TRIES = 5;
const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 10_000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many password reset attempts. Please try again later.' },
});
const FORGOT_REPLY = { message: 'If this email ID is registered, a 6-digit code has been sent to it. It is valid for 10 minutes.' };

router.post('/forgot-password', resetLimiter, async (req, res) => {
  const { email } = validate(z.object({ email: emailField() }), req.body);
  const user = await first('SELECT id, name, email, is_active FROM users WHERE email = ?', [email]);
  if (user && user.is_active) {
    // at most one code a minute and five an hour per account
    const recent = await scalar('SELECT COUNT(*) FROM password_resets WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 MINUTE)', [user.id]);
    const hourly = await scalar('SELECT COUNT(*) FROM password_resets WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)', [user.id]);
    if (!recent && hourly < 5) {
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      await query('DELETE FROM password_resets WHERE user_id = ? AND expires_at < NOW()', [user.id]);
      await query(
        'INSERT INTO password_resets (user_id, code_hash, expires_at, attempts, created_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), 0, NOW())',
        [user.id, await bcrypt.hash(code, 8), CODE_MINUTES],
      );
      try {
        await sendMail(user.email, 'RQMS password reset code', `Hello ${user.name},\n\nYour RQMS password reset code is ${code}\nIt is valid for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this e-mail.\n\nRailway Quarter Management System`);
      } catch (err) {
        console.error('[auth] could not send the reset code:', err.message);
      }
      currentContext().user = { id: user.id };
      await audit('auth.password_reset_requested', subject('user', user.id), 'Password reset code e-mailed');
    }
  }
  res.json(FORGOT_REPLY);
});

const resetSchema = z
  .object({
    email: emailField(),
    code: reqStr('code', 10).pipe(z.string().regex(/^[0-9]{6}$/, 'The code is the 6 digits sent to your email.')),
    password: newPassword,
    password_confirmation: reqStr('password confirmation', 72),
  })
  .refine((d) => d.password === d.password_confirmation, { message: 'The password confirmation does not match.', path: ['password_confirmation'] });

router.post('/reset-password', resetLimiter, async (req, res) => {
  const data = validate(resetSchema, req.body);
  const bad = () => new HttpError(422, 'The code is wrong or has expired. Ask for a new code.', { code: ['The code is wrong or has expired. Ask for a new code.'] });
  const user = await first('SELECT id, is_active FROM users WHERE email = ?', [data.email]);
  if (!user || !user.is_active) throw bad();
  const row = await first('SELECT id, code_hash, attempts FROM password_resets WHERE user_id = ? AND expires_at > NOW() ORDER BY id DESC LIMIT 1', [user.id]);
  if (!row || row.attempts >= MAX_CODE_TRIES) throw bad();
  if (!(await bcrypt.compare(data.code, row.code_hash))) {
    await query('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?', [row.id]);
    throw bad();
  }
  await query('UPDATE users SET password = ? WHERE id = ?', [await bcrypt.hash(data.password, 10), user.id]);
  await query('DELETE FROM password_resets WHERE user_id = ?', [user.id]); // a code works once
  currentContext().user = { id: user.id };
  await audit('auth.password_reset', subject('user', user.id), 'Password reset with the e-mailed code');
  res.json({ message: 'Your password has been reset. Please sign in.' });
});

router.post('/logout', authenticate, async (req, res) => {
  await audit('auth.logout', subject('user', req.user.id), 'User signed out');
  clearSession(res);
  res.json({ message: 'You have been signed out.' });
});

// Returns { user: null } (HTTP 200) when signed out so the SPA can boot without a console error.
router.get('/me', async (req, res) => {
  const user = await resolveSession(req, res);
  res.json(user ? await mePayload(user) : { user: null, badges: {} });
});

export default router;

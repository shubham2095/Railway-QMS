import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config/index.js';
import { z } from 'zod';
import { find, first, insert, query, scalar, transaction, update } from '../db.js';
import { gradePayLevelMessage } from '../services/payMatrix.js';
import { ADDRESS_TYPES, CATEGORIES, QUARTER_TYPES, STATIONS, quarterTypeLabel } from '../domain.js';
import { DEPARTMENTS, DESIGNATIONS, GRADE_PAYS, PAY_LEVELS, serviceTypeOf } from '../services/designations.js';
import { requireApplicant } from '../middleware/auth.js';
import { linkLegacyRequest } from '../services/legacyLink.js';
import { audit, subject } from '../services/audit.js';
import { serviceYears } from '../services/eligibility.js';
import { isProfileComplete, missingProfileFields } from '../services/profile.js';
import { todayStr } from '../utils/dates.js';
import { abortUnless, bool, HttpError, idParam, optDate, hrmsIdField, optStr, phoneField, reqDate, reqEnum, reqStr, validate } from '../utils/http.js';

const router = Router();

// Every service field is required except employee id and retirement date (keep in sync with REQUIRED_PROFILE_FIELDS in services/profile.js).
// name / mobile belong to the login account and are pre-filled from signup; the email is read-only.
// Department, designation, grade pay, pay level and station are plain drop-downs; only the service type is not sent by the
// employee - it follows from the designation (safety category = essential). Division, railway zone and the old PF number are no longer asked.
const profileSchema = z
  .object({
    name: reqStr('name', 120),
    mobile: phoneField(),
    employee_id: optStr('employee id', 50), // optional
    pf_number: z.preprocess((v) => (v === '' || v == null ? undefined : String(v).replace(/\s+/g, '')), z.string().trim().max(25).regex(/^[A-Za-z0-9/-]+$/, 'The P.F. number may have only letters, digits, / and -.').optional()), // optional: links an old pending request
    hrms_id: hrmsIdField(),
    father_name: reqStr("father's name", 120),
    date_of_birth: reqDate('date of birth'),
    address_type: reqEnum('current residence', Object.keys(ADDRESS_TYPES)),
    current_address: optStr('current address', 500),
    private_ownership: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['own', 'rented'], { error: 'Choose whether the house is your own or rented.' }).optional()),
    quarter_type: optStr('quarter type', 10),
    quarter_colony: optStr('colony', 255),
    quarter_number: optStr('quarter number', 50),
    department: reqEnum('department', DEPARTMENTS),
    designation: reqEnum('designation', DESIGNATIONS.map((d) => d.name)),

    station: reqEnum('station', STATIONS),
    category: reqEnum('category', Object.keys(CATEGORIES)),
    grade_pay: z.preprocess(
      (v) => (v === '' || v === null ? undefined : v),
      z.coerce.number({ error: 'The grade pay field is required.' }).refine((n) => GRADE_PAYS.includes(n), 'Choose the grade pay from the list.'),
    ),
    pay_level: reqEnum('pay level', PAY_LEVELS),
    date_of_appointment: reqDate('date of appointment'),
    date_of_joining: reqDate('date of joining in current pay'),
    retirement_date: optDate('retirement date'), // optional
  })
  .superRefine((d, ctx) => {
    const need = (field, label) => { if (!d[field]) ctx.addIssue({ code: 'custom', path: [field], message: `The ${label} field is required.` }); };
    const lvl = gradePayLevelMessage(d.grade_pay, d.pay_level);
    if (lvl) ctx.addIssue({ code: 'custom', path: ['pay_level'], message: lvl });
    if (d.address_type === 'govt_quarter' || d.address_type === 'govt_quarter_outside_delhi') {
      need('quarter_type', 'quarter type'); need('quarter_colony', 'colony'); need('quarter_number', 'quarter number');
      if (d.quarter_type && !QUARTER_TYPES.includes(d.quarter_type)) ctx.addIssue({ code: 'custom', path: ['quarter_type'], message: 'Choose a valid quarter type.' });
      if (d.address_type === 'govt_quarter_outside_delhi') {
        // typed by the employee: keep it tidy
        if (d.quarter_colony && d.quarter_colony.length < 2) ctx.addIssue({ code: 'custom', path: ['quarter_colony'], message: 'Enter the colony name.' });
        if (d.quarter_number && !/^[A-Za-z0-9][A-Za-z0-9 /\-.,()]*$/.test(d.quarter_number)) ctx.addIssue({ code: 'custom', path: ['quarter_number'], message: 'The quarter number may have only letters, digits and / - . , ( ).' });
      }
    } else {
      need('current_address', 'address');
      need('private_ownership', 'own / rented');
    }
  })
  .refine((d) => d.date_of_birth < todayStr(), { message: 'The date of birth must be in the past.', path: ['date_of_birth'] })
  .refine((d) => d.date_of_appointment > d.date_of_birth, { message: 'The date of appointment must be after the date of birth.', path: ['date_of_appointment'] })
  .refine((d) => d.date_of_appointment <= todayStr(), { message: 'The date of appointment cannot be in the future.', path: ['date_of_appointment'] })
  .refine((d) => d.date_of_appointment <= d.date_of_joining, { message: 'The date of appointment cannot be after the date of joining in current pay.', path: ['date_of_appointment'] })
  .refine((d) => d.date_of_joining > d.date_of_birth, { message: 'The date of joining in current pay must be after the date of birth.', path: ['date_of_joining'] })
  .refine((d) => d.date_of_joining <= todayStr(), { message: 'The date of joining in current pay cannot be in the future.', path: ['date_of_joining'] })
  .refine((d) => !d.retirement_date || d.retirement_date > d.date_of_joining, { message: 'The retirement date must be after the date of joining in current pay.', path: ['retirement_date'] });

const familySchema = z.object({
  name: reqStr('name', 120),
  relation: reqStr('relation', 60),
  date_of_birth: optDate('date of birth'),
  is_dependent: bool,
});

// ---- category certificate (SC / ST / OBC): PDF / JPG / PNG up to 5 MB, kept with the application documents ----
const uploadDir = path.join(config.storageDir, 'application_documents');
fs.mkdirSync(uploadDir, { recursive: true });
const CERT_TYPES = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const uploadCertificate = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(20).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!CERT_TYPES[path.extname(file.originalname).toLowerCase()]) {
      return cb(new HttpError(422, 'The certificate must be a pdf, jpg, jpeg or png file.', { certificate: ['Only pdf, jpg, jpeg and png files are allowed.'] }));
    }
    cb(null, true);
  },
}).single('certificate');

// The two certificates kept with the profile: the pointer column on employee_profiles and the documents.category value.
const DOCS = {
  category: { column: 'category_certificate_id', docCategory: 'category_certificate' },
  service: { column: 'service_certificate_id', docCategory: 'service_certificate' },
  payslip: { column: 'payslip_id', docCategory: 'payslip' },
};

/** Remove one of the profile's certificates (document row + file) and clear its pointer. */
async function dropDocument(profile, kind) {
  const { column } = DOCS[kind];
  if (!profile[column]) return;
  const doc = await first('SELECT * FROM documents WHERE id = ?', [profile[column]]);
  if (doc) {
    await query('DELETE FROM documents WHERE id = ?', [doc.id]);
    await fsp.rm(path.resolve(config.storageDir, doc.path), { force: true }).catch(() => {});
  }
  await update('employee_profiles', profile.id, { [column]: null });
}
const dropCertificate = (profile) => dropDocument(profile, 'category');

export const certificateOf = (profileId, docId) =>
  docId ? first('SELECT id, original_name, size, mime, created_at FROM documents WHERE id = ?', [docId]) : null;

const shapeProfile = (p) => p && { ...p, has_active_allotment: !!p.has_active_allotment, service_years: serviceYears(p) };

// GET /api/profile/options - the drop-down lists of the profile form
router.get('/options', (_req, res) => {
  res.json({
    departments: DEPARTMENTS,
    designations: DESIGNATIONS, // { name, essential } - essential drives the automatic service type
    grade_pays: GRADE_PAYS,
    pay_levels: PAY_LEVELS,
    stations: STATIONS,
    address_types: ADDRESS_TYPES,
    quarter_types: QUARTER_TYPES,
  });
});

// GET /api/profile
router.get('/', async (req, res) => {
  const profile = req.user.profile;
  const family = profile
    ? (await query('SELECT * FROM family_members WHERE employee_profile_id = ? ORDER BY id', [profile.id])).map((m) => ({
        ...m,
        is_dependent: !!m.is_dependent,
      }))
    : [];
  const verifier = profile?.verified_by ? await first('SELECT name FROM users WHERE id = ?', [profile.verified_by]) : null;
  res.json({
    user: { id: req.user.id, name: req.user.name, email: req.user.email, mobile: req.user.mobile, hrms_id: req.user.hrms_id ?? null },
    profile: shapeProfile(profile),
    category_certificate: profile ? await certificateOf(profile.id, profile.category_certificate_id) : null,
    service_certificate: profile ? await certificateOf(profile.id, profile.service_certificate_id) : null,
    payslip: profile ? await certificateOf(profile.id, profile.payslip_id) : null,
    verification: profile && {
      status: profile.verification_status,
      remarks: profile.verification_remarks,
      verified_at: profile.verified_at,
      verified_by_name: verifier?.name ?? null,
    },
    profile_complete: isProfileComplete(profile),
    missing_profile_fields: missingProfileFields(profile),
    family_members: family,
  });
});

// PUT /api/profile  (create or update own profile + the editable account details)
router.put('/', requireApplicant, async (req, res) => {
  const user = req.user;
  // The HRMS ID was given at sign-up and cannot be changed here.
  const data = validate(profileSchema, user.hrms_id ? { ...req.body, hrms_id: user.hrms_id } : req.body);

  const taken = (field, label) =>
    new HttpError(422, `The ${label} has already been taken.`, { [field]: [`The ${label} has already been taken.`] });
  if (data.employee_id && await scalar('SELECT COUNT(*) FROM employee_profiles WHERE employee_id = ? AND user_id <> ?', [data.employee_id, user.id])) {
    throw taken('employee_id', 'employee id');
  }
  if (await scalar('SELECT (SELECT COUNT(*) FROM employee_profiles WHERE hrms_id = ? AND user_id <> ?) + (SELECT COUNT(*) FROM users WHERE hrms_id = ? AND id <> ?)', [data.hrms_id, user.id, data.hrms_id, user.id])) {
    throw taken('hrms_id', 'HRMS ID');
  }

  // Current residence: Govt. Quarter = type + colony + quarter number, all from the quarter master (colony of the type, then a
  // quarter number of that colony). Govt. Quarter Outside Delhi = the same three, with the type chosen and the colony and the
  // number typed. Private = a typed address.
  let currentAddress = data.current_address ?? null;
  const quarter = { quarter_type: null, quarter_colony: null, quarter_number: null };
  if (data.address_type === 'govt_quarter') {
    const colonies = (await query("SELECT DISTINCT colony_name FROM quarters WHERE quarter_type = ? AND colony_name IS NOT NULL AND colony_name <> ''", [data.quarter_type])).map((r) => r.colony_name);
    const match = colonies.find((c) => c.trim().toLowerCase() === data.quarter_colony.trim().toLowerCase());
    if (colonies.length && !match) {
      const msg = `"${data.quarter_colony}" is not a colony with ${quarterTypeLabel(data.quarter_type).replace('-', ' ')} quarters. Choose from the list.`;
      throw new HttpError(422, msg, { quarter_colony: [msg] });
    }
    const colonyName = match ?? data.quarter_colony;
    const numbers = (await query('SELECT DISTINCT quarter_number FROM quarters WHERE quarter_type = ? AND colony_name = ?', [data.quarter_type, colonyName])).map((r) => r.quarter_number);
    const numberMatch = numbers.find((n) => String(n).trim().toLowerCase() === data.quarter_number.trim().toLowerCase());
    if (numbers.length && !numberMatch) {
      const msg = `"${data.quarter_number}" is not a quarter of ${colonyName} (${quarterTypeLabel(data.quarter_type).replace('-', ' ')}). Choose from the list.`;
      throw new HttpError(422, msg, { quarter_number: [msg] });
    }
    quarter.quarter_type = data.quarter_type;
    quarter.quarter_colony = colonyName;
    quarter.quarter_number = numberMatch ?? data.quarter_number;
    currentAddress = `Quarter ${quarter.quarter_number}, ${quarter.quarter_colony} (${quarterTypeLabel(data.quarter_type).replace('-', ' ')}) - Govt. Quarter`;
  } else if (data.address_type === 'govt_quarter_outside_delhi') {
    quarter.quarter_type = data.quarter_type;
    quarter.quarter_colony = data.quarter_colony;
    quarter.quarter_number = data.quarter_number;
    currentAddress = `Quarter ${data.quarter_number}, ${data.quarter_colony} (${quarterTypeLabel(data.quarter_type).replace('-', ' ')}) - Govt. Quarter (Outside Delhi)`;
  }

  const fields = {
    employee_id: data.employee_id ?? null,
    pf_number: data.pf_number ?? null,
    hrms_id: data.hrms_id,
    father_name: data.father_name,
    date_of_birth: data.date_of_birth,
    address_type: data.address_type,
    ...quarter,
    current_address: currentAddress,
    private_ownership: data.address_type === 'private' ? data.private_ownership : null,
    designation: data.designation,
    department: data.department,
    station: data.station,
    category: data.category,
    service_type: serviceTypeOf(data.designation), // safety category = essential, never typed
    grade_pay: data.grade_pay,
    pay_level: data.pay_level,
    date_of_appointment: data.date_of_appointment,
    date_of_joining: data.date_of_joining,
    retirement_date: data.retirement_date ?? null,
  };

  // A different category needs its own certificate: the old one is dropped (and General needs none).
  const categoryChanged = !!user.profile && user.profile.category !== data.category;
  if (categoryChanged) await dropCertificate(user.profile);

  await transaction(async () => {
    // Name and phone come from signup and may be corrected here; the email (login identity) is never changed.
    await update('users', user.id, { name: data.name, mobile: data.mobile, hrms_id: data.hrms_id });
    const existing = await first('SELECT id FROM employee_profiles WHERE user_id = ?', [user.id]);
    if (existing) await update('employee_profiles', existing.id, fields);
    else await insert('employee_profiles', { user_id: user.id, ...fields });
  });

  await audit('profile.update', subject('user', user.id), 'Employee profile updated');
  // a PF number that is on the old list: the old request becomes this employee's application
  let message = 'Profile saved.';
  if (data.pf_number) {
    const link = await linkLegacyRequest(await first('SELECT * FROM employee_profiles WHERE user_id = ?', [user.id]), { ...user, name: data.name });
    if (link.reason === 'name_mismatch') message = 'Profile saved. This PF number is on the old pending list under a different name, so the request was not linked. Make sure your name and PF number are correct, or contact the Estate Office.';
    if (link.linked) message = `Profile saved. Your old request ${link.request_no} (Type-${link.quarter_type}) was found by your PF number and is now your quarter application - see Applications.`;
  }
  res.json({ message });
});

// POST /api/profile/category-certificate | /service-certificate | /payslip  (multipart: certificate)
//   category: SC/ST and Handicap / Divyangjan employees only; service: everybody (signed by the reporting in-charge)
const certificateUpload = (kind) => [
  requireApplicant,
  (req, res, next) => {
    uploadCertificate(req, res, (err) => {
      if (err) return next(err instanceof multer.MulterError ? new HttpError(422, err.code === 'LIMIT_FILE_SIZE' ? 'The certificate must not be greater than 5 MB.' : err.message, { certificate: [err.message] }) : err);
      return next();
    });
  },
  async (req, res) => {
    const file = req.file;
    try {
      const profile = req.user.profile;
      const label = kind === 'category' ? `Category certificate (${CATEGORIES[profile?.category] ?? ''})` : kind === 'payslip' ? 'Payslip' : 'Service certificate';
      if (!profile) throw new HttpError(422, 'Save your profile first, then upload the certificate.', { certificate: ['Save your profile first.'] });
      if (kind === 'category' && profile.category === 'GENERAL') throw new HttpError(422, 'A category certificate is needed only for SC/ST or Handicap / Divyangjan.', { certificate: ['Not needed for the General category.'] });
      if (!file) throw new HttpError(422, 'Choose the certificate file to upload.', { certificate: ['The certificate field is required.'] });

      const hash = crypto.createHash('sha256').update(await fsp.readFile(file.path)).digest('hex');
      await dropDocument(profile, kind); // replaces an earlier upload
      const id = await insert('documents', {
        documentable_type: 'profile',
        documentable_id: profile.id,
        category: DOCS[kind].docCategory,
        title: label,
        original_name: file.originalname,
        path: `application_documents/${file.filename}`,
        disk: 'local',
        mime: CERT_TYPES[path.extname(file.originalname).toLowerCase()] ?? file.mimetype,
        size: file.size,
        hash,
        uploaded_by: req.user.id,
      });
      await update('employee_profiles', profile.id, { [DOCS[kind].column]: id });
      await audit('profile.certificate', subject('user', req.user.id), `${label} uploaded`);
      res.status(201).json({ id, message: kind === 'payslip' ? 'Payslip uploaded.' : `${kind === 'category' ? 'Category' : 'Service'} certificate uploaded.` });
    } catch (err) {
      if (file) await fsp.rm(file.path, { force: true }).catch(() => {});
      throw err;
    }
  },
];
router.post('/category-certificate', ...certificateUpload('category'));
router.post('/service-certificate', ...certificateUpload('service'));
router.post('/payslip', ...certificateUpload('payslip'));

// GET /api/profile/service-certificate-sample - the blank Working Certificate format (backend/assets/service-certificate-sample.pdf) employees take to their reporting in-charge
router.get('/service-certificate-sample', (_req, res) => {
  res.download(path.join(config.root, 'assets', 'service-certificate-sample.pdf'), 'Working-Certificate-Sample.pdf', (err) => {
    if (err && !res.headersSent) res.status(404).json({ message: 'The sample is not available.' });
  });
});

// POST /api/profile/family
router.post('/family', requireApplicant, async (req, res) => {
  const profile = req.user.profile;
  if (!profile) throw new HttpError(422, 'Complete your profile before adding family members.');
  const data = validate(familySchema, req.body);
  const id = await insert('family_members', {
    employee_profile_id: profile.id,
    name: data.name,
    relation: data.relation,
    date_of_birth: data.date_of_birth ?? null,
    is_dependent: data.is_dependent ? 1 : 0,
  });
  res.status(201).json({ id, message: 'Family member added.' });
});

// DELETE /api/profile/family/:id
router.delete('/family/:id', async (req, res) => {
  const member = await find('family_members', idParam(req.params.id));
  if (!member) throw new HttpError(404, 'Not found.');
  abortUnless(member.employee_profile_id === req.user.profile?.id);
  await query('DELETE FROM family_members WHERE id = ?', [member.id]);
  res.json({ message: 'Family member removed.' });
});

export default router;

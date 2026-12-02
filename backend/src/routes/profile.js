import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { config } from '../config/index.js';
import { z } from 'zod';
import { find, first, insert, query, scalar, transaction, update } from '../db.js';
import { ADDRESS_TYPES, CATEGORIES, QUARTER_TYPES, STATIONS } from '../domain.js';
import { DEPARTMENTS, catalog, lookup } from '../services/designations.js';
import { requireApplicant } from '../middleware/auth.js';
import { audit, subject } from '../services/audit.js';
import { serviceYears } from '../services/eligibility.js';
import { isProfileComplete, missingProfileFields } from '../services/profile.js';
import { todayStr } from '../utils/dates.js';
import { abortUnless, bool, HttpError, idParam, optDate, optStr, phoneField, reqDate, reqEnum, reqStr, validate } from '../utils/http.js';

const router = Router();

// Every service field is required except employee id and retirement date (keep in sync with REQUIRED_PROFILE_FIELDS in services/profile.js).
// name / mobile belong to the login account and are pre-filled from signup; the email is read-only.
// Department > designation > grade pay come from the designation master; the pay level and the service type are NOT sent by
// the employee: both follow from the chosen row (pay matrix, safety category). Division, railway zone and the old PF number are no longer asked.
const profileSchema = z
  .object({
    name: reqStr('name', 120),
    mobile: phoneField(),
    employee_id: optStr('employee id', 50), // optional
    hrms_id: z.preprocess(
      (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
      z.string({ error: 'The HRMS ID field is required.' }).min(1, 'The HRMS ID field is required.').regex(/^[A-Z0-9]{6}$/, 'The HRMS ID must be exactly 6 letters or digits (no spaces or symbols).'),
    ),
    father_name: reqStr("father's name", 120),
    date_of_birth: reqDate('date of birth'),
    address_type: reqEnum('current residence', Object.keys(ADDRESS_TYPES)),
    current_address: optStr('current address', 500),
    quarter_type: optStr('quarter type', 10),
    quarter_colony: optStr('colony', 255),
    quarter_number: optStr('quarter number', 50),
    department: reqEnum('department', DEPARTMENTS),
    designation: reqStr('designation', 255), // checked against the department in the route

    station: reqEnum('station', STATIONS),
    category: reqEnum('category', Object.keys(CATEGORIES)),
    grade_pay: z.preprocess(
      (v) => (v === '' || v === null ? undefined : v),
      z.coerce.number({ error: 'The grade pay field is required.' }),
    ),
    date_of_joining: reqDate('date of joining'),
    retirement_date: optDate('retirement date'), // optional
  })
  .superRefine((d, ctx) => {
    const need = (field, label) => { if (!d[field]) ctx.addIssue({ code: 'custom', path: [field], message: `The ${label} field is required.` }); };
    if (d.address_type === 'govt_quarter') {
      need('quarter_type', 'quarter type'); need('quarter_colony', 'colony'); need('quarter_number', 'quarter number');
      if (d.quarter_type && !QUARTER_TYPES.includes(d.quarter_type)) ctx.addIssue({ code: 'custom', path: ['quarter_type'], message: 'Choose a valid quarter type.' });
    } else {
      need('current_address', 'address');
    }
  })
  .refine((d) => d.date_of_birth < todayStr(), { message: 'The date of birth must be in the past.', path: ['date_of_birth'] })
  .refine((d) => d.date_of_joining > d.date_of_birth, { message: 'The date of joining must be after the date of birth.', path: ['date_of_joining'] })
  .refine((d) => d.date_of_joining <= todayStr(), { message: 'The date of joining cannot be in the future.', path: ['date_of_joining'] })
  .refine((d) => !d.retirement_date || d.retirement_date > d.date_of_joining, { message: 'The retirement date must be after the date of joining.', path: ['retirement_date'] });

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

/** Remove the profile's category certificate (document row + file) and clear the pointer. */
async function dropCertificate(profile) {
  if (!profile.category_certificate_id) return;
  const doc = await first('SELECT * FROM documents WHERE id = ?', [profile.category_certificate_id]);
  if (doc) {
    await query('DELETE FROM documents WHERE id = ?', [doc.id]);
    await fsp.rm(path.resolve(config.storageDir, doc.path), { force: true }).catch(() => {});
  }
  await update('employee_profiles', profile.id, { category_certificate_id: null });
}

export const certificateOf = (profileId, docId) =>
  docId ? first('SELECT id, original_name, size, mime, created_at FROM documents WHERE id = ?', [docId]) : null;

const shapeProfile = (p) => p && { ...p, has_active_allotment: !!p.has_active_allotment, service_years: serviceYears(p) };

// GET /api/profile/options - the drop-down lists of the profile form
router.get('/options', (_req, res) => {
  res.json({
    catalog: catalog(), // departments > designations (safety, essential) > grade pay options (with their pay level)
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
    user: { id: req.user.id, name: req.user.name, email: req.user.email, mobile: req.user.mobile },
    profile: shapeProfile(profile),
    category_certificate: profile ? await certificateOf(profile.id, profile.category_certificate_id) : null,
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
  const data = validate(profileSchema, req.body);
  const user = req.user;

  const taken = (field, label) =>
    new HttpError(422, `The ${label} has already been taken.`, { [field]: [`The ${label} has already been taken.`] });
  if (data.employee_id && await scalar('SELECT COUNT(*) FROM employee_profiles WHERE employee_id = ? AND user_id <> ?', [data.employee_id, user.id])) {
    throw taken('employee_id', 'employee id');
  }
  if (await scalar('SELECT COUNT(*) FROM employee_profiles WHERE hrms_id = ? AND user_id <> ?', [data.hrms_id, user.id])) {
    throw taken('hrms_id', 'HRMS ID');
  }

  // Department + designation + grade pay must be a row of the designation master; it gives the pay level and the service type.
  const row = lookup(data.department, data.designation, data.grade_pay);
  if (!row) {
    const known = catalog().find((d) => d.name === data.department)?.designations.find((x) => x.name === data.designation);
    const field = known ? 'grade_pay' : 'designation';
    const msg = known ? `Choose the grade pay of "${data.designation}" from the list.` : `"${data.designation}" is not a designation of the ${data.department} department. Choose from the list.`;
    throw new HttpError(422, msg, { [field]: [msg] });
  }

  // Current residence: Govt. Quarter is described by colony + quarter number + type (the colony comes from the quarter list);
  // Private / Govt. Quarter Outside Delhi are a typed address.
  let currentAddress = data.current_address ?? null;
  const quarter = { quarter_type: null, quarter_colony: null, quarter_number: null };
  if (data.address_type === 'govt_quarter') {
    const colonies = (await query("SELECT DISTINCT colony_name FROM quarters WHERE quarter_type = ? AND colony_name IS NOT NULL AND colony_name <> ''", [data.quarter_type])).map((r) => r.colony_name);
    const match = colonies.find((c) => c.trim().toLowerCase() === data.quarter_colony.trim().toLowerCase());
    if (colonies.length && !match) {
      const msg = `"${data.quarter_colony}" is not a colony with Type ${data.quarter_type} quarters. Choose from the list.`;
      throw new HttpError(422, msg, { quarter_colony: [msg] });
    }
    quarter.quarter_type = data.quarter_type;
    quarter.quarter_colony = match ?? data.quarter_colony;
    quarter.quarter_number = data.quarter_number;
    currentAddress = `Quarter ${data.quarter_number}, ${quarter.quarter_colony} (Type ${data.quarter_type}) - Govt. Quarter`;
  }

  const fields = {
    employee_id: data.employee_id ?? null,
    hrms_id: data.hrms_id,
    father_name: data.father_name,
    date_of_birth: data.date_of_birth,
    address_type: data.address_type,
    ...quarter,
    current_address: currentAddress,
    designation: data.designation,
    department: data.department,
    station: data.station,
    category: data.category,
    service_type: row.safety === 'S' ? 'essential' : 'non_essential', // safety category = essential, never typed
    grade_pay: row.grade_pay,
    pay_level: row.pay_level, // from the pay matrix of the chosen row
    date_of_joining: data.date_of_joining,
    retirement_date: data.retirement_date ?? null,
  };

  // A different category needs its own certificate: the old one is dropped (and General needs none).
  const categoryChanged = !!user.profile && user.profile.category !== data.category;
  if (categoryChanged) await dropCertificate(user.profile);

  await transaction(async () => {
    // Name and phone come from signup and may be corrected here; the email (login identity) is never changed.
    await update('users', user.id, { name: data.name, mobile: data.mobile });
    const existing = await first('SELECT id FROM employee_profiles WHERE user_id = ?', [user.id]);
    if (existing) await update('employee_profiles', existing.id, fields);
    else await insert('employee_profiles', { user_id: user.id, ...fields });
  });

  await audit('profile.update', subject('user', user.id), 'Employee profile updated');
  res.json({ message: 'Profile saved.' });
});

// POST /api/profile/category-certificate  (multipart: certificate) - SC / ST / OBC employees only
router.post('/category-certificate', requireApplicant, (req, res, next) => {
  uploadCertificate(req, res, (err) => {
    if (err) return next(err instanceof multer.MulterError ? new HttpError(422, err.code === 'LIMIT_FILE_SIZE' ? 'The certificate must not be greater than 5 MB.' : err.message, { certificate: [err.message] }) : err);
    return next();
  });
}, async (req, res) => {
  const file = req.file;
  try {
    const profile = req.user.profile;
    if (!profile) throw new HttpError(422, 'Save your profile first, then upload the certificate.', { certificate: ['Save your profile first.'] });
    if (profile.category === 'GENERAL') throw new HttpError(422, 'A category certificate is needed only for SC, ST or OBC.', { certificate: ['Not needed for the General category.'] });
    if (!file) throw new HttpError(422, 'Choose the certificate file to upload.', { certificate: ['The certificate field is required.'] });

    const hash = crypto.createHash('sha256').update(await fsp.readFile(file.path)).digest('hex');
    await dropCertificate(profile); // replaces an earlier upload
    const id = await insert('documents', {
      documentable_type: 'profile',
      documentable_id: profile.id,
      category: 'category_certificate',
      title: `Category certificate (${profile.category})`,
      original_name: file.originalname,
      path: `application_documents/${file.filename}`,
      disk: 'local',
      mime: CERT_TYPES[path.extname(file.originalname).toLowerCase()] ?? file.mimetype,
      size: file.size,
      hash,
      uploaded_by: req.user.id,
    });
    await update('employee_profiles', profile.id, { category_certificate_id: id });
    await audit('profile.certificate', subject('user', req.user.id), `Category certificate (${profile.category}) uploaded`);
    res.status(201).json({ id, message: 'Category certificate uploaded.' });
  } catch (err) {
    if (file) await fsp.rm(file.path, { force: true }).catch(() => {});
    throw err;
  }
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

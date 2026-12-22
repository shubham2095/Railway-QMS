import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { first, insert, query, transaction, update } from '../db.js';
import { QUARTER_TYPES } from '../domain.js';
import { config } from '../config/index.js';
import { requireRole } from '../middleware/auth.js';
import { audit, subject } from '../services/audit.js';
import { GRADE_PAYS } from '../services/designations.js';
import { PAY_MATRIX, gradePayLevelMessage } from '../services/payMatrix.js';
import { OFFICER_DOCS, officerDocuments, officerProfileMissing, parseOfficerData } from '../services/officerProfile.js';
import { todayStr } from '../utils/dates.js';
import { HttpError, bool, optNum, optStr, reqDate, reqEnum, reqStr, validate } from '../utils/http.js';
import { ALLOWED, upload } from './applications.js';

const router = Router();
router.use(requireRole('officer'));

// A gazetted employee's profile = the service / posting part of the Delhi Area officers' form + the documents.
// (Name, phone, e-mail and HRMS ID come from the account.) The quarter wanted is asked on the application.
const schema = z
  .object({
    designation: reqStr('designation', 255),
    grade_pay: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number({ error: 'The grade pay field is required.' }).refine((n) => GRADE_PAYS.includes(n), 'Choose the grade pay from the list.')),
    pay_level: reqEnum('pay level', Object.keys(PAY_MATRIX)),
    pay_index: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number({ error: 'The pay in the level field is required.' }).int().min(1, 'The pay in the level field is required.')),
    pf_account_no: reqStr('P.F. account no.', 25).pipe(z.string().regex(/^[A-Za-z0-9/-]+$/, 'The P.F. account no. may have only letters, digits, / and -.')),
    attached_with: reqStr('officer / authority attached with', 255),
    tele_no: reqStr('CUG no.', 20).pipe(z.string().regex(/^[0-9 +()-]{5,20}$/, 'Enter a valid CUG no. (digits, spaces, + - ( )).')),
    date_of_reporting: reqDate('date of reporting in Delhi Area'),
    posting_letter_no: reqStr('posting order letter no.', 100),
    posting_letter_date: reqDate('posting order letter date'),
    residence: reqEnum('current residence', ['private', 'govt_quarter']),
    current_quarter_type: z.preprocess((v) => (v === '' ? undefined : v), z.enum(QUARTER_TYPES, { error: 'Choose the type of your present quarter.' }).optional()),
    current_quarter_colony: optStr('colony of the present quarter', 255),
    current_quarter_number: optStr('present quarter number', 50),
    private_ownership: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['own', 'rented'], { error: 'Choose whether the house is your own or rented.' }).optional()),
    accommodation_details: reqStr('details of railway accommodation', 500),
    reported_within_year: bool,
    previous_registration_no: optStr('previous registration no. / house no.', 100),
    has_house: bool,
    house_locality: optStr('locality (area)', 255),
    house_plot_size: optStr('size of the plot', 100),
    house_floor_area: optNum('total floor area', { min: 0 }),
    house_monthly_rent: optNum('monthly rental value', { min: 0 }),
    agrees_to_rules: bool,
  })
  .superRefine((d, ctx) => {
    const add = (p, message) => ctx.addIssue({ code: 'custom', path: [p], message });
    const need = (field, label) => { if (d[field] === undefined || d[field] === '') add(field, `The ${label} field is required.`); };
    const lvl = gradePayLevelMessage(d.grade_pay, d.pay_level);
    if (lvl) add('pay_level', lvl);
    if (PAY_MATRIX[d.pay_level] && d.pay_index > PAY_MATRIX[d.pay_level].length) add('pay_index', `${d.pay_level} has only ${PAY_MATRIX[d.pay_level].length} cells in the pay matrix.`);
    if (!d.agrees_to_rules) add('agrees_to_rules', 'You have to confirm that you have gone through the rules and agree to abide by them.');
    if (d.date_of_reporting > todayStr()) add('date_of_reporting', 'The date of reporting cannot be in the future.');
    if (d.posting_letter_date > todayStr()) add('posting_letter_date', 'The posting order date cannot be in the future.');
    if (d.residence === 'govt_quarter') { need('current_quarter_type', 'type of present quarter'); need('current_quarter_colony', 'colony of the present quarter'); need('current_quarter_number', 'present quarter number'); }
    if (d.residence === 'private') need('private_ownership', 'own / rented');
    if (d.reported_within_year) need('previous_registration_no', 'previous registration no. / house no.');
    if (d.has_house) { need('house_locality', 'locality (area)'); need('house_plot_size', 'size of the plot'); need('house_floor_area', 'total floor area'); need('house_monthly_rent', 'monthly rental value'); }
  });

// GET /api/officer-profile
router.get('/', async (req, res) => {
  const profile = req.user.profile;
  res.json({
    officer: { name: req.user.name, mobile: req.user.mobile, email: req.user.email, hrms_id: req.user.hrms_id },
    profile: parseOfficerData(profile),
    documents: profile ? await officerDocuments(profile.id) : {},
    missing: await officerProfileMissing(profile),
    pay_matrix: PAY_MATRIX,
    grade_pays: GRADE_PAYS,
  });
});

const uploadDocs = upload.fields(OFFICER_DOCS.map((d) => ({ name: d.field, maxCount: 1 })));

// POST /api/officer-profile  (multipart: the fields + the documents; a document already on file need not be sent again)
router.post('/', uploadDocs, async (req, res) => {
  const files = Object.values(req.files ?? {}).flat();
  try {
    const profile = req.user.profile;
    if (!profile) throw new HttpError(422, 'Your account has no profile yet. Please contact the Estate Office.');
    const data = validate(schema, req.body);
    const existing = await officerDocuments(profile.id);
    for (const d of OFFICER_DOCS) {
      if (!req.files?.[d.field]?.[0] && !existing[d.field]) throw new HttpError(422, `Attach the ${d.label.toLowerCase()}.`, { [d.field]: [`The ${d.label.toLowerCase()} is required.`] });
    }
    const stale = [];
    await transaction(async () => {
      for (const d of OFFICER_DOCS) {
        const file = req.files?.[d.field]?.[0];
        if (!file) continue;
        for (const old of await query("SELECT id, path FROM documents WHERE documentable_type = 'profile' AND documentable_id = ? AND category = ?", [profile.id, d.category])) {
          await query('DELETE FROM documents WHERE id = ?', [old.id]);
          stale.push(old.path);
        }
        await insert('documents', {
          documentable_type: 'profile', documentable_id: profile.id, category: d.category, title: d.label,
          original_name: file.originalname, path: `application_documents/${file.filename}`, disk: 'local',
          mime: ALLOWED[path.extname(file.originalname).toLowerCase()] ?? file.mimetype, size: file.size,
          hash: crypto.createHash('sha256').update(await fsp.readFile(file.path)).digest('hex'), uploaded_by: req.user.id,
        });
      }
      await update('employee_profiles', profile.id, {
        designation: data.designation, pf_number: data.pf_account_no, officer_data: JSON.stringify({ ...data, private_ownership: data.residence === 'private' ? data.private_ownership : null, current_quarter_type: data.residence === 'govt_quarter' ? data.current_quarter_type : null, current_quarter_colony: data.residence === 'govt_quarter' ? data.current_quarter_colony : null, current_quarter_number: data.residence === 'govt_quarter' ? data.current_quarter_number : null, last_pay_drawn: PAY_MATRIX[data.pay_level][data.pay_index - 1] }),
      });
    });
    await Promise.all(stale.map((p) => fsp.rm(path.resolve(config.storageDir, p), { force: true }).catch(() => {})));
    await audit('profile.update', subject('user', req.user.id), 'Gazetted employee profile saved');
    res.json({ message: 'Profile saved.' });
  } catch (err) {
    await Promise.all(files.map((f) => fsp.unlink(f.path).catch(() => {})));
    throw err;
  }
});

export default router;

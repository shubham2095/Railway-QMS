import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { find, insert, query, transaction, update } from '../db.js';
import { OFFICER_ACCOMMODATION, OFFICER_ENTITLED_TYPES, QUARTER_TYPES, isOfferedColony, officerQuarterType } from '../domain.js';
import { requireRole } from '../middleware/auth.js';
import { ALLOWED, upload } from './applications.js';
import { PAY_MATRIX } from '../services/payMatrix.js';
import * as applications from '../services/applications.js';
import { todayStr } from '../utils/dates.js';
import { HttpError, bool, optNum, optStr, reqDate, reqEnum, reqStr, validate } from '../utils/http.js';

const router = Router();
router.use(requireRole('officer'));

// Application for Allotment of Residential Accommodation, Delhi Area (OFFICERS ONLY). The name, phone and HRMS ID come from the account.
const schema = z
  .object({
    designation: reqStr('designation', 255),
    pay_level: reqEnum('pay level', Object.keys(PAY_MATRIX)),
    pay_index: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number({ error: 'The pay in the level field is required.' }).int().min(1, 'The pay in the level field is required.')),
    pf_account_no: reqStr('P.F. account no.', 25).pipe(z.string().regex(/^[A-Za-z0-9/-]+$/, 'The P.F. account no. may have only letters, digits, / and -.')),
    attached_with: reqStr('officer / authority attached with', 255),
    tele_no: reqStr('tele no.', 20).pipe(z.string().regex(/^[0-9 +()-]{5,20}$/, 'Enter a valid tele no. (digits, spaces, + - ( )).')),
    date_of_reporting: reqDate('date of reporting in Delhi Area'),
    posting_letter_no: reqStr('posting order letter no.', 100),
    posting_letter_date: reqDate('posting order letter date'),
    residence: reqEnum('current residence', ['private', 'govt_quarter']),
    accommodation_details: reqStr('details of railway accommodation', 500),
    reported_within_year: bool,
    previous_registration_no: optStr('previous registration no. / house no.', 100),
    accommodation_type: reqEnum('type of accommodation', Object.keys(OFFICER_ACCOMMODATION)),
    entitled_type: z.preprocess((v) => (v === '' ? undefined : v), z.enum(QUARTER_TYPES).optional()),
    colony_1: optStr('1st locality', 255), colony_2: optStr('2nd locality', 255), colony_3: optStr('3rd locality', 255),
    colony_4: optStr('4th locality', 255), colony_5: optStr('5th locality', 255),
    has_house: bool,
    house_locality: optStr('locality (area)', 255),
    house_plot_size: optStr('size of the plot', 100),
    house_floor_area: optNum('total floor area', { min: 0 }),
    house_monthly_rent: optNum('monthly rental value', { min: 0 }),
    agrees_to_rules: bool,
  })
  .superRefine((d, ctx) => {
    const add = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    const need = (field, label) => { if (d[field] === undefined || d[field] === '') add(field, `The ${label} field is required.`); };
    if (PAY_MATRIX[d.pay_level] && d.pay_index > PAY_MATRIX[d.pay_level].length) add('pay_index', `${d.pay_level} has only ${PAY_MATRIX[d.pay_level].length} cells in the pay matrix.`);
    if (!d.agrees_to_rules) add('agrees_to_rules', 'You have to confirm that you have gone through the rules and agree to abide by them.');
    if (d.date_of_reporting > todayStr()) add('date_of_reporting', 'The date of reporting cannot be in the future.');
    if (d.posting_letter_date > todayStr()) add('posting_letter_date', 'The posting order date cannot be in the future.');
    if (d.reported_within_year) need('previous_registration_no', 'previous registration no. / house no.');
    if (OFFICER_ENTITLED_TYPES[d.accommodation_type]) {
      if (!d.entitled_type) add('entitled_type', 'Write the quarter type as per your entitlement.');
      else if (!OFFICER_ENTITLED_TYPES[d.accommodation_type].includes(d.entitled_type)) add('entitled_type', 'This quarter type does not go with the chosen type of accommodation.');
    }
    if (d.has_house) { need('house_locality', 'locality (area)'); need('house_plot_size', 'size of the plot'); need('house_floor_area', 'total floor area'); need('house_monthly_rent', 'monthly rental value'); }
  });

// GET /api/officer-applications/options - what the form needs
router.get('/options', (req, res) => {
  res.json({
    officer: { name: req.user.name, mobile: req.user.mobile, email: req.user.email, hrms_id: req.user.hrms_id },
    pay_matrix: PAY_MATRIX,
    accommodation_types: Object.entries(OFFICER_ACCOMMODATION).map(([value, label]) => ({ value, label, entitled_types: OFFICER_ENTITLED_TYPES[value] ?? null })),
  });
});

// POST /api/officer-applications
const DOCS = [
  { field: 'posting_order', category: 'posting_order', label: 'Posting order' },
  { field: 'charge_assumption', category: 'charge_assumption', label: 'Charge assumption' },
  { field: 'handover_takeover', category: 'handover_takeover', label: 'Handing over - taking over' },
  { field: 'payslip', category: 'payslip', label: 'Pay slip' },
];
const uploadDocs = upload.fields(DOCS.map((d) => ({ name: d.field, maxCount: 1 })));

router.post('/', uploadDocs, async (req, res) => {
  const files = Object.values(req.files ?? {}).flat();
  try {
    await handle(req, res);
  } catch (err) {
    await Promise.all(files.map((f) => fsp.unlink(f.path).catch(() => {})));
    throw err;
  }
});

async function handle(req, res) {
  const data = validate(schema, req.body);
  for (const d of DOCS) {
    if (!req.files?.[d.field]?.[0]) throw new HttpError(422, `Attach the ${d.label.toLowerCase()}.`, { [d.field]: [`The ${d.label.toLowerCase()} is required.`] });
  }
  const profile = req.user.profile;
  if (!profile) throw new HttpError(422, 'Your gazetted employee account has no profile yet. Please contact the Estate Office.');
  const type = officerQuarterType(data.accommodation_type, data.entitled_type);

  // Localities come from the quarter master, like the staff form: colonies that have quarters of this type.
  const known = new Map(
    (await query("SELECT DISTINCT colony_name FROM quarters WHERE quarter_type = ? AND colony_name IS NOT NULL AND colony_name <> ''", [type]))
      .filter((r) => isOfferedColony(r.colony_name))
      .map((r) => [r.colony_name.trim().toLowerCase(), r.colony_name]),
  );
  const picks = [data.colony_1, data.colony_2, data.colony_3, data.colony_4, data.colony_5];
  let colonies = [];
  if (known.size > 0) {
    if (!data.colony_1) throw new HttpError(422, 'The first locality preference is required.', { colony_1: ['The first locality preference is required.'] });
    picks.forEach((name, i) => {
      if (name && !known.has(name.trim().toLowerCase())) {
        const msg = `"${name}" is not a locality with Type ${type} quarters. Choose from the list.`;
        throw new HttpError(422, msg, { [`colony_${i + 1}`]: [msg] });
      }
    });
    colonies = picks.filter(Boolean).map((n) => known.get(n.trim().toLowerCase()));
    if (new Set(colonies.map((c) => c.toLowerCase())).size !== colonies.length) throw new HttpError(422, 'Each locality preference must be a different one.', { colony_1: ['Each locality preference must be a different one.'] });
    if (picks.some((p, i) => p && !picks[i - 1] && i > 0)) throw new HttpError(422, 'Fill the earlier locality preference first.', { colony_1: ['Fill the earlier locality preference first.'] });
  }

  const officerData = {
    ...Object.fromEntries(Object.entries(data).filter(([k]) => !k.startsWith('colony_'))),
    last_pay_drawn: PAY_MATRIX[data.pay_level][data.pay_index - 1], // the basic pay of that cell of the 7th CPC pay matrix
    quarter_type: type,
    name: req.user.name, mobile: req.user.mobile, email: req.user.email, hrms_id: req.user.hrms_id,
  };
  const application = await transaction(async () => {
    await update('employee_profiles', profile.id, { designation: data.designation, pf_number: data.pf_account_no });
    const created = await applications.submitApplication(profile, req.user, { preferred_quarter_type: type, colonies, residence: data.residence });
    await update('quarter_applications', created.id, { applicant_kind: 'officer', officer_data: JSON.stringify(officerData) });
    for (const d of DOCS) {
      const file = req.files[d.field][0];
      await insert('documents', {
        documentable_type: 'application', documentable_id: created.id, category: d.category, title: d.label,
        original_name: file.originalname, path: `application_documents/${file.filename}`, disk: 'local',
        mime: ALLOWED[path.extname(file.originalname).toLowerCase()] ?? file.mimetype, size: file.size,
        hash: crypto.createHash('sha256').update(await fsp.readFile(file.path)).digest('hex'), uploaded_by: req.user.id,
      });
    }
    return find('quarter_applications', created.id);
  });
  res.status(201).json({ id: application.id, reference_no: application.reference_no, message: `Application ${application.reference_no} submitted.` });
}

export default router;

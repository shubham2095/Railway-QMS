import { Router } from 'express';
import { z } from 'zod';
import { find, first, insert, query, update } from '../db.js';
import { ALLOTMENT_STATUSES, QUARTER_TYPES } from '../domain.js';
import { requirePermission } from '../middleware/auth.js';
import { takePossession } from '../services/allotments.js';
import { audit, subject } from '../services/audit.js';
import { todayStr } from '../utils/dates.js';
import { buildPossessionPdf } from '../services/formPdfs.js';
import { DomainError, HttpError, aadhaarField, abortUnless, bool, idParam, optDate, optInt, optStr, reqDate, reqEnum, reqStr, validate } from '../utils/http.js';
import { paginate } from '../utils/paginate.js';

const router = Router();
const isStaff = (u) => u.hasRole('quarter_clerk', 'estate_officer', 'super_admin');

const loadAllotment = async (id) => {
  const a = await find('allotments', idParam(id));
  if (!a) throw new HttpError(404, 'Not found.');
  return a;
};

// GET /api/allotments
router.get('/allotments', async (req, res) => {
  const staff = isStaff(req.user);
  const where = [];
  const params = [];
  if (!staff) { where.push('al.employee_profile_id = ?'); params.push(req.user.profile?.id ?? 0); }
  if (req.query.status) { where.push('al.status = ?'); params.push(String(req.query.status)); }

  const result = await paginate(req, {
    perPage: 15,
    select: `al.id, al.allotment_order_no, al.status, al.offered_at, al.possession_date,
             q.quarter_number, q.quarter_type, u.name AS employee_name`,
    from: `allotments al
           JOIN quarters q ON q.id = al.quarter_id
           JOIN employee_profiles p ON p.id = al.employee_profile_id
           JOIN users u ON u.id = p.user_id`,
    where,
    params,
    orderBy: 'al.id DESC',
  });
  res.json({ ...result, is_staff: staff, statuses: ALLOTMENT_STATUSES });
});

// GET /api/allotments/:id
router.get('/allotments/:id', async (req, res) => {
  const a = await loadAllotment(req.params.id);
  const isOwner = a.employee_profile_id === req.user.profile?.id;
  abortUnless(isOwner || isStaff(req.user));

  const quarter = await find('quarters', a.quarter_id);
  const owner = await first(
    'SELECT u.name, p.employee_id FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?',
    [a.employee_profile_id],
  );
  const application = a.quarter_application_id
    ? await first('SELECT id, reference_no, priority_number FROM quarter_applications WHERE id = ?', [a.quarter_application_id])
    : null;
  const occupancy = await first('SELECT * FROM occupancies WHERE allotment_id = ?', [a.id]);
  const certificates = await query(
    `SELECT id, type, number, issued_at, is_signed FROM certificates
      WHERE certifiable_type = 'allotment' AND certifiable_id = ? ORDER BY id`,
    [a.id],
  );
  const vacation = await first('SELECT id, reference_no, status FROM vacation_requests WHERE allotment_id = ?', [a.id]);
  const possessionForm = await first('SELECT id FROM possession_slips WHERE allotment_id = ?', [a.id]);

  res.json({
    allotment: { ...a, employee_name: owner?.name ?? null, employee_id: owner?.employee_id ?? null },
    quarter,
    application,
    occupancy: occupancy && { ...occupancy, is_current: !!occupancy.is_current },
    certificates: certificates.map((c) => ({ ...c, is_signed: !!c.is_signed })),
    vacation_request: vacation,
    possession_form_submitted: !!possessionForm,
    is_owner: isOwner,
  });
});

// ---- The forms of taking possession: Possession Slip + Identity Slip + Undertaking (filled online by the allottee) ----
const possessionSchema = z
  .object({
    possession_from: reqDate('date of possession'),
    no_other_quarter: bool,
    no_own_house: bool,
    garage_no: optStr('garage no.', 50), garage_at: optStr('garage at', 255), garage_since: optDate('garage since'),
    vacate_quarter_no: optStr('quarter to vacate', 50), vacate_colony: optStr('colony of the quarter to vacate', 255),
    working_since: reqDate('working in Delhi Area since'),
    office_address: reqStr('office address', 500),
    bill_preparing_authority: reqStr('bill preparing authority', 255),
    bill_unit_no: reqStr('bill unit no.', 50),
    pf_no: reqStr('P.F. no.', 25).pipe(z.string().regex(/^[A-Za-z0-9/-]+$/, 'The P.F. no. may have only letters, digits, / and -.')),
    id_card_no: optStr('identity card no.', 50),
    aadhaar_no: aadhaarField(),
    relation: reqEnum('relation', ['son', 'wife', 'daughter']),
    hra_status: reqEnum('HRA details', ['in_quarter', 'no_quarter']),
    held_quarter_type: z.preprocess((v) => (v === '' ? undefined : v), z.enum(QUARTER_TYPES).optional()),
    held_quarter_no: optStr('quarter no. held', 50), held_colony: optStr('colony of the quarter held', 255),
    salary_day: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number().int().min(1).max(31).optional()),
    salary_tour: optStr('tour', 100),
    sub_incharge_name: reqStr('name of the sub-ordinate incharge', 255),
    undertaking_accepted: bool,
  })
  .superRefine((d, ctx) => {
    const add = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (!d.no_other_quarter) add('no_other_quarter', 'Certify that you are not in occupation of any other Railway quarter (or leave it for the quarter you will vacate in (iv)).');
    if (!d.no_own_house) add('no_own_house', 'Certify that you have no own house in Delhi Area or its adjoining Municipalities.');
    if (!d.undertaking_accepted) add('undertaking_accepted', 'Accept the undertaking.');
    if (d.hra_status === 'in_quarter') for (const [f, l] of [['held_quarter_type', 'quarter type'], ['held_quarter_no', 'quarter no.'], ['held_colony', 'colony']]) if (!d[f]) add(f, `The ${l} you already hold is required.`);
    if (d.garage_no && !d.garage_at) add('garage_at', 'Say where the garage is.');
  });

const canFillPossession = (a) => ['accepted', 'possession_taken'].includes(a.status);

async function possessionContext(req) {
  const a = await loadAllotment(req.params.id);
  const isOwner = a.employee_profile_id === req.user.profile?.id;
  abortUnless(isOwner || isStaff(req.user));
  const quarter = await find('quarters', a.quarter_id);
  const slipRow = await first('SELECT * FROM possession_slips WHERE allotment_id = ?', [a.id]);
  return { a, isOwner, quarter, slipRow, slip: slipRow ? JSON.parse(slipRow.data) : null };
}

// GET /api/allotments/:id/possession-form
router.get('/allotments/:id/possession-form', async (req, res) => {
  const { a, isOwner, quarter, slipRow, slip } = await possessionContext(req);
  const p = await find('employee_profiles', a.employee_profile_id);
  const u = await find('users', p.user_id);
  res.json({
    submitted: !!slipRow,
    submitted_at: slipRow?.updated_at ?? null,
    editable: isOwner && canFillPossession(a),
    allotment: { id: a.id, allotment_order_no: a.allotment_order_no, status: a.status, offered_at: a.offered_at },
    quarter: { quarter_number: quarter.quarter_number, quarter_type: quarter.quarter_type, colony_name: quarter.colony_name },
    employee: {
      name: u.name, father_name: p.father_name, designation: p.designation, grade_pay: p.grade_pay, pay_level: p.pay_level, date_of_birth: p.date_of_birth,
      date_of_appointment: p.date_of_appointment, hrms_id: p.hrms_id, mobile: u.mobile, email: u.email,
      present_quarter: ['govt_quarter', 'govt_quarter_outside_delhi'].includes(p.address_type) ? { type: p.quarter_type, colony: p.quarter_colony, number: p.quarter_number } : null,
    },
    data: slip,
  });
});

// PUT /api/allotments/:id/possession-form
router.put('/allotments/:id/possession-form', async (req, res) => {
  const { a, isOwner, quarter, slipRow } = await possessionContext(req);
  abortUnless(isOwner, 403, 'Only the allottee fills these forms.');
  if (!canFillPossession(a)) throw new DomainError('These forms are filled for a quarter that is allotted to you.', 'allotment');
  const data = validate(possessionSchema, req.body);
  const p = await find('employee_profiles', a.employee_profile_id);
  const u = await find('users', p.user_id);
  const slip = {
    ...data,
    submitted_on: todayStr(),
    letter_no: a.allotment_order_no,
    letter_date: String(a.offered_at ?? '').slice(0, 10),
    quarter: { quarter_number: quarter.quarter_number, quarter_type: quarter.quarter_type, colony_name: quarter.colony_name },
    employee: {
      name: u.name, father_name: p.father_name, designation: p.designation, grade_pay: p.grade_pay, pay_level: p.pay_level, date_of_birth: p.date_of_birth,
      date_of_appointment: p.date_of_appointment, hrms_id: p.hrms_id, mobile: u.mobile, email: u.email,
    },
  };
  if (slipRow) await update('possession_slips', slipRow.id, { data: JSON.stringify(slip), submitted_by: req.user.id });
  else await insert('possession_slips', { allotment_id: a.id, data: JSON.stringify(slip), submitted_by: req.user.id });
  await audit('allotment.possession_forms', subject('allotment', a.id), 'Possession forms submitted by the allottee');
  res.json({ message: 'Possession forms saved.' });
});

// GET /api/allotments/:id/possession-form/pdf - the three forms as one PDF (opens in the browser)
router.get('/allotments/:id/possession-form/pdf', async (req, res) => {
  const { a, slip } = await possessionContext(req);
  if (!slip) throw new HttpError(404, 'The possession forms have not been filled yet.');
  const pdf = await buildPossessionPdf({ slip, allotment: a });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="possession-forms-${a.id}.pdf"`);
  res.send(pdf);
});

// POST /api/allotments/:id/possession
router.post('/allotments/:id/possession', requirePermission('allotment.possession'), async (req, res) => {
  const a = await loadAllotment(req.params.id);
  if (a.status !== 'accepted') throw new DomainError('Possession can only be recorded for an allotted quarter that has not been taken yet.', 'allotment');
  await takePossession(a, req.user);
  res.json({ message: 'Possession recorded; occupancy started.' });
});

export default router;

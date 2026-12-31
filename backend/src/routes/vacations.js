import { Router } from 'express';
import { z } from 'zod';
import { find, first, query } from '../db.js';
import { previousDetails } from '../services/previousDetails.js';
import { govtQuarterOfProfile } from '../services/vacations.js';
import { ALL_STAFF_ROLES, CLEARANCE_STEPS, QUARTER_TYPES, INVENTORY_CONDITIONS, INVENTORY_ITEMS, LEGACY_VACATION_TRIGGERS, STEP_FOR_ROLE, VACATION_TRIGGERS, VACATION_TRIGGER_LABELS, stepLabel } from '../domain.js';
import { initiateVacation, actOnClearance } from '../services/vacations.js';
import { buildVacationFormPdf } from '../services/formPdfs.js';
import { DomainError, HttpError, aadhaarField, abortUnless, bool, idParam, optDate, optNum, optStr, reqDate, reqEnum, reqStr, validate } from '../utils/http.js';
import { paginate } from '../utils/paginate.js';

const router = Router();

const norm = (x) => String(x ?? '').trim().toLowerCase();
const sameQuarter = (a, b) => norm(a.quarter_number) === norm(b.quarter_number) && norm(a.colony_name) === norm(b.colony_name);

const officerDataOf = (profile) => { try { return profile.officer_data ? JSON.parse(profile.officer_data) : null; } catch { return null; } };

const myStepOf = (u) => Object.entries(STEP_FOR_ROLE).find(([role]) => u.hasRole(role))?.[1] ?? null;

// The Quarter Vacation Form (Delhi Area Allotment Committee). The employee's own details (name, designation, pay, dates, HRMS ID,
// mobile, e-mail) are taken from the profile and kept with the request as they were on the day.
const createSchema = z
  .object({
    // either an allotment of the system ... or the government quarter the employee named in the profile (not in the system's allotments)
    allotment_id: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().int().min(1).optional()),
    own_quarter: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.object({
      quarter_type: reqEnum('quarter type', QUARTER_TYPES),
      colony_name: reqStr('colony', 255),
      quarter_number: reqStr('quarter number', 50),
    }).optional()),
    trigger: reqEnum('reason of vacation', [...VACATION_TRIGGERS, ...LEGACY_VACATION_TRIGGERS]),
    requested_vacation_date: reqDate('date of vacation'),
    reason: optStr('reason', 1000),
    allotted_on_account_of: reqStr('allotted on account of', 255),
    no_unauthorized_construction: bool,
    electric_checked_by: optStr('electric staff of SSE', 255),
    electric_checked_on: optDate('electric check date'),
    transfer_status: reqEnum('transfer details', ['never', 'transferred']),
    transferred_on: optDate('date of transfer out of Delhi area'),
    relieved_on: optDate('date of relief'),
    relieved_shift: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['FN', 'AN'], { error: 'Choose FN or AN.' }).optional()),
    retirement_date: optDate('date of retirement'),
    office_address: reqStr('office address', 500),
    bill_unit_no: reqStr('bill unit no.', 50),
    bill_preparing_authority: reqStr('bill preparing authority', 255),
    pf_account_no: reqStr('P.F. account no.', 25).pipe(z.string().regex(/^[A-Za-z0-9/-]+$/, 'The P.F. account no. may have only letters, digits, / and -.')),
    aadhaar_no: aadhaarField(),
    igl_noc: reqStr('IGL NOC no.', 100),
    postal_address: reqStr('postal address', 500),
  })
  .superRefine((d, ctx) => {
    const need = (field, label) => { if (!d[field]) ctx.addIssue({ code: 'custom', path: [field], message: `The ${label} field is required.` }); };
    if (!d.allotment_id && !d.own_quarter) ctx.addIssue({ code: 'custom', path: ['allotment_id'], message: 'Choose the quarter you are vacating.' });
    if (d.allotment_id && d.own_quarter) ctx.addIssue({ code: 'custom', path: ['allotment_id'], message: 'Choose one quarter only.' });
    if (!d.no_unauthorized_construction) ctx.addIssue({ code: 'custom', path: ['no_unauthorized_construction'], message: 'Certify that no un-authorized construction was made in, around or adjoining the quarter.' });
    if (d.transfer_status === 'transferred') { need('transferred_on', 'date of transfer'); need('relieved_on', 'date of relief'); need('relieved_shift', 'FN / AN'); }
    if (d.trigger === 'eviction') need('reason', 'reason of vacation');
    if (d.electric_checked_by && !d.electric_checked_on) need('electric_checked_on', 'electric check date');
  });

const actSchema = z.object({
  step: reqEnum('step', Object.keys(CLEARANCE_STEPS)),
  decision: reqEnum('decision', ['approve', 'reject']),
  meter_reading: optNum('meter reading', { min: 0 }),
  dues_amount: optNum('dues amount', { min: 0 }),
  has_damage: bool,
  keys_received: bool,
  remarks: optStr('remarks', 1000),
  // The Inventory Form of the inspection (fittings and fixtures at vacation, with the damage charges)
  inventory: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.object({
      items: z.array(z.object({
        name: z.enum(INVENTORY_ITEMS),
        quantity: z.coerce.number().int().min(0).max(999),
        condition: z.enum(INVENTORY_CONDITIONS),
        remarks: optStr('item remarks', 200),
      })).max(INVENTORY_ITEMS.length),
      all_complete: bool,
      damage_charges: optNum('damage charges', { min: 0 }),
      remarks: optStr('inventory remarks', 1000),
    }).optional(),
  ),
});

const loadVacation = async (id) => {
  const v = await find('vacation_requests', idParam(id));
  if (!v) throw new HttpError(404, 'Not found.');
  return v;
};

// GET /api/vacations?mine_to_action=1
router.get('/', async (req, res) => {
  const user = req.user;
  const myStep = myStepOf(user);
  const isStaff = user.hasRole(...ALL_STAFF_ROLES);
  const where = [];
  const params = [];
  if (!isStaff) { where.push('v.employee_profile_id = ?'); params.push(user.profile?.id ?? 0); }
  if (['1', 'true'].includes(String(req.query.mine_to_action)) && myStep) {
    where.push("v.status = 'in_clearance'", 'v.current_step = ?');
    params.push(myStep);
  }

  const result = await paginate(req, {
    perPage: 15,
    select: `v.id, v.reference_no, v.trigger, v.requested_vacation_date, v.status, v.current_step,
             COALESCE(q.quarter_number, JSON_UNQUOTE(JSON_EXTRACT(v.form_data, '$.quarter_number'))) AS quarter_number, u.name AS employee_name`,
    from: `vacation_requests v
           LEFT JOIN quarters q ON q.id = v.quarter_id
           JOIN employee_profiles p ON p.id = v.employee_profile_id
           JOIN users u ON u.id = p.user_id`,
    where,
    params,
    orderBy: 'v.id DESC',
    map: (r) => ({ ...r, current_step_label: r.current_step ? stepLabel(r.current_step) : null }),
  });
  res.json({ ...result, is_staff: isStaff, my_step: myStep });
});

// GET /api/vacations/options  - allotments the employee may vacate + trigger list
router.get('/options', async (req, res) => {
  const profile = req.user.profile;
  const allotments = profile
    ? await query(
        `SELECT al.id, al.allotment_order_no, al.possession_date, q.quarter_number, q.quarter_type, q.colony_name
           FROM allotments al JOIN quarters q ON q.id = al.quarter_id
          WHERE al.employee_profile_id = ? AND al.status IN ('possession_taken','accepted')
            AND NOT EXISTS (SELECT 1 FROM vacation_requests v WHERE v.allotment_id = al.id AND v.status <> 'rejected')
            AND NOT EXISTS (SELECT 1 FROM possession_slips ps WHERE ps.allotment_id = al.id AND ps.status IN ('submitted', 'approved'))
          ORDER BY al.id`,
        [profile.id],
      )
    : [];
  // the government quarter named in the profile, when the system has no allotment for it (the employee already lived there)
  let ownQuarter = null;
  const declared = profile ? govtQuarterOfProfile(profile) : null;
  if (declared) {
    const clash = declared.quarter_number && allotments.some((a) => sameQuarter(a, declared));
    const open = await first('SELECT id FROM vacation_requests WHERE employee_profile_id = ? AND allotment_id IS NULL AND status <> ?', [profile.id, 'rejected']);
    if (!clash && !open) ownQuarter = declared;
  }
  res.json({
    allotments,
    own_quarter: ownQuarter,
    has_open_own_request: !!(declared && !ownQuarter && !(declared.quarter_number && allotments.some((a) => sameQuarter(a, declared)))),
    previous: profile ? await previousDetails(profile.id) : null,
    triggers: VACATION_TRIGGERS.map((t) => ({ value: t, label: VACATION_TRIGGER_LABELS[t] })),
    employee: profile && {
      name: req.user.name, father_name: profile.father_name, designation: profile.designation, department: profile.department,
      grade_pay: profile.grade_pay ?? officerDataOf(profile)?.grade_pay ?? null, pay_level: profile.pay_level ?? officerDataOf(profile)?.pay_level ?? null, date_of_birth: profile.date_of_birth, date_of_appointment: profile.date_of_appointment,
      retirement_date: profile.retirement_date, hrms_id: profile.hrms_id, mobile: req.user.mobile, email: req.user.email,
      // a gazetted employee has no address in the profile: the government quarter they live in is their postal address
      current_address: profile.current_address || (declared?.quarter_number ? `Quarter ${declared.quarter_number}, ${declared.colony_name} (Type ${declared.quarter_type}) - Govt. Quarter` : ''),
    },
  });
});

// POST /api/vacations
router.post('/', async (req, res) => {
  const profile = req.user.profile;
  const data = validate(createSchema, req.body);

  let allotment = null;
  let quarter = null;
  if (data.allotment_id) {
    allotment = await find('allotments', data.allotment_id);
    if (!allotment) throw new DomainError('The selected allotment is invalid.', 'allotment_id');
    abortUnless(allotment.employee_profile_id === profile?.id);
    if (!['possession_taken', 'accepted'].includes(allotment.status)) {
      throw new DomainError('This allotment cannot be vacated.', 'allotment_id');
    }
    if (await first("SELECT id FROM vacation_requests WHERE allotment_id = ? AND status <> 'rejected'", [allotment.id])) {
      throw new DomainError('A vacation request already exists for this allotment.', 'allotment_id');
    }
    if (await first("SELECT id FROM possession_slips WHERE allotment_id = ? AND status IN ('submitted', 'approved')", [allotment.id])) {
      throw new DomainError('Your possession slip request for this quarter is still in progress. Vacate after it is finished.', 'allotment_id');
    }
    quarter = await find('quarters', allotment.quarter_id);
  } else {
    // a government quarter the employee named in the profile
    abortUnless(profile && govtQuarterOfProfile(profile), 403, 'Your profile does not say that you live in a government quarter.');
    if (await first('SELECT id FROM vacation_requests WHERE employee_profile_id = ? AND allotment_id IS NULL AND status <> ?', [profile.id, 'rejected'])) {
      throw new DomainError('A vacation request for your present quarter already exists.', 'own_quarter');
    }
    const oq = data.own_quarter;
    // the same quarter in the quarter master (when it is there) is the one that is freed at the end
    quarter = await first('SELECT * FROM quarters WHERE quarter_number = ? AND colony_name = ? AND quarter_type = ? LIMIT 1', [oq.quarter_number, oq.colony_name, oq.quarter_type]);
    if (quarter) {
      const held = await first("SELECT employee_profile_id FROM allotments WHERE quarter_id = ? AND status IN ('accepted', 'possession_taken')", [quarter.id]);
      if (held) {
        throw new DomainError(held.employee_profile_id === profile.id ? 'This quarter was allotted to you through the system: vacate it from your allotment.' : 'This quarter is allotted to somebody else in the system. Please meet the Quarter Clerk.', 'own_quarter');
      }
    }
  }

  // the form as submitted: what the employee typed + their details from the profile as they are today
  const { allotment_id, own_quarter, trigger, requested_vacation_date, reason, ...entered } = data;
  const formData = {
    ...entered,
    quarter_number: quarter?.quarter_number ?? own_quarter?.quarter_number ?? null,
    quarter_type: quarter?.quarter_type ?? own_quarter?.quarter_type ?? null,
    colony_name: quarter?.colony_name ?? own_quarter?.colony_name ?? null,
    allotment_order_no: allotment?.allotment_order_no ?? null,
    allotted_on: allotment?.possession_date ?? null,
    declared_in_profile: !allotment,
    employee: {
      name: req.user.name, father_name: profile.father_name, designation: profile.designation, department: profile.department,
      grade_pay: profile.grade_pay ?? officerDataOf(profile)?.grade_pay ?? null, pay_level: profile.pay_level ?? officerDataOf(profile)?.pay_level ?? null, date_of_birth: profile.date_of_birth,
      date_of_appointment: profile.date_of_appointment, date_of_retirement: data.retirement_date ?? profile.retirement_date ?? null,
      hrms_id: profile.hrms_id, mobile: req.user.mobile, email: req.user.email,
    },
  };
  const vacation = await initiateVacation(allotment, { trigger, requested_vacation_date, reason, form_data: formData, employee_profile_id: profile.id, quarter_id: quarter?.id ?? null });
  res.status(201).json({
    id: vacation.id,
    message: `Vacation request ${vacation.reference_no} started. Clearance workflow initiated.`,
  });
});

// GET /api/vacations/:id/pdf - the Quarter Vacation Form + the Inventory Form as a PDF
router.get('/:id/pdf', async (req, res) => {
  const v = await loadVacation(req.params.id);
  abortUnless(v.employee_profile_id === req.user.profile?.id || req.user.hasRole(...ALL_STAFF_ROLES));
  const pdf = await buildVacationFormPdf({ vacation: v, form: v.form_data ? JSON.parse(v.form_data) : null, inventory: v.inventory ? JSON.parse(v.inventory) : null });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${v.reference_no}.pdf"`);
  res.send(pdf);
});

// GET /api/vacations/:id
router.get('/:id', async (req, res) => {
  const v = await loadVacation(req.params.id);
  const isOwner = v.employee_profile_id === req.user.profile?.id;
  abortUnless(isOwner || req.user.hasRole(...ALL_STAFF_ROLES));

  const quarter = v.quarter_id ? await find('quarters', v.quarter_id) : null;
  const owner = await first('SELECT u.name FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?', [v.employee_profile_id]);
  const allotment = v.allotment_id ? await first('SELECT id, allotment_order_no FROM allotments WHERE id = ?', [v.allotment_id]) : null;
  const clearances = await query(
    `SELECT c.*, u.name AS handler_name FROM vacation_clearances c
       LEFT JOIN users u ON u.id = c.handled_by WHERE c.vacation_request_id = ? ORDER BY c.sequence`,
    [v.id],
  );
  const certificates = await query(
    `SELECT id, type, number, issued_at, is_signed FROM certificates
      WHERE certifiable_type = 'vacation_request' AND certifiable_id = ? ORDER BY id`,
    [v.id],
  );

  res.json({
    is_owner: isOwner,
    vacation: {
      ...v,
      form_data: undefined,
      inventory: undefined,
      employee_name: owner?.name ?? null,
      current_step_label: v.current_step ? stepLabel(v.current_step) : null,
    },
    form: v.form_data ? JSON.parse(v.form_data) : null, // the Quarter Vacation Form as submitted
    inventory: v.inventory ? JSON.parse(v.inventory) : null, // the Inventory Form (once the quarter is inspected)
    quarter: quarter ? { id: quarter.id, quarter_number: quarter.quarter_number } : { id: null, quarter_number: v.form_data ? JSON.parse(v.form_data).quarter_number ?? null : null },
    allotment,
    clearances: clearances.map((c) => ({
      ...c,
      has_damage: c.has_damage === null ? null : !!c.has_damage,
      label: stepLabel(c.step),
      authorised_role: CLEARANCE_STEPS[c.step].role,
    })),
    certificates: certificates.map((c) => ({ ...c, is_signed: !!c.is_signed })),
  });
});

// POST /api/vacations/:id/act  - act on a clearance step (department users)
router.post('/:id/act', async (req, res) => {
  const v = await loadVacation(req.params.id);
  const data = validate(actSchema, req.body);

  // The user must hold the permission mapped to this step.
  abortUnless(
    req.user.hasOwnPermission(`vacation.${data.step}`),
    403,
    `You are not authorised to act on the ${stepLabel(data.step)} step.`,
  );

  // a rejection always gives its reason (the employee reads it)
  if (data.decision === 'reject' && !data.remarks) throw new DomainError('Give the reason for rejecting this request.', 'remarks');

  await actOnClearance(v, data.step, req.user, data.decision === 'approve', {
    meter_reading: data.meter_reading ?? null,
    dues_amount: data.dues_amount ?? null,
    has_damage: data.has_damage,
    keys_received: data.keys_received,
    remarks: data.remarks ?? null,
    inventory: data.inventory ?? null,
  });
  res.json({ message: `${stepLabel(data.step)} ${data.decision === 'approve' ? 'approved.' : 'rejected.'}` });
});

export default router;

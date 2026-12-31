import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { find, first, insert, query, update } from '../db.js';
import { KEY_SOURCES, LETTER_ISSUERS, POSSESSION_STATUSES, QUARTER_TYPES } from '../domain.js';
import { requireApplicant, requireOwnPermission } from '../middleware/auth.js';
import { audit, subject } from '../services/audit.js';
import { buildPossessionPdf } from '../services/formPdfs.js';
import { officerProfileMissing } from '../services/officerProfile.js';
import { buildPossessionSlipPdf } from '../services/possessionSlipPdf.js';
import { validSignaturePng } from '../services/signatureImage.js';
import { previousDetails } from '../services/previousDetails.js';
import * as applications from '../services/applications.js';
import * as possession from '../services/possession.js';
import { missingProfileFields } from '../services/profile.js';
import { todayStr, nowStr } from '../utils/dates.js';
import { parseJson } from '../utils/helpers.js';
import { DomainError, HttpError, aadhaarField, abortUnless, bool, idParam, optDate, optStr, reqDate, reqEnum, reqStr, validate } from '../utils/http.js';
import { like, paginate } from '../utils/paginate.js';
import { ALLOWED, upload } from './applications.js';

const router = Router();
const isStaff = (u) => u.hasRole('quarter_clerk', 'sse_estate', 'super_admin');

// ---- the forms the employee fills: Possession Slip + Identity Slip + Undertaking ----
const formShape = {
  father_name: reqStr("father's / husband's name", 255),
  possession_from: reqDate('date of possession'),
  possession_session: z.preprocess((v) => (v === '' || v == null ? 'FN' : v), reqEnum('forenoon / afternoon', ['FN', 'AN'])),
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
  // the Identity Slip details are no longer asked on the form (the printed Identity Slip is completed by hand); older requests still carry them
  relation: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['son', 'wife', 'daughter']).optional()),
  hra_status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['in_quarter', 'no_quarter']).optional()),
  held_quarter_type: z.preprocess((v) => (v === '' ? undefined : v), z.enum(QUARTER_TYPES).optional()),
  held_quarter_no: optStr('quarter no. held', 50), held_colony: optStr('colony of the quarter held', 255),
  salary_day: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number().int().min(1).max(31).optional()),
  salary_tour: optStr('tour', 100),
  sub_incharge_name: optStr('name of the sub-ordinate incharge', 255),
  undertaking_accepted: bool,
};
// the employee picks who issued the letter: Divisional, Medical, HQ or RPF (DAHC slips are the ones allotted through this system)
const LETTER_SOURCES = Object.fromEntries(Object.entries(LETTER_ISSUERS).filter(([k]) => k !== 'dahc'));
const letterShape = {
  letter_issuer: reqEnum('allotment letter issued by', Object.keys(LETTER_SOURCES)),
  letter_no: reqStr('allotment letter no.', 100),
  letter_date: reqDate('allotment letter date'),
  quarter_colony: reqStr('colony', 255),
  quarter_number: reqStr('quarter number', 50),
  quarter_type: reqEnum('quarter type', QUARTER_TYPES),
};
const checkForm = (d, ctx) => {
  const add = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (!d.no_other_quarter) add('no_other_quarter', 'Certify that you are not in occupation of any other Railway quarter (or leave it for the quarter you will vacate in (iv)).');
  if (!d.no_own_house) add('no_own_house', 'Certify that you have no own house in Delhi Area or its adjoining Municipalities.');
  if (!d.undertaking_accepted) add('undertaking_accepted', 'Accept the undertaking.');
  if (d.hra_status === 'in_quarter') for (const [f, l] of [['held_quarter_type', 'quarter type'], ['held_quarter_no', 'quarter no.'], ['held_colony', 'colony']]) if (!d[f]) add(f, `The ${l} you already hold is required.`);
  if (d.garage_no && !d.garage_at) add('garage_at', 'Say where the garage is.');
  if (d.letter_date && d.letter_date > todayStr()) add('letter_date', 'The allotment letter cannot be dated in the future.');
};
const systemSchema = z.object(formShape).superRefine(checkForm);
const letterSchema = z.object({ ...formShape, ...letterShape }).superRefine(checkForm);

const chargesSchema = z.object({
  wef: reqDate('date the deductions start (w.e.f.)'),
  rent: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number({ error: 'The rent is required.' }).min(0).max(1000000)),
  water: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number({ error: 'The water charges are required (0 if none).' }).min(0).max(1000000)),
  lawn: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number({ error: 'The lawn charges are required (0 if none).' }).min(0).max(1000000)),
  change_from: optStr('change from', 255),
  sse_ps: optStr('SSE/PS', 255),
});

// the keys of the quarter: who handed them over and on which day (required before the slip is signed)
const keysShape = {
  keys_from: reqEnum('who handed over the keys', Object.keys(KEY_SOURCES)),
  keys_on: reqDate('date the keys were handed over'),
};
const keysDateCheck = (date) => { if (date > todayStr()) throw new DomainError('The keys cannot be handed over on a future date.', 'keys_on'); };
const signSchema = chargesSchema.extend(keysShape);

const approveSchema = z.object({
  quarter: z.object({ quarter_number: reqStr('quarter number', 50), colony_name: z.string().trim().max(255).optional().default(''), quarter_type: reqEnum('quarter type', QUARTER_TYPES) }).optional(),
  override: bool,
});

const loadSlip = async (id) => {
  const s = await find('possession_slips', idParam(id));
  if (!s) throw new HttpError(404, 'Not found.');
  return s;
};
const letterDocument = (slipId) => first("SELECT id, original_name, size, mime FROM documents WHERE documentable_type = 'possession' AND documentable_id = ? AND category = 'allotment_letter' ORDER BY id DESC LIMIT 1", [slipId]);

async function profileMissing(req) {
  const profile = req.user.profile;
  if (req.user.hasRole('officer')) return officerProfileMissing(profile);
  return missingProfileFields(profile);
}

/** Store the uploaded allotment letter against the request. */
async function saveLetter(slipId, file, user) {
  if (!file) return;
  const hash = crypto.createHash('sha256').update(await fsp.readFile(file.path)).digest('hex');
  await insert('documents', {
    documentable_type: 'possession', documentable_id: slipId, category: 'allotment_letter', title: file.originalname, original_name: file.originalname,
    path: `application_documents/${file.filename}`, disk: 'local', mime: ALLOWED[path.extname(file.originalname).toLowerCase()] ?? file.mimetype, size: file.size, hash, uploaded_by: user.id,
  });
}
const dropFile = (file) => (file ? fsp.unlink(file.path).catch(() => {}) : null);

/** The row's own columns and the JSON snapshot that goes with them, from a validated form. */
function buildSlip({ source, form, profile, user, allotment, quarter }) {
  const snapshot = possession.employeeSnapshot(profile, user);
  snapshot.father_name = form.father_name;
  const { quarter_colony, quarter_number, quarter_type, letter_issuer, letter_no, letter_date, ...rest } = form;
  const isLetter = source === 'letter';
  const named = isLetter ? { quarter_number, colony_name: quarter_colony, quarter_type } : { quarter_number: quarter.quarter_number, colony_name: quarter.colony_name, quarter_type: quarter.quarter_type };
  const issuer = isLetter ? letter_issuer : 'dahc';
  const no = isLetter ? letter_no : allotment.allotment_order_no;
  const date = isLetter ? letter_date : String(allotment.offered_at ?? '').slice(0, 10);
  const data = { ...rest, submitted_on: todayStr(), letter_issuer: issuer, letter_no: no, letter_date: date, quarter: named, employee: snapshot };
  return {
    data,
    columns: { source, data: JSON.stringify(data), letter_issuer: issuer, letter_no: no, letter_date: date || null, quarter_data: isLetter ? JSON.stringify(named) : null },
  };
}

// GET /api/possession-requests/options  - what the employee can do (apply for a possession slip)
router.get('/options', async (req, res) => {
  const profile = req.user.profile;
  if (!profile) return res.json({ can_apply: false, block: 'You have no employee profile.', missing: [], allotments: [], requests: [] });
  const missing = await profileMissing(req);
  const block = req.user.hasRole('super_admin') ? 'The super admin does not apply for a possession slip.' : await possession.applyBlock(profile);
  const allotments = await query(
    `SELECT al.id, al.allotment_order_no, al.offered_at, al.status, q.quarter_number, q.quarter_type, q.colony_name,
            s.id AS request_id, s.status AS request_status
       FROM allotments al JOIN quarters q ON q.id = al.quarter_id LEFT JOIN possession_slips s ON s.allotment_id = al.id
      WHERE al.employee_profile_id = ? AND al.status = 'accepted' ORDER BY al.id DESC`,
    [profile.id],
  );
  const requests = await query('SELECT id, status, source, submitted_at, slip_no FROM possession_slips WHERE employee_profile_id = ? ORDER BY id DESC', [profile.id]);
  res.json({
    can_apply: missing.length === 0 && !block,
    missing,
    block,
    allotments,
    requests,
    employee: possession.employeeSnapshot(profile, req.user),
    previous: await previousDetails(profile.id),
    letter_issuers: LETTER_SOURCES,
  });
});

// POST /api/possession-requests  - apply for the possession slip. multipart: the forms, and for a quarter allotted outside the system also the letter (file "letter")
router.post('/', requireApplicant, upload.single('letter'), async (req, res) => {
  const file = req.file;
  try {
    const profile = req.user.profile;
    abortUnless(profile, 422, 'You have no employee profile.');
    const missing = await profileMissing(req);
    if (missing.length) throw new DomainError(`Please complete your profile first (missing: ${missing.join(', ')}).`, 'profile');
    const allotmentId = req.body.allotment_id ? idParam(req.body.allotment_id) : null;
    let slipId;
    if (allotmentId) {
      const allotment = await find('allotments', allotmentId);
      if (!allotment || allotment.employee_profile_id !== profile.id) throw new HttpError(404, 'Not found.');
      if (allotment.status !== 'accepted') throw new DomainError('The possession slip is asked for a quarter that is allotted to you and not yet taken.', 'allotment');
      if (await first('SELECT id FROM possession_slips WHERE allotment_id = ?', [allotment.id])) throw new DomainError('A possession slip request already exists for this quarter. Open it from "Possession Slip".', 'allotment');
      const form = validate(systemSchema, req.body);
      const quarter = await find('quarters', allotment.quarter_id);
      const { columns } = buildSlip({ source: 'system', form, profile, user: req.user, allotment, quarter });
      slipId = await insert('possession_slips', { ...columns, allotment_id: allotment.id, employee_profile_id: profile.id, status: 'submitted', submitted_by: req.user.id, submitted_at: nowStr() });
    } else {
      const block = await possession.applyBlock(profile);
      if (block) throw new DomainError(block, 'possession');
      const form = validate(letterSchema, req.body);
      if (!file) throw new HttpError(422, 'Attach the allotment letter.', { letter: ['Attach the allotment letter (PDF, JPG or PNG).'] });
      const { columns } = buildSlip({ source: 'letter', form, profile, user: req.user });
      slipId = await insert('possession_slips', { ...columns, allotment_id: null, employee_profile_id: profile.id, status: 'submitted', submitted_by: req.user.id, submitted_at: nowStr() });
    }
    await saveLetter(slipId, file, req.user);
    await audit('possession.request', subject('possession_slip', slipId), 'Possession slip requested by the employee');
    await possession.notifyReviewers({ id: slipId }, req.user.name);
    res.status(201).json({ id: slipId, message: 'Your request for the possession slip has been sent to the SSE/Estate.' });
  } catch (err) {
    await dropFile(file);
    throw err;
  }
});

// GET /api/possession-requests
router.get('/', async (req, res) => {
  const staff = isStaff(req.user);
  const where = [];
  const params = [];
  if (!staff) { where.push('s.employee_profile_id = ?'); params.push(req.user.profile?.id ?? 0); }
  if (POSSESSION_STATUSES.includes(String(req.query.status))) { where.push('s.status = ?'); params.push(String(req.query.status)); }
  if (['system', 'letter'].includes(String(req.query.source))) { where.push('s.source = ?'); params.push(String(req.query.source)); }
  if (req.query.q) {
    where.push('(u.name LIKE ? OR p.employee_id LIKE ? OR p.hrms_id LIKE ? OR s.letter_no LIKE ? OR s.slip_no LIKE ?)');
    const l = like(req.query.q);
    params.push(l, l, l, l, l);
  }
  const result = await paginate(req, {
    perPage: 15,
    select: `s.id, s.status, s.source, s.submitted_at, s.letter_issuer, s.letter_no, s.letter_date, s.slip_no, s.signed_at,
             u.name AS employee_name, p.employee_id, p.hrms_id, p.designation,
             COALESCE(q.quarter_number, JSON_UNQUOTE(JSON_EXTRACT(s.quarter_data, '$.quarter_number'))) AS quarter_number,
             COALESCE(q.quarter_type, JSON_UNQUOTE(JSON_EXTRACT(s.quarter_data, '$.quarter_type'))) AS quarter_type,
             COALESCE(q.colony_name, JSON_UNQUOTE(JSON_EXTRACT(s.quarter_data, '$.colony_name'))) AS colony_name`,
    from: `possession_slips s JOIN employee_profiles p ON p.id = s.employee_profile_id JOIN users u ON u.id = p.user_id
           LEFT JOIN allotments al ON al.id = s.allotment_id LEFT JOIN quarters q ON q.id = al.quarter_id`,
    where,
    params,
    orderBy: "FIELD(s.status, 'submitted', 'approved', 'rejected', 'signed'), s.submitted_at DESC, s.id DESC",
  });
  let counts = null;
  if (staff) {
    counts = Object.fromEntries(POSSESSION_STATUSES.map((s) => [s, 0]));
    for (const r of await query('SELECT status, COUNT(*) AS n FROM possession_slips GROUP BY status')) counts[r.status] = Number(r.n);
  }
  res.json({ ...result, is_staff: staff, statuses: POSSESSION_STATUSES, letter_issuers: LETTER_ISSUERS, counts });
});

/** Who may see the request, and the row. */
async function accessible(req) {
  const s = await loadSlip(req.params.id);
  const isOwner = s.employee_profile_id === req.user.profile?.id;
  abortUnless(isOwner || isStaff(req.user));
  return { s, isOwner };
}

// GET /api/possession-requests/:id
router.get('/:id', async (req, res) => {
  const { s, isOwner } = await accessible(req);
  const data = parseJson(s.data) ?? {};
  const profile = await find('employee_profiles', s.employee_profile_id);
  const owner = await first('SELECT name, email, mobile FROM users WHERE id = ?', [profile.user_id]);
  const allotment = s.allotment_id ? await find('allotments', s.allotment_id) : null;
  const quarter = allotment ? await find('quarters', allotment.quarter_id) : null;
  const named = parseJson(s.quarter_data);
  const reviewer = s.reviewed_by ? await first('SELECT name FROM users WHERE id = ?', [s.reviewed_by]) : null;
  const signer = parseJson(s.signer_snapshot);
  const canReview = req.user.hasOwnPermission('possession.review');
  const myStored = canReview ? await first('SELECT 1 AS ok FROM user_signatures WHERE user_id = ?', [req.user.id]) : null;
  res.json({
    request: {
      id: s.id, status: s.status, source: s.source, submitted_at: s.submitted_at, reject_reason: s.reject_reason, reviewed_at: s.reviewed_at, reviewed_by: reviewer?.name ?? null,
      letter_issuer: s.letter_issuer, letter_no: s.letter_no, letter_date: s.letter_date,
      slip_no: s.slip_no, slip_date: s.slip_date, signed_at: s.signed_at, keys_handed_on: s.keys_handed_on, keys_handed_from: s.keys_handed_from, keys_handed_from_label: KEY_SOURCES[s.keys_handed_from] ?? null, signed_by: signer?.name ?? null, verification_code: s.verification_code,
      charges: parseJson(s.charges),
    },
    form: { ...data, letter_issuer: s.letter_issuer, letter_no: s.letter_no, letter_date: s.letter_date },
    employee: { ...(data.employee ?? {}), name: owner?.name, employee_id: profile.employee_id, mobile: owner?.mobile, email: owner?.email },
    quarter: quarter ? { id: quarter.id, quarter_number: quarter.quarter_number, quarter_type: quarter.quarter_type, colony_name: quarter.colony_name, status: quarter.status } : (named ?? null),
    quarter_check: !isOwner && s.source === 'letter' && s.status === 'submitted' ? await possession.quarterCheck(named ?? {}) : null,
    allotment: allotment ? { id: allotment.id, allotment_order_no: allotment.allotment_order_no, status: allotment.status, possession_date: allotment.possession_date } : null,
    letter_file: await letterDocument(s.id),
    // the quarter they live in now (a Change / Alternate accommodation): it goes into "Change from" of the slip
    held_quarter: !isOwner && ['submitted', 'approved'].includes(s.status) ? await applications.heldQuarter(profile) : null,
    is_owner: isOwner,
    can_edit: isOwner && ['rejected', 'submitted'].includes(s.status),
    can_review: canReview && s.status === 'submitted',
    can_sign: canReview && s.status === 'approved',
    can_record_keys: canReview && s.status === 'signed',
    key_sources: KEY_SOURCES,
    has_signature: !!myStored,
    pdf_available: s.status === 'signed' || (canReview && ['approved'].includes(s.status)),
  });
});

// POST /api/possession-requests/:id/resubmit  - the employee corrects a rejected (or not yet reviewed) request
router.post('/:id/resubmit', upload.single('letter'), async (req, res) => {
  const file = req.file;
  try {
    const s = await loadSlip(req.params.id);
    abortUnless(s.employee_profile_id === req.user.profile?.id, 403, 'Only the applicant can correct the request.');
    if (!['rejected', 'submitted'].includes(s.status)) throw new DomainError('This request can no longer be changed.', 'status');
    const profile = req.user.profile;
    const letter = s.source === 'letter';
    const form = validate(letter ? letterSchema : systemSchema, req.body);
    const allotment = s.allotment_id ? await find('allotments', s.allotment_id) : null;
    const quarter = allotment ? await find('quarters', allotment.quarter_id) : null;
    if (allotment && allotment.status !== 'accepted') throw new DomainError('Possession of this quarter has already been recorded.', 'allotment');
    if (letter && !file && !(await letterDocument(s.id))) throw new HttpError(422, 'Attach the allotment letter.', { letter: ['Attach the allotment letter (PDF, JPG or PNG).'] });
    const { columns } = buildSlip({ source: s.source, form, profile, user: req.user, allotment, quarter });
    const { source, ...rest } = columns;
    await update('possession_slips', s.id, { ...rest, status: 'submitted', submitted_at: nowStr(), reject_reason: null, reviewed_by: null, reviewed_at: null });
    await saveLetter(s.id, file, req.user);
    await audit('possession.resubmit', subject('possession_slip', s.id), 'Possession slip request corrected and sent again');
    await possession.notifyReviewers(s, req.user.name);
    res.json({ message: 'Your request has been sent to the SSE/Estate again.' });
  } catch (err) {
    await dropFile(file);
    throw err;
  }
});

// POST /api/possession-requests/:id/approve   { quarter?, override? }  - SSE/Estate
router.post('/:id/approve', requireOwnPermission('possession.review'), async (req, res) => {
  const s = await loadSlip(req.params.id);
  const body = validate(approveSchema, req.body ?? {});
  const approved = await possession.approveRequest(s, req.user, { quarter: body.quarter, override: body.override });
  res.json({ message: 'Approved. Fill in the charges and sign the slip.', id: approved.id });
});

// POST /api/possession-requests/:id/reject   { remarks }  - SSE/Estate
router.post('/:id/reject', requireOwnPermission('possession.review'), async (req, res) => {
  const s = await loadSlip(req.params.id);
  const { remarks } = validate(z.object({ remarks: reqStr('reason', 1000) }), req.body);
  await possession.rejectRequest(s, req.user, remarks);
  res.json({ message: 'Rejected. The employee has been told the reason and can apply again.' });
});

// POST /api/possession-requests/:id/sign   { wef, rent, water, lawn, change_from?, sse_ps?, keys_from, keys_on, signature? }  - SSE/Estate
router.post('/:id/sign', requireOwnPermission('possession.review'), async (req, res) => {
  const s = await loadSlip(req.params.id);
  const { keys_from, keys_on, ...charges } = validate(signSchema, req.body);
  keysDateCheck(keys_on);
  // the SSE/Estate signs on the slip with the mouse / finger (the drawn signature); without one the saved signature is used
  let image = req.body?.signature ? validSignaturePng(req.body.signature, 'signature') : null;
  if (!image) image = (await first('SELECT image FROM user_signatures WHERE user_id = ?', [req.user.id]))?.image ?? null;
  if (!image) throw new DomainError('Draw your signature in the box with the mouse first.', 'signature');
  const signed = await possession.signRequest(s, req.user, charges, image, { from: keys_from, on: keys_on });
  res.json({ message: `Slip ${signed.slip_no} signed. Possession recorded.`, slip_no: signed.slip_no });
});

// POST /api/possession-requests/:id/keys   { from, date }  - SSE/Estate corrects who handed over the keys / the day (the first entry is made when the slip is signed)
router.post('/:id/keys', requireOwnPermission('possession.review'), async (req, res) => {
  const s = await loadSlip(req.params.id);
  if (s.status !== 'signed') throw new DomainError('Record the key handover after the slip is signed.', 'status');
  const { from, date } = validate(z.object({ from: reqEnum('who handed over the keys', Object.keys(KEY_SOURCES)), date: reqDate('date the keys were handed over') }), req.body);
  keysDateCheck(date);
  await update('possession_slips', s.id, { keys_handed_on: date, keys_handed_from: from });
  await audit('possession.keys', subject('possession_slip', s.id), `Keys handed to the employee on ${date} (${KEY_SOURCES[from]})`);
  res.json({ message: 'Key handover recorded.', keys_handed_on: date, keys_handed_from: from });
});

/** The unsigned preview shows the charges the SSE/Estate has typed so far (they are only saved when the slip is signed). */
const draftCharges = (q) => ({ wef: q.wef || null, rent: q.rent ?? null, water: q.water ?? null, lawn: q.lawn ?? null, change_from: q.change_from || null, sse_ps: q.sse_ps || null });

async function slipPdf(req, res) {
  const { s } = await accessible(req);
  const data = parseJson(s.data) ?? {};
  const signed = s.status === 'signed';
  if (!signed) {
    abortUnless(req.user.hasOwnPermission('possession.review'), 403, 'The slip is shown after it is signed.');
    if (s.status !== 'approved') throw new HttpError(404, 'The slip is made when the request is approved.');
  }
  const allotment = s.allotment_id ? await find('allotments', s.allotment_id) : null;
  const quarter = allotment ? await find('quarters', allotment.quarter_id) : data.quarter;
  const pdf = await buildPossessionSlipPdf({ slip: s, data, quarter, charges: signed ? parseJson(s.charges) : draftCharges(req.query), signer: signed ? parseJson(s.signer_snapshot) : null });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="possession-slip-${s.slip_no ? s.slip_no.replace(/[^A-Za-z0-9]+/g, '-') : s.id}.pdf"`);
  res.send(pdf);
}

// GET /api/possession-requests/:id/pdf  - the Possession Slip (signed; the SSE/Estate also gets the unsigned draft)
router.get('/:id/pdf', slipPdf);

// GET /api/possession-requests/:id/forms-pdf  - the Possession Slip / Identity Slip / Undertaking the employee filled in
router.get('/:id/forms-pdf', async (req, res) => {
  const { s } = await accessible(req);
  const pdf = await buildPossessionPdf({ slip: parseJson(s.data) ?? {}, allotment: null });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="possession-forms-${s.id}.pdf"`);
  res.send(pdf);
});

export default router;

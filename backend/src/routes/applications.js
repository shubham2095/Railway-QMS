import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { sendWorkbook } from '../services/queueExport.js';
import { config } from '../config/index.js';
import { find, first, insert, query, transaction } from '../db.js';
import { REQUEST_CATEGORIES, REQUEST_CATEGORY_LABELS, ADDRESS_TYPES, CATEGORIES, OFFICER_ACCOMMODATION, SERVICE_TYPES, QUARTER_TYPES, APPLICATION_STATUSES, entitledQuarterTypes, isOfferedColony, quarterMoveMessage, maxQuarterTypeForGradePay, quarterTypeLabel } from '../domain.js';
import { requireApplicant, requirePermission } from '../middleware/auth.js';
import * as applications from '../services/applications.js';
import { DomainError, HttpError, abortUnless, bool, idParam, optStr, reqEnum, reqStr, validate } from '../utils/http.js';
import { parseJson } from '../utils/helpers.js';
import { OFFICER_DOCS, officerDocuments } from '../services/officerProfile.js';
import { isProfileComplete, missingProfileFields, privateOwnershipBlock } from '../services/profile.js';
import { preferencesFor } from '../services/colonyPreferences.js';
import { appendAttachments, buildApplicationPdf, rs } from '../services/applicationPdf.js';
import { toDate } from '../utils/dates.js';
import { paginate } from '../utils/paginate.js';

const router = Router();

// ---- file uploads (Module 15): PDF / JPG / PNG up to 5 MB each ----
const uploadDir = path.join(config.storageDir, 'application_documents');
fs.mkdirSync(uploadDir, { recursive: true });
export const ALLOWED = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

export const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => cb(null, `${crypto.randomBytes(20).toString('hex')}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED[ext]) return cb(new HttpError(422, `The file "${file.originalname}" must be a file of type: pdf, jpg, jpeg, png.`, { documents: ['Only pdf, jpg, jpeg and png files are allowed.'] }));
    cb(null, true);
  },
});

const createSchema = z.object({
  // Option 1 (Popular) is the default; 2 Unpopular, 3 Change in same type (condemnation / medical), 4 Alternate accommodation (administrative grounds)
  request_category: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.enum(REQUEST_CATEGORIES, { error: 'Choose the kind of request.' }).default('popular')),
  reason: optStr('reason', 1000),
  preferred_quarter_type: reqEnum('preferred quarter type', QUARTER_TYPES),
  // Up to 5 colonies in order of priority. The first 3 choices are required; no gaps, no repeats.
  colony_1: optStr('first choice colony', 255), // required when the quarter type has colonies (checked in the route)
  colony_2: optStr('second choice colony', 255),
  colony_3: optStr('third choice colony', 255),
  colony_4: optStr('fourth choice colony', 255),
  colony_5: optStr('fifth choice colony', 255),
  station: optStr('station'),
}).superRefine((d, ctx) => {
  const picks = [d.colony_1, d.colony_2, d.colony_3, d.colony_4, d.colony_5];
  const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth'];
  for (let i = 2; i < picks.length; i++) {
    if (picks[i] && !picks[i - 1]) {
      ctx.addIssue({ code: 'custom', path: [`colony_${i + 1}`], message: `Choose the ${ORDINAL[i - 1]} choice colony before the ${ORDINAL[i]}.` });
    }
  }
  if (d.colony_2 && !d.colony_1) ctx.addIssue({ code: 'custom', path: ['colony_2'], message: 'Choose the first choice colony before the second.' });
  const seen = new Set();
  picks.forEach((name, i) => {
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [`colony_${i + 1}`], message: `"${name}" is already chosen - each choice must be a different colony.` });
    seen.add(key);
  });
});

const decideSchema = z.object({
  decision: reqEnum('decision', ['approve', 'reject']),
  remarks: optStr('remarks', 1000),
});

const isStaff = (u) => u.hasPermission('application.verify') || u.hasPermission('application.decide') || u.hasRole('super_admin');

const nameOf = async (userId) => (userId ? (await first('SELECT name FROM users WHERE id = ?', [userId]))?.name ?? null : null);

const loadApplication = async (id) => {
  const app = await find('quarter_applications', idParam(id));
  if (!app) throw new HttpError(404, 'Not found.');
  return app;
};

// GET /api/applications/request-options - the four kinds of request and the quarter the employee holds now
router.get('/request-options', requireApplicant, async (req, res) => {
  const profile = req.user.profile;
  const held = profile ? await applications.heldQuarter(profile) : null;
  res.json({
    held,
    // somebody who does not live in a government quarter can only apply for Option 1 (popular)
    categories: REQUEST_CATEGORIES.filter((value) => held || value === 'popular').map((value) => ({ value, label: REQUEST_CATEGORY_LABELS[value] })),
  });
});

// GET /api/applications
router.get('/', async (req, res) => {
  const user = req.user;
  const staff = isStaff(user);
  const where = [];
  const params = [];

  if (!staff) {
    where.push('a.employee_profile_id = ?');
    params.push(user.profile?.id ?? 0);
  } else {
    if (req.query.status) { where.push('a.status = ?'); params.push(String(req.query.status)); }
    if (req.query.type) { where.push('a.preferred_quarter_type = ?'); params.push(String(req.query.type)); }
    if (REQUEST_CATEGORIES.includes(String(req.query.request))) { where.push('a.request_category = ?'); params.push(String(req.query.request)); }
  }

  const result = await paginate(req, {
    perPage: 15,
    select: `a.id, a.reference_no, a.priority_number, a.preferred_quarter_type, a.request_category, a.station, a.applied_at, a.priority_score, a.status, a.applicant_kind,
             u.name AS employee_name, p.employee_id, w.\`rank\` AS \`rank\``,
    from: `quarter_applications a
           JOIN employee_profiles p ON p.id = a.employee_profile_id
           JOIN users u ON u.id = p.user_id
           LEFT JOIN waiting_list_entries w ON w.quarter_application_id = a.id`,
    where,
    params,
    orderBy: 'a.applied_at DESC, a.id DESC',
  });
  res.json({ ...result, is_staff: staff, statuses: APPLICATION_STATUSES, types: QUARTER_TYPES });
});

// GET /api/applications/export?status=&type=  - the staff list (same filters, all rows) as an Excel file
router.get('/export', async (req, res) => {
  if (!isStaff(req.user)) throw new HttpError(403, 'Only staff can export applications.');
  const where = [];
  const params = [];
  if (req.query.status) { where.push('a.status = ?'); params.push(String(req.query.status)); }
  if (req.query.type) { where.push('a.preferred_quarter_type = ?'); params.push(String(req.query.type)); }
  if (REQUEST_CATEGORIES.includes(String(req.query.request))) { where.push('a.request_category = ?'); params.push(String(req.query.request)); }
  const rows = await query(
    `SELECT a.id, a.reference_no, a.priority_number, a.preferred_quarter_type, a.request_category, a.station, a.applied_at, a.priority_score, a.status, a.applicant_kind,
            u.name AS employee_name, p.employee_id, p.designation, p.department, p.station AS profile_station, p.grade_pay
       FROM quarter_applications a
       JOIN employee_profiles p ON p.id = a.employee_profile_id
       JOIN users u ON u.id = p.user_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY a.applied_at DESC, a.id DESC`,
    params,
  );
  const prefs = await preferencesFor(rows.map((r) => r.id));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RQMS';
  const ws = wb.addWorksheet('Applications');
  ws.addRow([`Applications - Status: ${req.query.status || 'all'} | Type: ${req.query.type || 'all'} | Rows: ${rows.length} | Exported: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`]).font = { italic: true };
  const head = ws.addRow(['Application number', 'Priority number', 'Name', 'Employee ID', 'Designation', 'Department', 'Railway Station', 'Grade pay', 'Quarter type', 'Colony choice 1', 'Colony choice 2', 'Colony choice 3', 'Colony choice 4', 'Colony choice 5', 'Applied on', 'Status']);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2A3B4F' } };
  for (const r of rows) {
    const choice = (n) => prefs.get(r.id)?.find((x) => x.priority === n)?.colony_name ?? '';
    ws.addRow([r.reference_no, r.priority_number ?? '', r.employee_name ?? '', r.employee_id ?? '', r.designation ?? '', r.department ?? '', r.station || r.profile_station || '', r.grade_pay ?? '',
      quarterTypeLabel(r.preferred_quarter_type), choice(1), choice(2), choice(3), choice(4), choice(5), String(r.applied_at ?? '').slice(0, 10), r.status]);
  }
  [24, 30, 26, 13, 24, 24, 16, 10, 14, 22, 22, 22, 22, 22, 12, 12].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.views = [{ state: 'frozen', ySplit: 2 }];
  sendWorkbook(res, await wb.xlsx.writeBuffer(), 'applications.xlsx');
});

// POST /api/applications  (multipart: fields + documents[] + document_categories[])
router.post('/', requireApplicant, upload.array('documents', 10), async (req, res) => {
  const files = req.files ?? [];
  try {
    if (req.user.hasRole('officer')) throw new HttpError(422, 'Gazetted employees apply with the gazetted employee form.');
    const profile = req.user.profile;
    if (!isProfileComplete(profile)) {
      const msg = `Please complete your profile first (missing: ${missingProfileFields(profile).join(', ')}).`;
      throw new HttpError(422, msg, { profile: [msg] });
    }
    const data = validate(createSchema, req.body);
    const ownBlock = privateOwnershipBlock(profile.address_type, profile.private_ownership);
    if (ownBlock) throw new HttpError(422, ownBlock, { application: [ownBlock] });
    // Option 3 (change in the same type) and 4 (alternate accommodation) are for people who already hold a quarter
    const special = ['change', 'alternate'].includes(data.request_category);
    // Options 2, 3 and 4 are only for somebody who lives in a government quarter now; a fresh applicant (private rent) has Option 1 only
    const heldNow = data.request_category === 'popular' ? null : await applications.heldQuarter(profile);
    if (data.request_category !== 'popular' && !heldNow) {
      const msg = 'This option is only for an employee who already lives in a government quarter. Please choose Option 1.';
      throw new HttpError(422, msg, { request_category: [msg] });
    }
    // a move from the quarter held now (unpopular / change / alternate) is not a "popular" step up or down a type
    const moving = data.request_category !== 'popular';
    if (special && !data.reason) {
      const msg = data.request_category === 'change' ? 'Give the reason: condemnation of the quarter or medical grounds.' : 'Give the administrative grounds for the alternate accommodation.';
      throw new HttpError(422, msg, { reason: [msg] });
    }
    if (data.request_category === 'change') {
      const held = await applications.heldQuarter(profile);
      if (!held) {
        const msg = 'A change in the same type is only for an employee who lives in a quarter now (taken in the system, or named in your profile).';
        throw new HttpError(422, msg, { request_category: [msg] });
      }
      if (data.preferred_quarter_type !== held.quarter_type) {
        const msg = `A change is only in the same type: you live in a ${quarterTypeLabel(held.quarter_type)} quarter.`;
        throw new HttpError(422, msg, { preferred_quarter_type: [msg] });
      }
      if (!files.length) {
        const msg = 'Attach the medical certificate or the condemnation certificate (PDF, JPG or PNG).';
        throw new HttpError(422, msg, { documents: [msg] });
      }
    }
    // Entitlement by grade pay (Master Circular 49): the entitled type or a lower one only.
    if (!moving && config.rqms.eligibility.blockIfExistingAllotment && profile.has_active_allotment) {
      const msg = 'You already hold an active quarter allotment, so you cannot apply for another quarter.';
      throw new HttpError(422, msg, { application: [msg] });
    }
    // living in a government quarter: only the type just below or above it, never the same type
    const entitled = entitledQuarterTypes(profile.grade_pay);
    const moveBlock = !moving && ['govt_quarter', 'govt_quarter_outside_delhi'].includes(profile.address_type) ? quarterMoveMessage(profile.quarter_type, data.preferred_quarter_type, entitled) : null;
    if (moveBlock) throw new HttpError(422, moveBlock, { preferred_quarter_type: [moveBlock] });
    if (data.request_category !== 'change' && !entitled.includes(data.preferred_quarter_type)) { // a change stays in the type they already live in
      const msg = `With grade pay ${profile.grade_pay} you are entitled to ${quarterTypeLabel(maxQuarterTypeForGradePay(profile.grade_pay))} or lower quarters; ${quarterTypeLabel(data.preferred_quarter_type)} is not allowed.`;
      throw new HttpError(422, msg, { preferred_quarter_type: [msg] });
    }
    // Colonies come from the quarter master only: the choices must be colonies that have quarters of this type.
    const known = new Map(
      (await query("SELECT DISTINCT colony_name FROM quarters WHERE quarter_type = ? AND colony_name IS NOT NULL AND colony_name <> ''", [data.preferred_quarter_type]))
        .filter((r) => isOfferedColony(r.colony_name))
        .map((r) => [r.colony_name.trim().toLowerCase(), r.colony_name]),
    );
    const picks = [data.colony_1, data.colony_2, data.colony_3, data.colony_4, data.colony_5];
    if (known.size > 0) {
      picks.forEach((name, i) => {
        if (name && !known.has(name.trim().toLowerCase())) {
          const msg = `"${name}" is not a colony with ${data.preferred_quarter_type} quarters. Choose from the list.`;
          throw new HttpError(422, msg, { [`colony_${i + 1}`]: [msg] });
        }
      });
      // the first three choices are mandatory (fewer only when the quarter master lists fewer colonies of this type)
      const need = Math.min(3, known.size);
      if (picks.filter(Boolean).length < need) {
        const msg = need > 1 ? `Choose at least ${need} colonies (the first ${need} choices are required): ${['1st', '2nd', '3rd'].slice(0, need).join(', ')}.` : 'The first choice colony field is required.';
        throw new HttpError(422, msg, { colony_1: [msg] });
      }
      data.colonies = picks.filter(Boolean).map((n) => known.get(n.trim().toLowerCase()));
    } else {
      data.colonies = []; // no quarters of this type are listed yet: nothing to choose from
    }

    const application = await applications.submitApplication(profile, req.user, data);

    // Module 3 / 15 - store uploaded supporting documents against the application.
    const cats = [].concat(req.body.document_categories ?? []);
    for (const [i, file] of files.entries()) {
      const hash = crypto.createHash('sha256').update(await fsp.readFile(file.path)).digest('hex');
      await insert('documents', {
        documentable_type: 'application',
        documentable_id: application.id,
        category: cats[i] || 'supporting_document',
        title: file.originalname,
        original_name: file.originalname,
        path: `application_documents/${file.filename}`,
        disk: 'local',
        mime: ALLOWED[path.extname(file.originalname).toLowerCase()] ?? file.mimetype,
        size: file.size,
        hash,
        uploaded_by: req.user.id,
      });
    }
    res.status(201).json({ id: application.id, reference_no: application.reference_no, message: `Application ${application.reference_no} submitted.` });
  } catch (err) {
    await Promise.all(files.map((f) => fsp.unlink(f.path).catch(() => {})));
    throw err;
  }
});

// GET /api/applications/:id/pdf - the whole application form as a PDF (opens in the browser)
router.get('/:id/pdf', async (req, res) => {
  const app = await loadApplication(req.params.id);
  abortUnless(isStaff(req.user) || app.employee_profile_id === req.user.profile?.id);

  const day = (v) => { const d = v ? toDate(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''; };
  const owner = await first('SELECT u.name, u.email, u.mobile, u.hrms_id FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?', [app.employee_profile_id]);
  const p = (await find('employee_profiles', app.employee_profile_id)) ?? {};
  const sections = [];
  const yesNo = (v) => (v ? 'Yes' : 'No');
  if (app.applicant_kind === 'officer') {
    const o = JSON.parse(app.officer_data ?? '{}');
    sections.push({ title: 'Applicant (Gazetted Employee)', rows: [
      ['1. Name', String(o.name ?? owner?.name ?? '').toUpperCase()], ['HRMS ID', o.hrms_id ?? owner?.hrms_id],
      ['2. Designation', o.designation], ['Grade pay', o.grade_pay != null ? rs(o.grade_pay) : ''], ['3. Last pay drawn', `${rs(o.last_pay_drawn)}${o.pay_level ? ` (${String(o.pay_level).replace('Level-', 'Level ')}, cell ${o.pay_index})` : ''}`],
      ['4. P.F. account no.', o.pf_account_no], ['Phone', o.mobile ?? owner?.mobile],
      ['Email', o.email ?? owner?.email], ['5. Officer / authority attached with', o.attached_with],
      ['CUG no.', o.tele_no], ['6. Date of reporting in Delhi Area', day(o.date_of_reporting)],
      ['7. Posting orders letter', `${o.posting_letter_no ?? ''} dated ${day(o.posting_letter_date)}`],
      ['Lives now in', o.residence === 'private' ? 'Private house' : o.residence === 'govt_quarter' ? 'Government quarter' : ''],
      ['8. Railway accommodation in occupation / outside Delhi', o.accommodation_details, true],
      ['9. Reported in DLI Area within one year', o.reported_within_year ? `Yes - previous registration / house no. ${o.previous_registration_no}` : 'No', true],
    ] });
    sections.push({ title: 'Accommodation wanted', rows: [
      ['10. Type of accommodation', `${OFFICER_ACCOMMODATION[o.accommodation_type] ?? o.accommodation_type ?? ''}`], ['Quarter type', quarterTypeLabel(o.quarter_type ?? app.preferred_quarter_type)],
    ] });
    sections.push({ title: 'Declaration', rows: [
      ['House in own / family\'s name', o.has_house ? `Yes - ${o.house_locality}; plot ${o.house_plot_size}; floor area ${o.house_floor_area} sqm; monthly rental value ${rs(o.house_monthly_rent)}` : 'No house', true],
      ['Rules accepted', yesNo(o.agrees_to_rules), true],
    ] });
  } else {
    sections.push({ title: 'Applicant', rows: [
      ['Name', owner?.name], ['HRMS ID', p.hrms_id ?? owner?.hrms_id], ['Employee ID', p.employee_id], ["Father's name", p.father_name],
      ['Date of birth', day(p.date_of_birth)], ['Phone', owner?.mobile], ['Email', owner?.email],
      ['Current residence', ADDRESS_TYPES[p.address_type]],
      ['Current address', p.current_address, true],
    ] });
    sections.push({ title: 'Service details', rows: [
      ['Designation', p.designation], ['Department', p.department], ['Station', p.station], ['Category', CATEGORIES[p.category]],
      ['Service type', SERVICE_TYPES[p.service_type]], ['Grade pay', p.grade_pay != null ? rs(p.grade_pay) : ''], ['Pay level', p.pay_level],
      ['Date of appointment', day(p.date_of_appointment)], ['Date of joining in current pay', day(p.date_of_joining)], ['Retirement date', day(p.retirement_date)],
    ] });
  }
  sections.push({ title: 'Application', rows: [
    ['Quarter type applied for', quarterTypeLabel(app.preferred_quarter_type)], ['Applied on', day(app.applied_at)],
  ] });

  // everything the applicant attached: listed on the form and appended to the PDF
  const attached = await query("SELECT * FROM documents WHERE documentable_type = 'application' AND documentable_id = ? ORDER BY id", [app.id]);
  if (app.applicant_kind === 'officer') {
    for (const d of Object.values(await officerDocuments(app.employee_profile_id)).filter(Boolean)) {
      const full = await find('documents', d.id);
      if (full) attached.push({ ...full, title: OFFICER_DOCS.find((x) => x.category === d.category)?.label ?? full.title });
    }
  } else {
    for (const id of [p.service_certificate_id, p.payslip_id, p.category_certificate_id]) {
      const d = id ? await find('documents', id) : null;
      if (d) attached.push(d);
    }
  }
  const documents = attached.map((d) => (d.title && d.title !== d.original_name ? `${d.title}: ${d.original_name}` : d.original_name));

  const progress = [[day(app.applied_at), 'Application submitted by the applicant.']];
  if (app.forwarded_at) progress.push([day(app.forwarded_at), `Approved by the clerk${(await nameOf(app.forwarded_by)) ? ` (${await nameOf(app.forwarded_by)})` : ''}.${app.forward_remarks ? ` Remarks: ${app.forward_remarks}` : ''}`]);
  const allotment = await first('SELECT al.allotment_order_no, q.quarter_number, q.colony_name FROM allotments al JOIN quarters q ON q.id = al.quarter_id WHERE al.quarter_application_id = ? ORDER BY al.id DESC LIMIT 1', [app.id]);
  if (app.status === 'rejected') progress.push([day(app.decided_at), `Rejected${(await nameOf(app.decided_by)) ? ` (${await nameOf(app.decided_by)})` : ''}.${app.remarks ? ` Reason: ${app.remarks}` : ''}`]);
  else if (['allotted', 'approved'].includes(app.status)) progress.push([day(app.decided_at), `Approved${(await nameOf(app.decided_by)) ? ` (${await nameOf(app.decided_by)})` : ''}.${allotment ? ` Quarter ${allotment.quarter_number}${allotment.colony_name ? `, ${allotment.colony_name}` : ''} allotted, order ${allotment.allotment_order_no}.` : ''}`]);

  const statusText = { submitted: 'Waiting for approval (clerk check)', verified: 'Waiting for approval', forwarded: 'Approved by clerk', approved: 'Approved', allotted: 'Approved - quarter allotted', rejected: 'Rejected', withdrawn: 'Withdrawn' }[app.status] ?? app.status;
  const pdf = await buildApplicationPdf({
    title: app.applicant_kind === 'officer' ? 'Application for Allotment of Residential Accommodation, Delhi Area (Gazetted Employees only)' : 'Application for Allotment of Railway Quarter',
    reference_no: app.reference_no,
    priority_number: app.priority_number,
    status: statusText,
    applied_on: day(app.applied_at),
    generated_on: day(new Date()),
    sections,
    preferences: ((await preferencesFor([app.id])).get(app.id) ?? []).map((x) => x.colony_name),
    documents,
    progress,
  });
  const withDocs = await appendAttachments(pdf, attached.map((d) => ({ label: d.title && d.title !== d.original_name ? d.title : 'Document', name: d.original_name, file: path.resolve(config.storageDir, d.path) })), path.join(config.storageDir, 'application_documents'));
  res.type('application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${app.reference_no}.pdf"`);
  res.send(Buffer.from(withDocs));
});

// GET /api/applications/:id
router.get('/:id', async (req, res) => {
  const app = await loadApplication(req.params.id);
  abortUnless(isStaff(req.user) || app.employee_profile_id === req.user.profile?.id);

  const owner = await first(
    `SELECT u.name, p.employee_id FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
    [app.employee_profile_id],
  );
  const entry = await first('SELECT `rank` FROM waiting_list_entries WHERE quarter_application_id = ?', [app.id]);
  const profileRow = await find('employee_profiles', app.employee_profile_id);
  const certificateOf = (id) => (id ? first('SELECT id, original_name, size, mime, created_at FROM documents WHERE id = ?', [id]) : null);
  const documents = await query(
    `SELECT id, category, title, original_name, mime, size, created_at FROM documents
      WHERE documentable_type = 'application' AND documentable_id = ? ORDER BY id`,
    [app.id],
  );
  if (app.applicant_kind === 'officer') documents.push(...Object.values(await officerDocuments(app.employee_profile_id)).filter(Boolean).map((d) => ({ ...d, title: OFFICER_DOCS.find((x) => x.category === d.category)?.label ?? d.category })));
  const allotment = await first(
    `SELECT al.id, al.allotment_order_no, al.status, q.quarter_number
       FROM allotments al JOIN quarters q ON q.id = al.quarter_id WHERE al.quarter_application_id = ?`,
    [app.id],
  );

  res.json({
    application: {
      ...app,
      eligibility_result: undefined, // legacy column: there is no eligibility step any more
      officer_data: undefined,
      priority_breakdown: parseJson(app.priority_breakdown),
      employee_name: owner?.name ?? null,
      employee_id: owner?.employee_id ?? null,
      rank: entry?.rank ?? null,
      is_mine: app.employee_profile_id === req.user.profile?.id,
      colony_preferences: (await preferencesFor([app.id])).get(app.id) ?? [],
      profile_id: app.employee_profile_id,
      verified_by_name: await nameOf(app.verified_by),
      forwarded_by_name: await nameOf(app.forwarded_by),
      decided_by_name: await nameOf(app.decided_by),
    },
    officer: app.officer_data ? JSON.parse(app.officer_data) : null, // the officer's form
    documents,
    category_certificate: await certificateOf(profileRow?.category_certificate_id),
    service_certificate: await certificateOf(profileRow?.service_certificate_id),
    payslip: await certificateOf(profileRow?.payslip_id),
    allotment,
  });
});

// POST /api/applications/:id/verify   { remarks? }
// The clerk approves the application: the priority score is worked out and the application is forwarded to the
// admin automatically (with the clerk's optional note). There is no separate eligibility step.
router.post('/:id/verify', requirePermission('application.verify'), async (req, res) => {
  const app = await loadApplication(req.params.id);
  if (app.status !== 'submitted') throw new DomainError('Only submitted applications can be verified.', 'status');
  const { remarks } = validate(z.object({ remarks: optStr('remarks', 1000) }), req.body);

  await applications.assertNotOwnApplication(app, req.user, 'verify');
  const status = await transaction(async () => {
    const checked = await applications.verifyApplication(app, req.user);
    await applications.forwardApplication(checked, req.user, remarks ?? null);
    return 'forwarded';
  });

  res.json({ forwarded: true, status, message: 'Approved. The application has been forwarded to the Super Admin for approval.' });
});

// POST /api/applications/:id/forward   { remarks? }
// Normally approving (verify) forwards automatically. This remains for a verified application that has not been
// forwarded yet (one approved before auto-forwarding existed).
router.post('/:id/forward', requirePermission('application.verify'), async (req, res) => {
  const app = await loadApplication(req.params.id);
  const { remarks } = validate(z.object({ remarks: optStr('remarks', 1000) }), req.body);
  if (app.status !== 'waitlisted') {
    throw new DomainError(
      app.status === 'submitted'
        ? 'Verify the application first, then forward it.'
        : 'Only a verified application can be forwarded to the Super Admin.',
      'status',
    );
  }
  await applications.assertNotOwnApplication(app, req.user, 'forward');
  await applications.forwardApplication(app, req.user, remarks ?? null);
  res.json({ message: 'Forwarded to the Super Admin for approval.' });
});

// POST /api/applications/:id/reject   { remarks }  - the clerk's check failed
router.post('/:id/reject', requirePermission('application.verify'), async (req, res) => {
  const app = await loadApplication(req.params.id);
  const { remarks } = validate(z.object({ remarks: reqStr('remarks', 1000) }), req.body);
  if (!['submitted', 'ineligible'].includes(app.status)) {
    throw new DomainError('The clerk can reject an application only before it is forwarded to the Super Admin.', 'status');
  }
  await applications.assertNotOwnApplication(app, req.user, 'reject');
  await applications.rejectApplication(app, req.user, remarks);
  res.json({ message: 'Application rejected.' });
});

// POST /api/applications/:id/decide
router.post('/:id/decide', requirePermission('application.decide'), async (req, res) => {
  const app = await loadApplication(req.params.id);
  const data = validate(decideSchema, req.body);
  if (app.status !== 'forwarded') {
    throw new DomainError('An application can be approved or rejected only after the clerk has verified it and forwarded it.', 'status');
  }
  await applications.assertNotOwnApplication(app, req.user, 'decide on');
  if (data.decision === 'approve') {
    // approval = allotment: the applicant is given a vacant quarter at once
    const { allotted } = await applications.approveBatch([app.id], req.user, data.remarks ?? null);
    const q = allotted[0].quarter;
    res.json({ message: `Approved. Quarter ${q.quarter_number}${q.colony_name ? ` (${q.colony_name})` : ''} allotted.`, allotment_id: allotted[0].allotment.id });
    return;
  }
  await applications.rejectByAdmin(app, req.user, data.remarks ?? null);
  res.json({ message: 'Decision recorded.' });
});

export default router;

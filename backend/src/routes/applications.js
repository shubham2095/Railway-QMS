import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config/index.js';
import { find, first, insert, query, transaction } from '../db.js';
import { QUARTER_TYPES, APPLICATION_STATUSES, entitledQuarterTypes, isOfferedColony, maxQuarterTypeForGradePay, quarterTypeLabel } from '../domain.js';
import { requireApplicant, requirePermission } from '../middleware/auth.js';
import * as applications from '../services/applications.js';
import { DomainError, HttpError, abortUnless, bool, idParam, optStr, reqEnum, reqStr, validate } from '../utils/http.js';
import { parseJson } from '../utils/helpers.js';
import { OFFICER_DOCS, officerDocuments } from '../services/officerProfile.js';
import { isProfileComplete, missingProfileFields } from '../services/profile.js';
import { preferencesFor } from '../services/colonyPreferences.js';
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
  preferred_quarter_type: reqEnum('preferred quarter type', QUARTER_TYPES),
  // Up to 5 colonies in order of priority. The 1st choice is required; no gaps, no repeats.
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

const isStaff = (u) => u.hasPermission('application.verify') || u.hasPermission('application.decide') || u.hasRole('admin', 'super_admin');

const nameOf = async (userId) => (userId ? (await first('SELECT name FROM users WHERE id = ?', [userId]))?.name ?? null : null);

const loadApplication = async (id) => {
  const app = await find('quarter_applications', idParam(id));
  if (!app) throw new HttpError(404, 'Not found.');
  return app;
};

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
  }

  const result = await paginate(req, {
    perPage: 15,
    select: `a.id, a.reference_no, a.preferred_quarter_type, a.station, a.applied_at, a.priority_score, a.status, a.applicant_kind,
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
    // Entitlement by grade pay (Master Circular 49): the entitled type or a lower one only.
    if (config.rqms.eligibility.blockIfExistingAllotment && profile.has_active_allotment) {
      const msg = 'You already hold an active quarter allotment, so you cannot apply for another quarter.';
      throw new HttpError(422, msg, { application: [msg] });
    }
    const entitled = entitledQuarterTypes(profile.grade_pay);
    if (!entitled.includes(data.preferred_quarter_type)) {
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
      if (!data.colony_1) throw new HttpError(422, 'The first choice colony field is required.', { colony_1: ['The first choice colony field is required.'] });
      picks.forEach((name, i) => {
        if (name && !known.has(name.trim().toLowerCase())) {
          const msg = `"${name}" is not a colony with ${data.preferred_quarter_type} quarters. Choose from the list.`;
          throw new HttpError(422, msg, { [`colony_${i + 1}`]: [msg] });
        }
      });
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

  res.json({ forwarded: true, status, message: 'Approved. The application has been forwarded to the admin for approval.' });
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
        : 'Only a verified application can be forwarded to the admin.',
      'status',
    );
  }
  await applications.assertNotOwnApplication(app, req.user, 'forward');
  await applications.forwardApplication(app, req.user, remarks ?? null);
  res.json({ message: 'Forwarded to the admin for approval.' });
});

// POST /api/applications/:id/reject   { remarks }  - the clerk's check failed
router.post('/:id/reject', requirePermission('application.verify'), async (req, res) => {
  const app = await loadApplication(req.params.id);
  const { remarks } = validate(z.object({ remarks: reqStr('remarks', 1000) }), req.body);
  if (!['submitted', 'ineligible'].includes(app.status)) {
    throw new DomainError('The clerk can reject an application only before it is forwarded to the admin.', 'status');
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

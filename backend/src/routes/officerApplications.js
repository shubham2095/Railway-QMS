import { Router } from 'express';
import { z } from 'zod';
import { find, query, transaction, update } from '../db.js';
import { officerEntitledTypes, quarterTypeLabel, quarterMoveMessage, OFFICER_ACCOMMODATION, OFFICER_ENTITLED_TYPES, QUARTER_TYPES, isOfferedColony, officerQuarterType } from '../domain.js';
import { requireRole } from '../middleware/auth.js';
import { officerProfileMissing, parseOfficerData } from '../services/officerProfile.js';
import { privateOwnershipBlock } from '../services/profile.js';
import * as applications from '../services/applications.js';
import { HttpError, optStr, reqEnum, validate } from '../utils/http.js';

const router = Router();
router.use(requireRole('officer'));

// The quarter an officer applies for (the officer's service / posting details and documents are in the profile).
const schema = z
  .object({
    accommodation_type: reqEnum('type of accommodation', Object.keys(OFFICER_ACCOMMODATION)),
    entitled_type: z.preprocess((v) => (v === '' ? undefined : v), z.enum(QUARTER_TYPES).optional()),
    colony_1: optStr('1st locality', 255), colony_2: optStr('2nd locality', 255), colony_3: optStr('3rd locality', 255),
    colony_4: optStr('4th locality', 255), colony_5: optStr('5th locality', 255),
  })
  .superRefine((d, ctx) => {
    const add = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (OFFICER_ENTITLED_TYPES[d.accommodation_type]) {
      if (!d.entitled_type) add('entitled_type', 'Write the quarter type as per your entitlement.');
      else if (!OFFICER_ENTITLED_TYPES[d.accommodation_type].includes(d.entitled_type)) add('entitled_type', 'This quarter type does not go with the chosen type of accommodation.');
    }
  });

// GET /api/officer-applications/options - what the form needs
router.get('/options', async (req, res) => {
  const missing = await officerProfileMissing(req.user.profile);
  res.json({
    profile_complete: missing.length === 0,
    missing,
    grade_pay: parseOfficerData(req.user.profile)?.grade_pay ?? null,
    entitled_quarter_types: officerEntitledTypes(parseOfficerData(req.user.profile)?.grade_pay),
    accommodation_types: Object.entries(OFFICER_ACCOMMODATION).map(([value, label]) => ({ value, label, entitled_types: OFFICER_ENTITLED_TYPES[value] ?? null })),
  });
});

// POST /api/officer-applications
router.post('/', async (req, res) => {
  const profile = req.user.profile;
  const data = validate(schema, req.body);
  const missing = await officerProfileMissing(profile);
  if (missing.length) {
    const msg = `Please complete your profile first (missing: ${missing.join(', ')}).`;
    throw new HttpError(422, msg, { profile: [msg] });
  }
  const od = parseOfficerData(profile);
  const ownBlock = privateOwnershipBlock(od?.residence, od?.private_ownership);
  if (ownBlock) throw new HttpError(422, ownBlock, { application: [ownBlock] });
  const type = officerQuarterType(data.accommodation_type, data.entitled_type);
  const entitledTypes = officerEntitledTypes(od.grade_pay);
  if (!entitledTypes.includes(type)) {
    const msg = `With grade pay ${od.grade_pay} you are entitled to ${quarterTypeLabel(entitledTypes.at(-1))} or lower quarters; ${quarterTypeLabel(type)} is not allowed.`;
    throw new HttpError(422, msg, { application: [msg] });
  }
  const moveBlock = od?.residence === 'govt_quarter' ? quarterMoveMessage(od.current_quarter_type, type, entitledTypes) : null; // old profiles without the type are not blocked
  if (moveBlock) throw new HttpError(422, moveBlock, { application: [moveBlock] });

  // Localities come from the quarter master, like the staff form: colonies that have quarters of this type.
  const known = new Map(
    (await query("SELECT DISTINCT colony_name FROM quarters WHERE quarter_type = ? AND colony_name IS NOT NULL AND colony_name <> ''", [type]))
      .filter((r) => isOfferedColony(r.colony_name))
      .map((r) => [r.colony_name.trim().toLowerCase(), r.colony_name]),
  );
  const picks = [data.colony_1, data.colony_2, data.colony_3, data.colony_4, data.colony_5];
  let colonies = [];
  if (known.size > 0) {
    picks.forEach((name, i) => {
      if (name && !known.has(name.trim().toLowerCase())) {
        const msg = `"${name}" is not a locality with Type ${type} quarters. Choose from the list.`;
        throw new HttpError(422, msg, { [`colony_${i + 1}`]: [msg] });
      }
    });
    // the first three preferences are mandatory (fewer only when the quarter master lists fewer localities of this type)
    const need = Math.min(3, known.size);
    if (picks.filter(Boolean).length < need) {
      const msg = need > 1 ? `Choose at least ${need} localities (the first ${need} choices are required): ${['1st', '2nd', '3rd'].slice(0, need).join(', ')}.` : 'The first locality preference is required.';
      throw new HttpError(422, msg, { colony_1: [msg] });
    }
    colonies = picks.filter(Boolean).map((n) => known.get(n.trim().toLowerCase()));
    if (new Set(colonies.map((c) => c.toLowerCase())).size !== colonies.length) throw new HttpError(422, 'Each locality preference must be a different one.', { colony_1: ['Each locality preference must be a different one.'] });
    if (picks.some((p, i) => p && !picks[i - 1] && i > 0)) throw new HttpError(422, 'Fill the earlier locality preference first.', { colony_1: ['Fill the earlier locality preference first.'] });
  }

  // the application keeps a copy of the profile as it was on the day
  const officerData = {
    ...parseOfficerData(profile),
    accommodation_type: data.accommodation_type, entitled_type: data.entitled_type, quarter_type: type,
    name: req.user.name, mobile: req.user.mobile, email: req.user.email, hrms_id: req.user.hrms_id,
  };
  const application = await transaction(async () => {
    const created = await applications.submitApplication(profile, req.user, { preferred_quarter_type: type, colonies, residence: officerData.residence });
    await update('quarter_applications', created.id, { applicant_kind: 'officer', officer_data: JSON.stringify(officerData) });
    return find('quarter_applications', created.id);
  });
  res.status(201).json({ id: application.id, reference_no: application.reference_no, message: `Application ${application.reference_no} submitted.` });
});

export default router;

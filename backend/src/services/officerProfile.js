import { query } from '../db.js';

/** The documents a gazetted employee attaches to the profile. */
export const OFFICER_DOCS = [
  { field: 'posting_order', category: 'posting_order', label: 'Posting order' },
  { field: 'charge_assumption', category: 'charge_assumption', label: 'Charge assumption' },
  { field: 'handover_takeover', category: 'handover_takeover', label: 'Handing over - taking over' },
  { field: 'payslip', category: 'payslip', label: 'Pay slip' },
];

/** The profile documents of a gazetted employee: { posting_order: {id, original_name, ...} | null, ... } */
export async function officerDocuments(profileId) {
  const rows = await query(
    `SELECT id, category, original_name, size, mime, created_at FROM documents
      WHERE documentable_type = 'profile' AND documentable_id = ? AND category IN (${OFFICER_DOCS.map(() => '?').join(',')}) ORDER BY id`,
    [profileId, ...OFFICER_DOCS.map((d) => d.category)],
  );
  return Object.fromEntries(OFFICER_DOCS.map((d) => [d.field, rows.filter((r) => r.category === d.category).at(-1) ?? null]));
}

export const parseOfficerData = (profile) => (profile?.officer_data ? JSON.parse(profile.officer_data) : null);

/** What is still missing from a gazetted employee's profile (empty = complete). */
export async function officerProfileMissing(profile) {
  if (!profile) return ['Profile'];
  const missing = [];
  const od = parseOfficerData(profile);
  if (!od) missing.push('Service and posting details');
  else if (!od.grade_pay) missing.push('Grade pay');
  const docs = await officerDocuments(profile.id);
  for (const d of OFFICER_DOCS) if (!docs[d.field]) missing.push(d.label);
  return missing;
}

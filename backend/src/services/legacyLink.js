import { find, first, insert, query, update } from '../db.js';
import { QUARTER_TYPES } from '../domain.js';
import { audit, subject } from './audit.js';
import { savePreferences } from './colonyPreferences.js';
import { notify } from './notifications.js';
import { newApplicationNumber } from './applications.js';

/** PF numbers are compared without spaces / case. */
export const normalizePf = (v) => String(v ?? '').replace(/\s+/g, '').toUpperCase();

/**
 * Link a staff member's PF number to a request made before this system (the "old list"): the old request becomes the
 * employee's quarter application, with its original date as the date of priority, and leaves the old list. The clerk
 * checks it like any other application. Returns { linked: true, request_no, ... } or { linked: false, reason }.
 */
export async function linkLegacyRequest(profile, user) {
  const pf = normalizePf(profile.pf_number);
  if (!pf) return { linked: false, reason: 'no_pf' };
  const mine = await first('SELECT request_no FROM legacy_waiting_list WHERE linked_profile_id = ? LIMIT 1', [profile.id]);
  if (mine) return { linked: false, reason: 'already_linked', request_no: mine.request_no };
  const open = await first(
    "SELECT reference_no FROM quarter_applications WHERE employee_profile_id = ? AND status IN ('submitted', 'verified', 'eligible', 'waitlisted', 'forwarded', 'approved') LIMIT 1",
    [profile.id],
  );
  if (open) return { linked: false, reason: 'has_application' };
  // the earliest old request of this PF number that nobody has claimed yet
  const row = await first(
    `SELECT * FROM legacy_waiting_list
      WHERE staff_kind = 'staff' AND linked_profile_id IS NULL AND UPPER(REPLACE(pf_number, ' ', '')) = ?
      ORDER BY request_date, id LIMIT 1`,
    [pf],
  );
  if (!row || !QUARTER_TYPES.includes(row.quarter_type)) return { linked: false, reason: 'not_found' };

  const colonies = String(row.preferred_colonies ?? '').split('|').map((c) => c.trim()).filter(Boolean).slice(0, 5);
  const appliedAt = row.request_date ? `${String(row.request_date instanceof Date ? row.request_date.toISOString() : row.request_date).slice(0, 10)} 00:00:00` : null;
  const id = await insert('quarter_applications', {
    reference_no: await newApplicationNumber('SUB'),
    employee_profile_id: profile.id,
    preferred_quarter_type: row.quarter_type,
    preferred_colony: colonies[0] ?? null,
    station: profile.station ?? null,
    division: profile.division ?? null,
    service_type: profile.service_type,
    category: profile.category,
    status: 'submitted',
    applied_at: appliedAt ?? new Date().toISOString().slice(0, 19).replace('T', ' '),
    legacy_request_no: row.request_no,
  });
  await savePreferences(id, colonies);
  await update('legacy_waiting_list', row.id, { linked_profile_id: profile.id, linked_at: new Date().toISOString().slice(0, 19).replace('T', ' ') });
  await audit('application.legacy_link', subject('application', id), `Old request ${row.request_no} linked by PF number`);
  await notify(
    user,
    'application_submitted',
    `Your old request ${row.request_no} (Type-${row.quarter_type}, since ${String(row.request_date).slice(0, 10)}) has been linked to your profile by your PF number and is now your quarter application. The clerk will check it.`,
    'Old request linked',
    ['email', 'sms'],
  );
  return { linked: true, request_no: row.request_no, application_id: id, quarter_type: row.quarter_type };
}

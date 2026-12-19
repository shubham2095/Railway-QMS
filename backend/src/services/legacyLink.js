import { find, first, insert, query, update } from '../db.js';
import { QUARTER_TYPES } from '../domain.js';
import { audit, subject } from './audit.js';
import { savePreferences } from './colonyPreferences.js';
import { notify } from './notifications.js';
import { newApplicationNumber } from './applications.js';

/** PF numbers are compared without spaces / case. */
export const normalizePf = (v) => String(v ?? '').replace(/\s+/g, '').toUpperCase();

const TITLES = new Set(['sh', 'shri', 'smt', 'shrimati', 'mr', 'mrs', 'ms', 'dr', 'km', 'kumari']);
const nameTokens = (v) => String(v ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((t) => t && !TITLES.has(t));
const close = (a, b) => {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false; // one typo is allowed in longer words
  let i = 0; let j = 0; let miss = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++miss > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return miss + (a.length - i) + (b.length - j) <= 1;
};
/** The old list's name and the profile name are the same person: every word of the shorter name is in the longer one (initials and one typo tolerated). */
export function sameName(a, b) {
  const x = nameTokens(a); const y = nameTokens(b);
  if (!x.length || !y.length) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const words = short.filter((t) => t.length > 1);
  if (!words.length) return false;
  const rest = [...long];
  return words.every((t) => { const k = rest.findIndex((u) => close(t, u) || (u.length === 1 && u === t[0])); if (k < 0) return false; rest.splice(k, 1); return true; });
}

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
  // the PF number AND the name must agree: a PF number typed by somebody else cannot claim the request
  const candidates = await query(
    `SELECT * FROM legacy_waiting_list
      WHERE staff_kind = 'staff' AND linked_profile_id IS NULL AND UPPER(REPLACE(pf_number, ' ', '')) = ?
      ORDER BY request_date, id`,
    [pf],
  );
  if (!candidates.length) return { linked: false, reason: 'not_found' };
  const row = candidates.find((c) => QUARTER_TYPES.includes(c.quarter_type) && sameName(c.name, user.name));
  if (!row) {
    await audit('application.legacy_link_refused', subject('user', user.id), `PF number ${pf} is on the old list under a different name`);
    return { linked: false, reason: 'name_mismatch' };
  }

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

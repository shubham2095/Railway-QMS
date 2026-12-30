import { query } from '../db.js';
import { REQUEST_CATEGORY_LABELS, quarterTypeLabel, stepLabel } from '../domain.js';
import { diffInDays, todayStr } from '../utils/dates.js';

/** A request that has waited this many days (or more) at a desk is highlighted for the Sr. DEN. */
export const OVERDUE_DAYS = 15;

export const DESKS = {
  clerk: 'Quarter Clerk',
  super_admin: 'Super Admin (approval)',
  sse_estate: 'SSE/Estate',
  sse_works: 'SSE/Works',
  sse_power: 'SSE/Power',
};

/**
 * Everything that waits for somebody, one row per request, with the desk it is waiting at and since when:
 *   clerk       - applications the clerk has to verify
 *   super_admin - verified applications waiting in the approval queue
 *   sse_estate  - possession slips to review / sign, and the last step of a vacation (sign form, receive keys)
 *   sse_works / sse_power - the vacation steps (inspection / final meter reading)
 */
export async function pendingItems() {
  const today = todayStr();
  const items = [];
  const push = (desk, kind, row, since, extra) => {
    const sinceDay = String(since ?? '').slice(0, 10) || today;
    const age = Math.max(0, diffInDays(sinceDay, today));
    items.push({ desk, desk_label: DESKS[desk], kind, since: sinceDay, age_days: age, overdue: age >= OVERDUE_DAYS, ...row, ...extra });
  };

  // applications: with the clerk until verified; then with the Super Admin (the approval queue)
  const apps = await query(
    `SELECT a.id, a.reference_no, a.status, a.preferred_quarter_type, a.request_category, a.applicant_kind, a.applied_at, a.forwarded_at, a.verified_at, a.created_at,
            COALESCE(u.name, JSON_UNQUOTE(JSON_EXTRACT(a.officer_data, '$.name'))) AS employee_name, p.employee_id
       FROM quarter_applications a
       JOIN employee_profiles p ON p.id = a.employee_profile_id JOIN users u ON u.id = p.user_id
      WHERE a.status IN ('submitted', 'verified', 'waitlisted', 'forwarded')`,
  );
  for (const a of apps) {
    const what = `${quarterTypeLabel(a.preferred_quarter_type)}${a.request_category && a.request_category !== 'popular' ? ` - ${REQUEST_CATEGORY_LABELS[a.request_category]}` : ''}${a.applicant_kind === 'officer' ? ' (gazetted)' : ''}`;
    const row = { ref: a.reference_no, employee_name: a.employee_name, employee_id: a.employee_id, detail: what, path: `/applications/${a.id}`, record_id: a.id };
    if (a.status === 'forwarded') push('super_admin', 'Application', { ...row, step: 'Waiting for approval' }, a.forwarded_at ?? a.verified_at ?? a.applied_at);
    else push('clerk', 'Application', { ...row, step: a.status === 'submitted' ? 'To be verified' : 'Verified - to be forwarded' }, a.status === 'submitted' ? (a.applied_at ?? a.created_at) : (a.verified_at ?? a.applied_at));
  }

  // possession slips: SSE/Estate reviews (submitted), then fills the charges and signs (approved)
  const slips = await query(
    `SELECT s.id, s.status, s.source, s.submitted_at, s.reviewed_at, s.created_at, u.name AS employee_name, p.employee_id, q.quarter_number
       FROM possession_slips s JOIN employee_profiles p ON p.id = s.employee_profile_id JOIN users u ON u.id = p.user_id
       LEFT JOIN allotments al ON al.id = s.allotment_id LEFT JOIN quarters q ON q.id = al.quarter_id
      WHERE s.status IN ('submitted', 'approved')`,
  );
  for (const s of slips) {
    push('sse_estate', 'Possession slip', {
      ref: `Possession #${s.id}`, employee_name: s.employee_name, employee_id: s.employee_id, detail: s.quarter_number ? `Quarter ${s.quarter_number}` : (s.source === 'letter' ? 'Direct possession (letter)' : ''),
      path: `/possession/${s.id}`, record_id: s.id, step: s.status === 'submitted' ? 'To be reviewed' : 'Approved - charges and signature',
    }, s.status === 'submitted' ? (s.submitted_at ?? s.created_at) : (s.reviewed_at ?? s.submitted_at));
  }

  // vacations: at the desk of the current step, since the previous step was cleared (or since the request was made)
  const vacations = await query(
    `SELECT v.id, v.reference_no, v.current_step, v.created_at, u.name AS employee_name, p.employee_id, q.quarter_number,
            (SELECT MAX(c.acted_at) FROM vacation_clearances c WHERE c.vacation_request_id = v.id AND c.status = 'approved') AS last_cleared
       FROM vacation_requests v JOIN employee_profiles p ON p.id = v.employee_profile_id JOIN users u ON u.id = p.user_id
       LEFT JOIN quarters q ON q.id = v.quarter_id
      WHERE v.status IN ('submitted', 'in_clearance') AND v.current_step IS NOT NULL`,
  );
  for (const v of vacations) {
    const desk = { works: 'sse_works', power: 'sse_power', estate: 'sse_estate' }[v.current_step] ?? 'sse_estate';
    push(desk, 'Vacation', { ref: v.reference_no, employee_name: v.employee_name, employee_id: v.employee_id, detail: v.quarter_number ? `Quarter ${v.quarter_number}` : '', path: `/vacations/${v.id}`, record_id: v.id, step: stepLabel(v.current_step) }, v.last_cleared ?? v.created_at);
  }

  return items.sort((a, b) => b.age_days - a.age_days || a.desk.localeCompare(b.desk));
}

/** Counts per desk (waiting, overdue, oldest) of a list of items. */
export function deskSummary(items) {
  return Object.entries(DESKS).map(([desk, label]) => {
    const own = items.filter((i) => i.desk === desk);
    return { desk, label, waiting: own.length, overdue: own.filter((i) => i.overdue).length, oldest_days: own.reduce((m, i) => Math.max(m, i.age_days), 0) };
  });
}

/** The filters of the pendency page: ?desk=&overdue=1 */
export function filterItems(items, { desk, overdue }) {
  return items.filter((i) => (!desk || i.desk === desk) && (!overdue || i.overdue));
}

import { first, insert, query, update } from '../db.js';
import { nowStr } from '../utils/dates.js';
import { REQUEST_CATEGORIES } from '../domain.js';
import { preferencesFor } from './colonyPreferences.js';

/** Module 5 - place (or refresh) an application on its queue and re-rank. */
export async function place(application) {
  const type = application.preferred_quarter_type;
  const data = {
    quarter_type: type,
    station: null, // one queue per quarter type for the whole division
    priority_score: Number(application.priority_score || 0),
    waiting_since: application.applied_at ?? nowStr(),
    is_active: 1,
  };
  const existing = await first('SELECT id FROM waiting_list_entries WHERE quarter_application_id = ?', [application.id]);
  let id;
  if (existing) {
    id = existing.id;
    await update('waiting_list_entries', id, data);
  } else {
    id = await insert('waiting_list_entries', { quarter_application_id: application.id, ...data });
  }
  await reRank(type);
  return first('SELECT * FROM waiting_list_entries WHERE id = ?', [id]);
}

/**
 * Recompute the line for one quarter type. The line is the applicants who are waiting for the Super Admin's approval
 * (status "forwarded"): highest priority score first, then earliest application. Once approved an applicant leaves
 * the line (rank cleared) and everyone behind moves up.
 */
export async function reRank(quarterType) {
  await query(
    `UPDATE waiting_list_entries w JOIN quarter_applications a ON a.id = w.quarter_application_id
        SET w.\`rank\` = NULL WHERE w.quarter_type = ? AND a.status <> 'forwarded'`,
    [quarterType],
  );
  // staff (one line per kind of request) and officers have separate lines (officers have no points: first come, first served)
  const lines = [...REQUEST_CATEGORIES.map((c) => ['staff', c]), ['officer', null]];
  for (const [kind, request] of lines) {
    const entries = await query(
      `SELECT w.id FROM waiting_list_entries w JOIN quarter_applications a ON a.id = w.quarter_application_id
        WHERE w.quarter_type = ? AND w.is_active = 1 AND a.status = 'forwarded' AND a.applicant_kind = ?${request ? ' AND a.request_category = ?' : ''}
        ORDER BY w.priority_score DESC, w.waiting_since ASC, w.id ASC`,
      request ? [quarterType, kind, request] : [quarterType, kind],
    );
    let rank = 1;
    for (const entry of entries) {
      await update('waiting_list_entries', entry.id, { rank: rank++ });
    }
  }
}

/**
 * The line of one quarter type: applications waiting for the Super Admin's approval (status forwarded), by rank, with applicant details.
 */
export async function queue(quarterType, filters = {}) {
  const status = 'forwarded';
  // optional filters: essential / non-essential service and the social category (General, SC/ST, Handicap / Divyangjan)
  const extra = [];
  const extraParams = [];
  if (filters.service_type) { extra.push('a.service_type = ?'); extraParams.push(filters.service_type); }
  if (filters.category) { extra.push('a.category = ?'); extraParams.push(filters.category); }
  extra.push('a.request_category = ?'); extraParams.push(filters.request ?? 'popular'); // one line per kind of request
  const rows = await query(
    `SELECT w.id, w.quarter_application_id, w.quarter_type, w.station, w.priority_score, w.\`rank\`,
            w.waiting_since, a.reference_no, a.priority_number, a.request_category, a.special_grounds, a.category, a.service_type, a.status AS application_status, a.decided_at,
            u.name AS employee_name, p.user_id AS owner_user_id, p.employee_id, p.hrms_id, p.designation, p.department, p.grade_pay,
            COALESCE(NULLIF(a.station, ''), p.station) AS railway_station
       FROM waiting_list_entries w
       JOIN quarter_applications a ON a.id = w.quarter_application_id
       JOIN employee_profiles p ON p.id = a.employee_profile_id
       JOIN users u ON u.id = p.user_id
      WHERE w.quarter_type = ? AND w.is_active = 1 AND a.status = ? AND a.applicant_kind = 'staff'${extra.map((c) => ` AND ${c}`).join('')}
      ORDER BY w.priority_score DESC, w.waiting_since ASC, w.id ASC`,
    [quarterType, status, ...extraParams],
  );
  const prefs = await preferencesFor(rows.map((r) => r.quarter_application_id));
  return rows.map((r, i) => ({
    id: r.id,
    rank: r.rank ?? i + 1,
    priority_score: r.priority_score,
    waiting_since: r.waiting_since,
    quarter_type: r.quarter_type,
    station: r.station,
    application: {
      id: r.quarter_application_id,
      reference_no: r.reference_no,
      priority_number: r.priority_number,
      request_category: r.request_category,
      special_grounds: r.special_grounds,
      category: r.category,
      service_type: r.service_type,
      status: r.application_status,
      decided_at: r.decided_at,
      employee_name: r.employee_name,
      owner_user_id: r.owner_user_id,
      employee_id: r.employee_id,
      hrms_id: r.hrms_id,
      designation: r.designation,
      department: r.department,
      grade_pay: r.grade_pay,
      railway_station: r.railway_station,
      colony_preferences: prefs.get(r.quarter_application_id) ?? [],
    },
  }));
}

/** Counts per quarter type: waiting for approval / approved and waiting for a quarter. */
export async function summary() {
  return query(
    `SELECT w.quarter_type, a.request_category,
            SUM(a.status = 'forwarded') AS pending,
            MAX(CASE WHEN a.status = 'forwarded' THEN w.priority_score END) AS top_score
       FROM waiting_list_entries w JOIN quarter_applications a ON a.id = w.quarter_application_id
      WHERE w.is_active = 1 AND a.status = 'forwarded' AND a.applicant_kind = 'staff'
      GROUP BY w.quarter_type, a.request_category ORDER BY w.quarter_type`,
  );
}

/** Take an application off its queue (offered a quarter / rejected). */
export async function remove(application) {
  const entry = await first('SELECT * FROM waiting_list_entries WHERE quarter_application_id = ?', [application.id]);
  if (!entry) return;
  await update('waiting_list_entries', entry.id, { is_active: 0, rank: null });
  await reRank(entry.quarter_type);
}

/**
 * The officers' line: every officer application waiting for the Super Admin's approval, of all quarter types, in the order they applied.
 */
export async function officerQueue() {
  const rows = await query(
    `SELECT w.id, w.quarter_application_id, w.quarter_type, w.waiting_since, a.reference_no, a.priority_number, a.status AS application_status, a.officer_data,
            u.name AS officer_name, p.user_id AS owner_user_id, p.hrms_id
       FROM waiting_list_entries w
       JOIN quarter_applications a ON a.id = w.quarter_application_id
       JOIN employee_profiles p ON p.id = a.employee_profile_id
       JOIN users u ON u.id = p.user_id
      WHERE w.is_active = 1 AND a.status = 'forwarded' AND a.applicant_kind = 'officer'
      ORDER BY w.waiting_since ASC, w.id ASC`,
  );
  const prefs = await preferencesFor(rows.map((r) => r.quarter_application_id));
  return rows.map((r, i) => ({
    id: r.id,
    rank: i + 1,
    quarter_type: r.quarter_type,
    waiting_since: r.waiting_since,
    application: {
      id: r.quarter_application_id,
      reference_no: r.reference_no,
      priority_number: r.priority_number,
      status: r.application_status,
      owner_user_id: r.owner_user_id,
      officer_name: r.officer_name,
      hrms_id: r.hrms_id,
      officer: r.officer_data ? JSON.parse(r.officer_data) : null,
      colony_preferences: prefs.get(r.quarter_application_id) ?? [],
    },
  }));
}

/** Officers waiting for approval. */
export const officerCount = async () => Number((await first("SELECT COUNT(*) AS n FROM quarter_applications WHERE status = 'forwarded' AND applicant_kind = 'officer'")).n);

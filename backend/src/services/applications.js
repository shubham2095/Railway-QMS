import { find, first, insert, query, transaction, update } from '../db.js';
import { quarterTypeLabel } from '../domain.js';
import { DomainError } from '../utils/http.js';
import { ddmmyyyy, randomUpper } from '../utils/helpers.js';
import { nowStr } from '../utils/dates.js';
import { audit, subject } from './audit.js';
import { notify } from './notifications.js';
import { calculatePriority } from './priority.js';
import { savePreferences } from './colonyPreferences.js';
import { autoAllot } from './allotments.js';
import * as waitingList from './waitingList.js';

const userOfProfile = (profileId) =>
  first(
    `SELECT u.id, u.name, u.email, u.mobile FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
    [profileId],
  );

/** Nobody decides on their own application (e.g. an SSE/Estate who applied for a quarter): another approver has to. */
export async function assertNotOwnApplication(application, actor, verb = 'decide on') {
  const owner = await first('SELECT user_id FROM employee_profiles WHERE id = ?', [application.employee_profile_id]);
  if (owner && owner.user_id === actor.id) {
    throw new DomainError(`You cannot ${verb} your own application. Another admin or the super admin has to do that.`, 'application');
  }
}

/**
 * The priority number: DDMMYYYY-FR|BT-quarter type-[SCST|DIV]-[ES|NES]-unique number
 *   FR = living in a private (own / rented) house, BT = living in a government quarter; SC/ST and Divyangjan add a mark, General adds nothing;
 *   ES / NES = essential / non-essential service (gazetted employees have no service type, so it is left out for them).
 */
async function newPriorityNumber({ residence, quarterType, category, serviceType, date = new Date() }) {
  const parts = [ddmmyyyy(date), residence === 'private' ? 'FR' : residence ? 'BT' : null, String(quarterType).replace(/-/g, ''),
    category === 'SC_ST' ? 'SCST' : category === 'VIKLANG' ? 'DIV' : null,
    serviceType === 'essential' ? 'ES' : serviceType === 'non_essential' ? 'NES' : null].filter(Boolean);
  for (;;) {
    const number = `${parts.join('-')}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    if (!(await first('SELECT id FROM quarter_applications WHERE priority_number = ?', [number]))) return number;
  }
}

const randomCode = (n) => Array.from({ length: n }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
/**
 * Application number: a simple running number, APP-00001, APP-00002 ... made when the clerk approves (together with the priority number).
 * SUB-... is only the provisional reference from the day of submission.
 */
export async function newApplicationNumber(prefix = 'APP') {
  if (prefix === 'SUB') {
    const d = ddmmyyyy();
    for (;;) {
      const number = `SUB-${d.slice(4)}${d.slice(2, 4)}${d.slice(0, 2)}-${randomCode(5)}`;
      if (!(await first('SELECT id FROM quarter_applications WHERE reference_no = ?', [number]))) return number;
    }
  }
  const last = await first("SELECT MAX(CAST(SUBSTRING(reference_no, 5) AS UNSIGNED)) AS n FROM quarter_applications WHERE reference_no REGEXP '^APP-[0-9]{5,}$'");
  for (let n = Number(last?.n ?? 0) + 1; ; n += 1) {
    const number = `APP-${String(n).padStart(5, '0')}`;
    if (!(await first('SELECT id FROM quarter_applications WHERE reference_no = ?', [number]))) return number;
  }
}

/**
 * Applications that were already past the clerk before the two numbers were separated carry one number (the old reference).
 * That stays their application number; they get a priority number of the new format, dated the day the clerk approved.
 */
export async function backfillNumbers() {
  const rows = await query("SELECT * FROM quarter_applications WHERE status <> 'submitted' AND reference_no NOT LIKE 'SUB-%' AND (priority_number IS NULL OR priority_number = reference_no)");
  for (const a of rows) {
    const officer = a.applicant_kind === 'officer' ? JSON.parse(a.officer_data ?? '{}') : null;
    const profile = await find('employee_profiles', a.employee_profile_id);
    const priority_number = await newPriorityNumber({
      residence: officer ? officer.residence : profile?.address_type, quarterType: a.preferred_quarter_type,
      category: officer ? null : a.category, serviceType: officer ? null : a.service_type, date: new Date(a.verified_at ?? a.applied_at ?? Date.now()),
    });
    await update('quarter_applications', a.id, { priority_number });
  }
  return rows.length;
}

/**
 * The quarter an employee lives in now (possession taken in the system, or the government quarter named in the profile), or null.
 * A "Change in same type" request is possible only for somebody who holds one.
 */
export async function heldQuarter(profile) {
  const a = await first(
    `SELECT q.quarter_type, q.quarter_number, q.colony_name FROM allotments al JOIN quarters q ON q.id = al.quarter_id
      WHERE al.employee_profile_id = ? AND al.status = 'possession_taken' ORDER BY al.id DESC LIMIT 1`,
    [profile.id],
  );
  if (a) return { ...a, source: 'allotment' };
  if (profile.address_type === 'govt_quarter' && profile.quarter_type) {
    return { quarter_type: profile.quarter_type, quarter_number: profile.quarter_number ?? null, colony_name: profile.quarter_colony ?? null, source: 'profile' };
  }
  return null;
}

/** Module 3 - an employee submits an application. */
export async function submitApplication(profile, user, data) {
  // One application at a time: an employee joins the line once, not once per quarter type / colony.
  const open = await first(
    `SELECT a.reference_no, a.status FROM quarter_applications a
      WHERE a.employee_profile_id = ?
        AND (a.status IN ('submitted', 'verified', 'eligible', 'waitlisted', 'forwarded', 'approved')
             OR EXISTS (SELECT 1 FROM allotments al WHERE al.quarter_application_id = a.id AND al.status IN ('offered', 'accepted')))
      LIMIT 1`,
    [profile.id],
  );
  if (open) {
    throw new DomainError(
      `You already have an application in progress (${open.reference_no}). You can apply again only after it is rejected, withdrawn or completed.`,
      'application',
    );
  }
  const id = await insert('quarter_applications', {
    reference_no: await newApplicationNumber('SUB'), // provisional: the application number and priority number are made when the clerk approves
    employee_profile_id: profile.id,
    preferred_quarter_type: data.preferred_quarter_type,
    preferred_colony: data.colonies?.[0] ?? null, // first choice, kept on the application for quick display
    station: data.station ?? profile.station ?? null,
    division: profile.division ?? null,
    service_type: profile.service_type,
    category: profile.category,
    request_category: data.request_category ?? 'popular',
    special_grounds: data.reason ?? null, // the reason of a Change / Alternate accommodation request
    status: 'submitted',
    applied_at: nowStr(),
  });
  await savePreferences(id, data.colonies ?? []);
  const application = await find('quarter_applications', id);

  await audit('application.submit', subject('application', id), 'Application submitted by employee');
  await notify(
    user,
    'application_submitted',
    `Your quarter application (reference ${application.reference_no}) has been received. Its application number and priority number are generated when the clerk approves it.`,
    'Application Submitted',
    ['email', 'sms'],
  );
  return application;
}

/** Quarter Clerk verifies the documents/details, then the priority score is worked out. */
export async function verifyApplication(application, clerk) {
  // the clerk's approval is the moment the application number and the priority number are generated (once)
  const numbers = {};
  if (!application.priority_number) {
    const officer = application.applicant_kind === 'officer' ? JSON.parse(application.officer_data ?? '{}') : null;
    const profile = await find('employee_profiles', application.employee_profile_id);
    numbers.priority_number = await newPriorityNumber({
      residence: officer ? officer.residence : profile.address_type, quarterType: application.preferred_quarter_type,
      category: officer ? null : application.category, serviceType: officer ? null : application.service_type,
    });
    if (String(application.reference_no).startsWith('SUB-')) numbers.reference_no = await newApplicationNumber('APP');
  }
  await update('quarter_applications', application.id, {
    status: 'verified',
    verified_by: clerk.id,
    verified_at: nowStr(),
    ...numbers,
  });
  await runEngine(application.id);
  await audit('application.verify', subject('application', application.id), 'Clerk verified application', numbers);
  return find('quarter_applications', application.id);
}

/** Score the application (priority engine) and put it on the waiting list. There is no separate eligibility step. */
export async function runEngine(applicationId) {
  return transaction(async () => {
    const application = await find('quarter_applications', applicationId);
    const profile = await find('employee_profiles', application.employee_profile_id);
    // officers have no points: their line is first come, first served
    const priority = application.applicant_kind === 'officer' ? { score: 0, breakdown: {} } : calculatePriority(application, profile);
    await update('quarter_applications', application.id, {
      status: 'waitlisted',
      priority_score: priority.score,
      priority_breakdown: JSON.stringify(priority.breakdown),
    });
    await waitingList.place(await find('quarter_applications', application.id));
    return find('quarter_applications', application.id);
  });
}

/** Everyone who may approve applications (holds application.decide): Super Admins, in practice. */
const approvers = () =>
  query(
    `SELECT DISTINCT u.id, u.name, u.email, u.mobile
       FROM users u
       JOIN role_user ru ON ru.user_id = u.id
       JOIN permission_role pr ON pr.role_id = ru.role_id
       JOIN permissions pm ON pm.id = pr.permission_id
      WHERE pm.slug = 'application.decide' AND u.is_active = 1`,
  );

/** The clerk has verified the application and its details: pass it on to the Super Admin for approval. */
export async function forwardApplication(application, clerk, remarks = null) {
  await update('quarter_applications', application.id, {
    status: 'forwarded',
    forwarded_by: clerk.id,
    forwarded_at: nowStr(),
    forward_remarks: remarks,
  });
  await waitingList.reRank(application.preferred_quarter_type); // joins the Super Admin's line
  await audit('application.forward', subject('application', application.id), 'Clerk forwarded the application to the Super Admin', { remarks });

  const owner = await userOfProfile(application.employee_profile_id);
  for (const admin of await approvers()) {
    await notify(admin, 'application_forwarded', `Application ${application.reference_no}${application.priority_number ? ` (priority number ${application.priority_number})` : ''} of ${owner?.name ?? 'the employee'} was approved by the clerk and is waiting for your approval.`, 'Application Awaiting Approval', ['email']);
  }
  await notify(owner, 'application_forwarded_employee', `Your application has been approved by the clerk. Application number: ${application.reference_no}${application.priority_number ? `; priority number: ${application.priority_number}` : ''}.`, 'Application Approved by Clerk', ['email', 'sms'], { smsVars: [application.reference_no, application.priority_number ?? ''] });
  return find('quarter_applications', application.id);
}

/** The clerk's check failed: the application stops here and the employee is told why. */
export async function rejectApplication(application, clerk, remarks) {
  await update('quarter_applications', application.id, {
    status: 'rejected',
    decided_by: clerk.id,
    decided_at: nowStr(),
    remarks,
  });
  await audit('application.reject', subject('application', application.id), 'Clerk rejected the application', { remarks });
  await notify(
    await userOfProfile(application.employee_profile_id),
    'application_rejected',
    `Application ${application.reference_no} was rejected: ${remarks}`,
    'Application Rejected',
    ['email'],
  );
  return find('quarter_applications', application.id);
}

/** The Super Admin rejects an application of the line. (Approving allots a quarter: see approveBatch.) */
export async function rejectByAdmin(application, officer, remarks = null) {
  await update('quarter_applications', application.id, {
    status: 'rejected',
    decided_by: officer.id,
    decided_at: nowStr(),
    remarks,
  });
  await waitingList.remove(application);

  await audit('application.decide', subject('application', application.id), 'Rejected', { remarks });
  await notify(
    await userOfProfile(application.employee_profile_id),
    'application_rejected',
    `Your application ${application.reference_no} was rejected${remarks ? `: ${remarks}` : '.'}`,
    'Application Rejected',
    ['email'],
  );
  return find('quarter_applications', application.id);
}

/**
 * The Super Admin approves applications of the line in one go (e.g. the top 10% / 20%) and approval = allotment: each approved
 * applicant is given a vacant quarter at once, in the first of their colony choices that has one (1st choice, else 2nd, ...). Those for whom none of their choices has a vacant quarter
 * stay in the line. Nothing is applied when an id is not waiting for approval, or when nobody can be allotted a quarter.
 * Returns { allotted: [{ application, allotment, quarter, choice_no }], skipped: [application] }.
 */
export function approveBatch(ids, officer, remarks = null) {
  return transaction(async () => {
    const applications = [];
    for (const id of ids) {
      const application = await first('SELECT * FROM quarter_applications WHERE id = ? FOR UPDATE', [id]);
      if (!application) throw new DomainError(`Application #${id} does not exist.`, 'application_ids');
      if (application.status !== 'forwarded') {
        throw new DomainError(`Application ${application.reference_no} is no longer waiting for approval (${application.status}).`, 'application_ids');
      }
      await assertNotOwnApplication(application, officer, 'approve');
      applications.push(application);
    }
    // best place in the line first: they choose first
    const ranks = new Map((await query('SELECT quarter_application_id, `rank` FROM waiting_list_entries WHERE is_active = 1 AND quarter_application_id IN (?)', [ids])).map((r) => [r.quarter_application_id, r.rank ?? 1e9]));
    applications.sort((a, b) => (ranks.get(a.id) ?? 1e9) - (ranks.get(b.id) ?? 1e9));

    const allotted = [];
    const skipped = [];
    for (const application of applications) {
      const result = await autoAllot(application, officer);
      if (!result) { skipped.push(application); continue; }
      await update('quarter_applications', application.id, { decided_by: officer.id, decided_at: nowStr(), remarks });
      await audit('application.decide', subject('application', application.id), 'Approved and a quarter allotted', {
        remarks, quarter: result.quarter.quarter_number, colony: result.quarter.colony_name, choice_no: result.choice_no,
      });
      allotted.push({ application: await find('quarter_applications', application.id), employee_name: (await userOfProfile(application.employee_profile_id))?.name ?? null, ...result });
    }
    if (!allotted.length) {
      const types = [...new Set(applications.map((a) => quarterTypeLabel(a.preferred_quarter_type)))].join(', ');
      throw new DomainError(`None of the chosen colonies has a vacant ${types} quarter, so nobody was approved. They stay in the line.`, 'application_ids');
    }
    return { allotted, skipped };
  });
}

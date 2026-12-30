import { config } from '../config/index.js';
import { find, first, insert, query, transaction, update } from '../db.js';
import { CLEARANCE_STEPS, stepLabel } from '../domain.js';
import { DomainError } from '../utils/http.js';
import { compactDate, randomUpper } from '../utils/helpers.js';
import { nowStr, todayStr } from '../utils/dates.js';
import { audit, subject } from './audit.js';
import { generateCertificate } from './certificates.js';
import { notify } from './notifications.js';

/**
 * The government quarter an employee named in the profile (Govt. Quarter in Delhi), or null. A gazetted employee names type, colony and number in the officer profile (older profiles only the type).
 * Such a quarter is not an allotment of this system, but its holder vacates it through the same clearance.
 */
export function govtQuarterOfProfile(profile) {
  if (profile.address_type === 'govt_quarter') {
    return { quarter_type: profile.quarter_type ?? '', colony_name: profile.quarter_colony ?? '', quarter_number: profile.quarter_number ?? '' };
  }
  let od = null;
  try { od = profile.officer_data ? JSON.parse(profile.officer_data) : null; } catch { od = null; }
  if (od?.residence === 'govt_quarter') return { quarter_type: od.current_quarter_type ?? '', colony_name: od.current_quarter_colony ?? '', quarter_number: od.current_quarter_number ?? '' };
  return null;
}

/** Module 8 - raise a vacation request and initialise the clearance workflow. allotment is null for the quarter named in the profile. */
export function initiateVacation(allotment, data) {
  return transaction(async () => {
    const steps = config.rqms.vacationClearanceSteps;

    const id = await insert('vacation_requests', {
      reference_no: `VAC-${compactDate()}-${randomUpper(4)}`,
      allotment_id: allotment?.id ?? null,
      quarter_id: allotment?.quarter_id ?? data.quarter_id ?? null,
      employee_profile_id: allotment?.employee_profile_id ?? data.employee_profile_id,
      trigger: data.trigger,
      requested_vacation_date: data.requested_vacation_date,
      reason: data.reason ?? null,
      form_data: data.form_data ? JSON.stringify(data.form_data) : null,
      status: 'in_clearance',
      current_step: steps[0],
    });

    for (const [i, step] of steps.entries()) {
      await insert('vacation_clearances', {
        vacation_request_id: id,
        step,
        sequence: i + 1,
        status: 'pending',
      });
    }

    const quarterId = allotment?.quarter_id ?? data.quarter_id;
    // a quarter of the master that was occupied outside the system is marked as being vacated too
    if (quarterId && (allotment || (await find('quarters', quarterId))?.status === 'occupied')) await update('quarters', quarterId, { status: 'vacation_pending' });
    await audit('vacation.initiate', subject('vacation_request', id), 'Vacation workflow started');
    const created = await find('vacation_requests', id);
    for (const desk of await usersWithRole(CLEARANCE_STEPS[steps[0]]?.role)) {
      await notify(desk, 'vacation_pending', `Vacation request ${created.reference_no} is waiting for your clearance (${stepLabel(steps[0])}).`, 'Vacation Request Waiting', ['email']);
    }
    return created;
  });
}

/**
 * Module 9 - act on the current clearance step. The caller has already verified that
 * the user holds the permission mapped to this step.
 */
export function actOnClearance(vacation, step, actor, approve, data = {}) {
  return transaction(async () => {
    const clearance = await first(
      'SELECT * FROM vacation_clearances WHERE vacation_request_id = ? AND step = ?',
      [vacation.id, step],
    );
    if (!clearance) throw new DomainError('Unknown clearance step.', 'step');

    // Enforce ordering: only the current step of an in-progress request may be acted upon.
    if (vacation.status !== 'in_clearance' || vacation.current_step !== step) {
      throw new DomainError('This is not the current clearance step.', 'step');
    }

    // The Inventory Form is part of the inspection: it has to be filled in before the inspection can be approved.
    let hasDamage = data.has_damage ?? null;
    if (step === 'works') {
      const inv = data.inventory;
      if (approve && !inv?.items?.length) {
        throw new DomainError('Fill in the Inventory Form (fittings and fixtures) before approving the inspection.', 'inventory');
      }
      if (inv) {
        inv.all_complete = !!inv.all_complete && !inv.items.some((i) => i.condition === 'missing'); // a missing fitting means the list is not complete
        hasDamage = hasDamage || inv.items.some((i) => i.condition !== 'good');
        await update('vacation_requests', vacation.id, {
          inventory: JSON.stringify({ ...inv, filled_by: actor.name, filled_at: nowStr() }),
        });
      }
    }

    // SSE/Power fills in the final meter reading (the bill)
    if (step === 'power' && approve && (data.meter_reading === null || data.meter_reading === undefined)) {
      throw new DomainError('Enter the final meter reading before submitting the bill.', 'meter_reading');
    }
    // SSE/Estate signs the form and receives the keys the employee handed in at the Quarter Section
    if (step === 'estate' && approve) {
      if (!data.keys_received) throw new DomainError('Confirm that the keys have been received before signing the form.', 'keys_received');
      await update('vacation_requests', vacation.id, { keys_received_on: todayStr() });
    }

    await update('vacation_clearances', clearance.id, {
      status: approve ? 'approved' : 'rejected',
      handled_by: actor.id,
      meter_reading: data.meter_reading ?? null,
      dues_amount: data.dues_amount ?? null,
      has_damage: hasDamage,
      remarks: data.remarks ?? null,
      acted_at: nowStr(),
    });

    if (!approve) {
      await update('vacation_requests', vacation.id, { status: 'rejected', current_step: null });
      await restoreQuarter(vacation);
      await audit('vacation.clearance.reject', subject('vacation_request', vacation.id), `${stepLabel(step)} rejected`);
      await notify(
        await userOfProfile(vacation.employee_profile_id), 'vacation_rejected',
        `Your vacation request ${vacation.reference_no} was rejected at ${stepLabel(step)}: ${data.remarks}. You can correct the problem and apply again.`,
        'Vacation Request Rejected', ['email', 'sms'],
      );
      return find('vacation_clearances', clearance.id);
    }

    // Issue step-specific certificate where applicable.
    const certType = { power: 'electrical_clearance' }[step];
    if (certType) {
      await generateCertificate(
        subject('vacation_request', vacation.id),
        certType,
        {
          reference_no: vacation.reference_no,
          meter_reading: data.meter_reading ?? null,
          dues_amount: data.dues_amount ?? 0,
        },
        actor.id,
      );
    }

    // Advance to the next pending step, or complete.
    const next = await first(
      `SELECT * FROM vacation_clearances WHERE vacation_request_id = ? AND status = 'pending' ORDER BY sequence ASC LIMIT 1`,
      [vacation.id],
    );
    if (next) {
      await update('vacation_requests', vacation.id, { current_step: next.step });
      await audit('vacation.clearance.pending', subject('vacation_request', vacation.id), `Awaiting ${stepLabel(next.step)}`);
      for (const desk of await usersWithRole(CLEARANCE_STEPS[next.step]?.role)) {
        await notify(desk, 'vacation_pending', `Vacation request ${vacation.reference_no} is waiting for your clearance (${stepLabel(next.step)}).`, 'Vacation Request Waiting', ['email']);
      }
    } else {
      await completeVacation(vacation, actor);
    }

    await audit('vacation.clearance.approve', subject('vacation_request', vacation.id), `${stepLabel(step)} approved`);
    return find('vacation_clearances', clearance.id);
  });
}

async function userOfProfile(profileId) {
  return first('SELECT u.id, u.name, u.email, u.mobile FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?', [profileId]);
}

const usersWithRole = (slug) => (slug
  ? query('SELECT DISTINCT u.id, u.name, u.email, u.mobile FROM users u JOIN role_user ru ON ru.user_id = u.id JOIN roles r ON r.id = ru.role_id WHERE r.slug = ? AND u.is_active = 1', [slug])
  : Promise.resolve([]));

/** A rejected vacation request puts the quarter back as it was (the employee still lives there and may apply again). */
async function restoreQuarter(vacation) {
  if (!vacation.quarter_id) return;
  const quarter = await find('quarters', vacation.quarter_id);
  if (quarter?.status !== 'vacation_pending') return;
  const allotment = vacation.allotment_id ? await find('allotments', vacation.allotment_id) : null;
  await update('quarters', quarter.id, { status: allotment && allotment.status !== 'possession_taken' ? 'allotted' : 'occupied' });
}

/** Final step done - generate NOC + handover docs, free the quarter, end occupancy. */
async function completeVacation(vacation, actor) {
  const today = todayStr();
  await update('vacation_requests', vacation.id, { status: 'completed', current_step: null, completed_at: nowStr() });
  await audit('vacation.complete', subject('vacation_request', vacation.id), `Vacation ${vacation.reference_no} completed; the keys were received`);
  if (vacation.allotment_id) {
    await update('allotments', vacation.allotment_id, { status: 'vacated', vacated_on: today });
    await update('quarters', vacation.quarter_id, { status: 'vacant', current_occupant_id: null });
    const stillHolds = await first("SELECT id FROM allotments WHERE employee_profile_id = ? AND id <> ? AND status IN ('accepted', 'possession_taken') LIMIT 1", [vacation.employee_profile_id, vacation.allotment_id]);
    if (!stillHolds) await update('employee_profiles', vacation.employee_profile_id, { has_active_allotment: 0 });
    const occupancies = await query('SELECT id FROM occupancies WHERE allotment_id = ?', [vacation.allotment_id]);
    for (const occ of occupancies) await update('occupancies', occ.id, { is_current: 0, end_date: today });
  } else if (vacation.quarter_id && (await find('quarters', vacation.quarter_id))?.status === 'vacation_pending') {
    // the quarter named in the profile (found in the quarter master): it is free again
    await update('quarters', vacation.quarter_id, { status: 'vacant', current_occupant_id: null });
  }

  // Module 11 - auto-generate clearance documents.
  for (const type of ['vacation_noc', 'no_due_certificate', 'handover_certificate']) {
    await generateCertificate(subject('vacation_request', vacation.id), type, { reference_no: vacation.reference_no }, actor.id);
  }

  const user = await first(
    'SELECT u.id, u.name, u.email, u.mobile FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?',
    [vacation.employee_profile_id],
  );
  await notify(
    user,
    'noc_generated',
    `Vacation cleared for ${vacation.reference_no}. NOC & No-Due certificate are available.`,
    'Clearance Completed',
    ['email', 'sms'],
  );
}

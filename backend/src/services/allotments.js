import { find, first, insert, isDuplicateKey, query, transaction, update } from '../db.js';
import { isOfferedColony } from '../domain.js';
import { DomainError } from '../utils/http.js';
import { compactDate, randomUpper } from '../utils/helpers.js';
import { nowStr, todayStr } from '../utils/dates.js';
import { audit, subject } from './audit.js';
import { generateCertificate } from './certificates.js';
import { notify } from './notifications.js';
import * as waitingList from './waitingList.js';

/**
 * The only way a quarter is allotted (through autoAllot, from the approval queue): gives `quarter` (vacant, row already locked) to the applicant of `application` inside the running transaction:
 * the allotment order, the statuses, the waiting line and the notification. The allotment starts as 'accepted'
 * (= allotted, waiting for possession): nobody has to accept it.
 */
async function allotTo(application, quarter, approver) {
  const profile = await find('employee_profiles', application.employee_profile_id);
  const user = await first('SELECT id, name, email, mobile FROM users WHERE id = ?', [profile.user_id]);

  let allotmentId;
  let orderNo;
  for (let attempt = 0; ; attempt++) {
    orderNo = `AO-${compactDate()}-${randomUpper(4)}`;
    try {
      allotmentId = await insert('allotments', {
        allotment_order_no: orderNo,
        quarter_id: quarter.id,
        quarter_application_id: application.id,
        employee_profile_id: application.employee_profile_id,
        status: 'accepted',
        offered_at: nowStr(), // the day it was allotted
        responded_at: nowStr(),
        approved_by: approver.id,
      });
      break;
    } catch (err) {
      if (isDuplicateKey(err) && attempt < 5) continue;
      throw err;
    }
  }

  await update('quarters', quarter.id, { status: 'allotted' });
  await update('quarter_applications', application.id, { status: 'allotted' });
  await waitingList.remove(application);

  // Module 6 - generate the allotment order document.
  await generateCertificate(
    subject('allotment', allotmentId),
    'allotment_order',
    {
      allotment_order_no: orderNo,
      quarter: {
        quarter_number: quarter.quarter_number,
        quarter_type: quarter.quarter_type,
        colony_name: quarter.colony_name,
        station: quarter.station,
      },
      employee: { employee_id: profile.employee_id, designation: profile.designation },
    },
    approver.id,
  );

  await audit('allotment.offer', subject('allotment', allotmentId), 'Quarter allotted to the applicant');
  await notify(
    user,
    'quarter_allotted',
    `Your application ${application.reference_no} has been approved. Quarter ${quarter.quarter_number}${quarter.colony_name ? ` (${quarter.colony_name})` : ''} has been allotted to you. Order ${orderNo}. Now apply for your possession slip on the portal.`,
    'Application Approved - Quarter Allotted',
    ['email', 'sms', 'whatsapp'],
  );
  return find('allotments', allotmentId);
}

/**
 * Approval = allotment. The applicant gets a vacant quarter of their type in the first of their colony choices that has one:
 * the 1st choice if it has a vacant quarter, otherwise the 2nd, then the 3rd ... Only their own choices are used: when none of
 * them has a vacant quarter the applicant is not allotted (null) and stays in the line.
 * Returns { allotment, quarter, choice_no } or null. Runs inside the caller's transaction (the quarter row is locked).
 */
export async function autoAllot(application, approver) {
  const type = application.preferred_quarter_type;
  const choices = (await query('SELECT colony_name FROM application_colony_preferences WHERE quarter_application_id = ? ORDER BY priority', [application.id])).map((r) => r.colony_name);
  for (const [i, colony] of choices.entries()) {
    if (!isOfferedColony(colony)) continue; // colonies no longer offered (older applications may still list them)
    const quarter = await first("SELECT * FROM quarters WHERE quarter_type = ? AND status = 'vacant' AND colony_name = ? ORDER BY id LIMIT 1 FOR UPDATE", [type, colony]);
    if (quarter) return { allotment: await allotTo(application, quarter, approver), quarter, choice_no: i + 1 };
  }
  return null;
}

/** Module 7 - record possession: start occupancy, mark the quarter occupied. Called when the SSE/Estate signs the possession slip. */
export function takePossession(allotment, actor, { date = null } = {}) {
  return transaction(async () => {
    const today = date ?? todayStr();
    await update('allotments', allotment.id, { status: 'possession_taken', possession_date: today });

    const quarter = await find('quarters', allotment.quarter_id);
    await update('quarters', quarter.id, { status: 'occupied', current_occupant_id: allotment.employee_profile_id });

    const occupancyId = await insert('occupancies', {
      quarter_id: quarter.id,
      allotment_id: allotment.id,
      employee_profile_id: allotment.employee_profile_id,
      start_date: today,
      is_current: 1,
    });

    await update('employee_profiles', allotment.employee_profile_id, { has_active_allotment: 1 });

    await generateCertificate(
      subject('allotment', allotment.id),
      'possession_letter',
      { allotment_order_no: allotment.allotment_order_no },
      actor.id,
    );
    await generateCertificate(
      subject('allotment', allotment.id),
      'occupancy_certificate',
      { quarter: quarter.quarter_number },
      actor.id,
    );

    await audit('allotment.possession', subject('allotment', allotment.id), 'Possession taken; occupancy started');
    return find('occupancies', occupancyId);
  });
}

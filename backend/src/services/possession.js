import crypto from 'node:crypto';
import { find, first, insert, isDuplicateKey, query, transaction, update } from '../db.js';
import { LETTER_ISSUERS, quarterTypeLabel } from '../domain.js';
import { DomainError } from '../utils/http.js';
import { compactDate, parseJson, randomUpper } from '../utils/helpers.js';
import { nowStr, todayStr } from '../utils/dates.js';
import { audit, subject } from './audit.js';
import { takePossession } from './allotments.js';
import { notify } from './notifications.js';
import { parseOfficerData } from './officerProfile.js';

/**
 * The Possession Slip.
 *   1. The employee asks for it (POST /possession-requests): either for a quarter the Super Admin allotted in the system (source 'system')
 *      or for a quarter allotted outside it by a Div / Med / HQ / RPF / DAHC letter (source 'letter', the letter is attached).
 *   2. SSE/Estate approves (for a 'letter' request this makes the allotment record) or rejects with a reason; the employee corrects and sends it again.
 *   3. SSE/Estate fills in the charges and signs the slip; possession is recorded and the quarter becomes occupied.
 */

const norm = (v) => String(v ?? '').trim().toLowerCase();

/** Name, designation, pay ... of the employee as they go on the slip (a gazetted employee's come from the officer profile). */
export function employeeSnapshot(profile, user) {
  const od = parseOfficerData(profile) ?? {};
  return {
    name: user.name,
    father_name: profile.father_name ?? null,
    designation: profile.designation ?? od.designation ?? null,
    grade_pay: profile.grade_pay ?? od.grade_pay ?? null,
    pay_level: profile.pay_level ?? od.pay_level ?? null,
    date_of_birth: profile.date_of_birth ?? null,
    date_of_appointment: profile.date_of_appointment ?? od.date_of_appointment ?? null,
    hrms_id: profile.hrms_id ?? user.hrms_id ?? null,
    mobile: user.mobile ?? null,
    email: user.email ?? null,
  };
}

/** The quarter master row that matches a quarter named by number + colony + type (null when the master has none). */
export function findMasterQuarter({ quarter_number, colony_name, quarter_type }, { lock = false } = {}) {
  return first(
    `SELECT * FROM quarters WHERE LOWER(TRIM(quarter_number)) = ? AND quarter_type = ? AND LOWER(TRIM(COALESCE(colony_name, ''))) = ? ORDER BY id LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [norm(quarter_number), quarter_type, norm(colony_name)],
  );
}

/** What the SSE/Estate has to know about the quarter a request names: is it in the master, is it free, who holds it. */
export async function quarterCheck(named) {
  const q = await findMasterQuarter(named);
  if (!q) return { found: false, ok: false, message: 'This quarter is not in the quarter master. Tick "Add it to the quarter master" to approve, or correct the details.' };
  const holder = await first(
    `SELECT u.name, p.employee_id, o.id AS occupancy_id, o.allotment_id FROM occupancies o
       JOIN employee_profiles p ON p.id = o.employee_profile_id JOIN users u ON u.id = p.user_id
      WHERE o.quarter_id = ? AND o.is_current = 1 LIMIT 1`,
    [q.id],
  ) ?? (q.current_occupant_id ? await first('SELECT u.name, p.employee_id FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?', [q.current_occupant_id]) : null);
  const openVacation = await first("SELECT reference_no FROM vacation_requests WHERE quarter_id = ? AND status IN ('submitted', 'in_clearance')", [q.id]);
  const ok = q.status === 'vacant';
  return {
    found: true,
    ok,
    quarter: { id: q.id, quarter_number: q.quarter_number, quarter_type: q.quarter_type, colony_name: q.colony_name, status: q.status },
    holder: holder ? { name: holder.name, employee_id: holder.employee_id ?? null } : null,
    open_vacation: openVacation?.reference_no ?? null,
    message: ok ? null
      : `In the quarter master this quarter is "${q.status}"${holder ? ` (${holder.name}${holder.employee_id ? `, ${holder.employee_id}` : ''})` : ''}. Approve only if the allotment letter is genuine; the earlier record will then be closed.`,
  };
}

const openStatuses = ['submitted', 'approved', 'signed'];

/** The reasons an employee cannot ask for a (new) possession slip; null when they can. */
export async function applyBlock(profile) {
  // a Change / Alternate accommodation request is made by somebody who holds a quarter: the new quarter's slip is allowed (they vacate the old one after)
  const moving = await first(
    `SELECT al.id FROM allotments al JOIN quarter_applications qa ON qa.id = al.quarter_application_id
      WHERE al.employee_profile_id = ? AND al.status = 'accepted' AND qa.request_category IN ('unpopular', 'change', 'alternate') LIMIT 1`,
    [profile.id],
  );
  if (profile.has_active_allotment && !moving) return 'You already hold a quarter, so you cannot apply for a possession slip of another quarter.';
  const open = await first(
    `SELECT s.status FROM possession_slips s LEFT JOIN allotments a ON a.id = s.allotment_id
      WHERE s.employee_profile_id = ? AND (s.status IN ('submitted', 'approved') OR (s.status = 'signed' AND a.status IN ('accepted', 'possession_taken') AND ?))
      LIMIT 1`,
    [profile.id, moving ? 0 : 1],
  );
  if (open) return open.status === 'signed' ? 'Your possession slip is already issued.' : 'You already have a possession slip request in progress.';
  return null;
}

async function userOf(profileId) {
  return first('SELECT u.id, u.name, u.email, u.mobile FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?', [profileId]);
}

/** Everyone who holds possession.review (SSE/Estate): told when a request comes in. */
const reviewers = () =>
  query(
    `SELECT DISTINCT u.id, u.name, u.email, u.mobile FROM users u
       JOIN role_user ru ON ru.user_id = u.id JOIN permission_role pr ON pr.role_id = ru.role_id
       JOIN permissions pm ON pm.id = pr.permission_id
      WHERE pm.slug = 'possession.review' AND u.is_active = 1`,
  );

export async function notifyReviewers(slip, who) {
  for (const r of await reviewers()) {
    await notify(r, 'possession_requested', `${who} has applied for a possession slip (request #${slip.id}). It is waiting for your approval.`, 'Possession Slip Request', ['email']);
  }
}

/** Approve a request. source 'letter': the allotment is made here (quarter checked / added to the master, an earlier holder closed). */
export function approveRequest(slip, reviewer, opts = {}) {
  return transaction(async () => {
    const row = await first('SELECT * FROM possession_slips WHERE id = ? FOR UPDATE', [slip.id]);
    if (row.status !== 'submitted') throw new DomainError('Only a request that is waiting for review can be approved.', 'status');
    const data = parseJson(row.data) ?? {};
    const profile = await find('employee_profiles', row.employee_profile_id);
    const owner = await userOf(profile.id);
    let allotmentId = row.allotment_id;

    if (row.source === 'letter') {
      const named = opts.quarter ?? parseJson(row.quarter_data) ?? {};
      const wanted = { quarter_number: String(named.quarter_number ?? '').trim(), colony_name: String(named.colony_name ?? '').trim(), quarter_type: named.quarter_type };
      if (!wanted.quarter_number || !wanted.quarter_type) throw new DomainError('The quarter number and type are required.', 'quarter');
      let quarter = await findMasterQuarter(wanted, { lock: true });
      if (!quarter) {
        if (!opts.create_quarter) throw new DomainError('This quarter is not in the quarter master. Tick "Add it to the quarter master" to approve, or correct the details.', 'quarter');
        const id = await insert('quarters', {
          quarter_number: wanted.quarter_number, quarter_type: wanted.quarter_type, colony_name: wanted.colony_name || null,
          station: profile.station ?? null, pool: String(row.letter_issuer ?? '').toUpperCase() || null, status: 'vacant',
        });
        quarter = await first('SELECT * FROM quarters WHERE id = ? FOR UPDATE', [id]);
        await audit('quarter.create', subject('quarter', id), 'Quarter added to the master while approving a possession slip request', { request: row.id });
      } else if (quarter.status !== 'vacant') {
        if (!opts.override) throw new DomainError(`This quarter is "${quarter.status}" in the quarter master. Confirm that the allotment letter is genuine to approve; the earlier record will be closed.`, 'quarter');
        const open = await first("SELECT reference_no FROM vacation_requests WHERE quarter_id = ? AND status IN ('submitted', 'in_clearance')", [quarter.id]);
        if (open) throw new DomainError(`The vacation request ${open.reference_no} of this quarter is still open. Finish it first.`, 'quarter');
        await closeEarlierHolder(quarter, reviewer, row);
      }
      let orderNo;
      for (let attempt = 0; ; attempt++) {
        orderNo = `AO-${compactDate()}-${randomUpper(4)}`;
        try {
          allotmentId = await insert('allotments', {
            allotment_order_no: orderNo, quarter_id: quarter.id, quarter_application_id: null, employee_profile_id: profile.id,
            status: 'accepted', offered_at: row.letter_date ? `${String(row.letter_date).slice(0, 10)} 00:00:00` : nowStr(), responded_at: nowStr(), approved_by: reviewer.id,
            remarks: `Allotted by ${LETTER_ISSUERS[row.letter_issuer] ?? row.letter_issuer} letter no. ${row.letter_no ?? ''} dated ${String(row.letter_date ?? '').slice(0, 10)}`,
          });
          break;
        } catch (err) {
          if (isDuplicateKey(err) && attempt < 5) continue;
          throw err;
        }
      }
      await update('quarters', quarter.id, { status: 'allotted' });
      data.quarter = { quarter_number: quarter.quarter_number, quarter_type: quarter.quarter_type, colony_name: quarter.colony_name };
      await audit('allotment.letter', subject('allotment', allotmentId), 'Allotment recorded from an allotment letter while approving a possession slip request', { request: row.id, letter_no: row.letter_no, issuer: row.letter_issuer });
    }

    await update('possession_slips', row.id, { allotment_id: allotmentId, status: 'approved', reviewed_by: reviewer.id, reviewed_at: nowStr(), reject_reason: null, data: JSON.stringify(data) });
    await audit('possession.approve', subject('possession_slip', row.id), 'SSE/Estate approved the possession slip request');
    await notify(owner, 'possession_approved', 'Your possession slip request has been approved by the SSE/Estate. The slip will be signed and shown in your profile.', 'Possession Slip Approved', ['email', 'sms']);
    return find('possession_slips', row.id);
  });
}

/** The quarter was shown as held by somebody else, but the allotment letter says it is now this employee's: close the earlier record. */
async function closeEarlierHolder(quarter, reviewer, row) {
  const today = todayStr();
  const occupancies = await query('SELECT * FROM occupancies WHERE quarter_id = ? AND is_current = 1 FOR UPDATE', [quarter.id]);
  for (const o of occupancies) {
    await update('occupancies', o.id, { is_current: 0, end_date: today });
    if (o.allotment_id) await update('allotments', o.allotment_id, { status: 'vacated', vacated_on: today });
    const other = await first("SELECT id FROM allotments WHERE employee_profile_id = ? AND status IN ('accepted', 'possession_taken') LIMIT 1", [o.employee_profile_id]);
    if (!other) await update('employee_profiles', o.employee_profile_id, { has_active_allotment: 0 });
  }
  // an allotment of the system that has not been taken yet is closed too
  const pending = await query("SELECT id FROM allotments WHERE quarter_id = ? AND status = 'accepted'", [quarter.id]);
  for (const a of pending) await update('allotments', a.id, { status: 'vacated', vacated_on: today });
  await update('quarters', quarter.id, { current_occupant_id: null });
  await audit('quarter.holder_closed', subject('quarter', quarter.id), 'The earlier record of the quarter was closed on the strength of an allotment letter', { request: row.id, status_was: quarter.status });
}

export async function rejectRequest(slip, reviewer, reason) {
  if (slip.status !== 'submitted') throw new DomainError('Only a request that is waiting for review can be rejected.', 'status');
  await update('possession_slips', slip.id, { status: 'rejected', reviewed_by: reviewer.id, reviewed_at: nowStr(), reject_reason: reason });
  await audit('possession.reject', subject('possession_slip', slip.id), 'SSE/Estate rejected the possession slip request', { reason });
  await notify(await userOf(slip.employee_profile_id), 'possession_rejected', `Your possession slip request was rejected: ${reason}. You can correct it and apply again.`, 'Possession Slip Request Rejected', ['email', 'sms']);
  return find('possession_slips', slip.id);
}

/** 1-EO/Possession/2026/001: a running number for each year. */
async function nextSlipNo(year) {
  const prefix = `1-EO/Possession/${year}/`;
  const last = await first('SELECT MAX(CAST(SUBSTRING(slip_no, ?) AS UNSIGNED)) AS n FROM possession_slips WHERE slip_no LIKE ?', [prefix.length + 1, `${prefix}%`]);
  return { prefix, n: Number(last?.n ?? 0) + 1 };
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.randomBytes(10), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

/** The SSE/Estate signs: slip number, charges and signature are fixed, possession is recorded. */
export function signRequest(slip, signer, charges, signature) {
  return transaction(async () => {
    const row = await first('SELECT * FROM possession_slips WHERE id = ? FOR UPDATE', [slip.id]);
    if (row.status !== 'approved') throw new DomainError('Only an approved request can be signed.', 'status');
    const data = parseJson(row.data) ?? {};
    const allotment = await find('allotments', row.allotment_id);
    if (allotment.status !== 'accepted') throw new DomainError('Possession of this quarter is already recorded.', 'allotment');
    const year = new Date().getFullYear();
    let seq = (await nextSlipNo(year)).n;
    const verification = newCode();
    let attempt = 0;
    for (;; attempt++, seq++) {
      const slipNo = `1-EO/Possession/${year}/${String(seq).padStart(3, '0')}`;
      try {
        await update('possession_slips', row.id, {
          status: 'signed', slip_no: slipNo, slip_date: todayStr(), charges: JSON.stringify(charges), signed_by: signer.id, signed_at: nowStr(),
          signer_snapshot: JSON.stringify({ name: signer.name, designation: 'SSE/Estate', signature }), verification_code: verification,
        });
        break;
      } catch (err) {
        if (isDuplicateKey(err) && attempt < 5) continue;
        throw err;
      }
    }
    // possession starts on the date the employee gave (never in the future)
    const from = String(data.possession_from ?? '').slice(0, 10);
    await takePossession(allotment, signer, { date: from && from <= todayStr() ? from : todayStr() });
    await audit('possession.sign', subject('possession_slip', row.id), 'SSE/Estate signed the possession slip; possession recorded');
    await notify(await userOf(row.employee_profile_id), 'possession_signed', 'Your possession slip has been signed. You can view and download it from your profile.', 'Possession Slip Issued', ['email', 'sms']);
    return find('possession_slips', row.id);
  });
}

export const quarterLabel = (q) => (q ? `${q.quarter_number}${q.colony_name ? `, ${q.colony_name}` : ''} (${quarterTypeLabel(q.quarter_type)})` : null);
export { openStatuses };

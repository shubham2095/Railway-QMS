import { VACATION_TRIGGER_LABELS } from '../lib/constants.js';
import { fmtDate } from '../lib/format.js';

/** A value filled into the printed form: bold, underlined, "...." when empty. */
const V = ({ children }) => <span className="border-b border-slate-400 px-1 font-semibold text-ink">{children || '        '}</span>;

/**
 * The Quarter Vacation Form (Delhi Area Allotment Committee, DRM's Office, New Delhi) filled in with what the employee submitted.
 * `printable` marks it as the part of the page that is printed.
 */
export default function VacationFormView({ vacation, form, printable = true }) {
  const e = form.employee ?? {};
  const reasonLabel = VACATION_TRIGGER_LABELS[vacation.trigger] ?? vacation.trigger;
  const row = (n, label, content) => (
    <li className="flex gap-3"><span className="w-5 shrink-0 text-slate-500">{n}.</span><span className="min-w-0 flex-1"><span className="text-slate-600">{label}</span> {content}</span></li>
  );
  return (
    <div className={`${printable ? 'print-area' : ''} rounded-xl border border-edge bg-white p-6 text-[13px] leading-7 text-slate-700 sm:p-8`}>
      <div className="mb-5 text-center">
        <p className="font-display text-base font-bold tracking-wide text-ink">QUARTER VACATION FORM</p>
        <p className="text-xs text-slate-500">(रेलवे आवास खाली करने हेतु) &middot; Northern Railway, Delhi Division</p>
      </div>
      <p className="mb-1">To,<br />The Secretary<br />Delhi Area Allotment Committee, DRM&rsquo;s Office, New Delhi.</p>
      <p className="mb-3">Sir,</p>
      <p>
        I have vacated Railway quarter No. <V>{form.quarter_number}</V>, type <V>{form.quarter_type}</V> at {/colony/i.test(form.colony_name ?? '') ? '' : 'Railway Colony '}<V>{form.colony_name}</V> on{' '}
        <V>{fmtDate(vacation.requested_vacation_date)}</V> which was allotted to me on account of <V>{form.allotted_on_account_of}</V> and now I am vacating this
        Railway quarter due to <V>{reasonLabel}</V>. Please give your reason of vacation as mentioned above: <V>{vacation.reason}</V>.
      </p>
      <p className="my-2 italic">
        &ldquo;I certify that I have not made any un-authorized construction in/around or adjoining the quarter&rdquo;{' '}
        <span className="not-italic font-semibold text-emerald-700">{form.no_unauthorized_construction ? '✓ certified' : ''}</span>
      </p>
      <p>
        Please arrange to take vacant physical possession of above noted Railway Flat/Quarter No. <V>{form.quarter_number}</V> at {/colony/i.test(form.colony_name ?? '') ? '' : 'Railway Colony '}<V>{form.colony_name}</V>.
        I have got removed/checked Electric Meter &amp; Electrical fittings &amp; fixtures provided in the Railway Flat/Quarter by the Electric staff of SSE/P.S./N. Railway{' '}
        <V>{form.electric_checked_by}</V> on <V>{form.electric_checked_on ? fmtDate(form.electric_checked_on) : ''}</V>.{' '}
        {form.transfer_status === 'transferred'
          ? <>I was transferred out of Delhi Area on <V>{fmtDate(form.transferred_on)}</V> and relieved from my office on <V>{fmtDate(form.relieved_on)}</V> <V>{form.relieved_shift}</V>.</>
          : <>I was never transferred out of Delhi Area.</>}
      </p>
      <ol className="mt-4 space-y-1">
        {row(1, 'Name (in block letters):', <><V>{String(e.name ?? '').toUpperCase()}</V> S/o, W/o <V>{e.father_name}</V></>)}
        {row(2, 'Designation & Office Address:', <V>{[e.designation, form.office_address].filter(Boolean).join(', ')}</V>)}
        {row(3, 'Present Rate of Pay & grade:', <><V>{e.grade_pay ? `Grade pay ${e.grade_pay}${e.pay_level ? ` (${e.pay_level})` : ''}` : ''}</V> Bill Unit No. <V>{form.bill_unit_no}</V></>)}
        {row(4, 'Date of Birth:', <><V>{fmtDate(e.date_of_birth)}</V> Date of Appt. <V>{fmtDate(e.date_of_appointment)}</V> Date of Retirement <V>{e.date_of_retirement ? fmtDate(e.date_of_retirement) : ''}</V></>)}
        {row(5, 'Bill Preparing Authority:', <><V>{form.bill_preparing_authority}</V> P.F. Account No. <V>{form.pf_account_no}</V></>)}
        {row(6, 'AADHAAR No.:', <><V>{form.aadhaar_no ? String(form.aadhaar_no).replace(/(\d{4})(?=\d)/g, '$1 ') : ''}</V> HRMS ID: <V>{e.hrms_id}</V></>)}
        {row(7, 'Mobile No.:', <><V>{e.mobile}</V> Email id: <V>{e.email}</V></>)}
        {row(8, 'NOC from INDRAPRASTHA GAS LIMITED (IGL):', <V>{form.igl_noc}</V>)}
        {row(9, 'Postal Address:', <V>{form.postal_address}</V>)}
      </ol>
      <div className="mt-10 flex justify-between text-xs text-slate-600">
        <div>Signature of Employee:<br />Date of vacation: <V>{fmtDate(vacation.requested_vacation_date)}</V></div>
        <div className="text-right">Signature of Secretary<br />Delhi Area Allotment Committee</div>
      </div>
      <div className="mt-6 border-t border-slate-200 pt-3 text-[11px] leading-5 text-slate-500">
        <p className="font-semibold">NOTE:</p>
        <p>&bull; Please ensure that no un-authorized construction exists in this unit. Also ensure that no malba (Debris) is kept/stored in or around the QUARTER.</p>
        <p>&bull; If such thing is found, then SSE/Estate or his representative will make visit for re-inspection after ten days of 1st inspection &amp; delay cost will be deducted from vacatee.</p>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { QUARTER_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { fmtDate, todayIso } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';
import { AADHAAR_MESSAGE, formatAadhaar, isValidAadhaar } from '../lib/validators.js';

const EMPTY = {
  allotment_id: '', own_type: '', own_colony: '', own_number: '', trigger: '', requested_vacation_date: todayIso(), reason: '', allotted_on_account_of: '',
  no_unauthorized_construction: false, electric_checked_by: '', electric_checked_on: '',
  transfer_status: 'never', transferred_on: '', relieved_on: '', relieved_shift: '', retirement_date: '',
  office_address: '', bill_unit_no: '', bill_preparing_authority: '', pf_account_no: '', aadhaar_no: '', igl_noc: '', postal_address: '',
};

/** A read-only line of the form (the employee's own details come from the profile). */
const Fixed = ({ label, children }) => (
  <div><p className="lbl">{label}</p><div className="input flex min-h-[2.5rem] items-center bg-canvas text-slate-600">{children || <span className="text-slate-300">—</span>}</div></div>
);

export default function VacationForm() {
  useHeader('Quarter Vacation Form', 'Delhi Area Allotment Committee — vacate your railway quarter');
  const q = useApi('/vacations/options');
  const navigate = useNavigate();
  const save = useAction();
  const [f, setF] = useState(EMPTY);
  const [localErr, setLocalErr] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  useEffect(() => {
    if (!q.data) return;
    setF((s) => ({
      ...s,
      allotment_id: s.allotment_id || q.data.allotments[0]?.id || (q.data.own_quarter ? 'own' : ''),
      own_type: s.own_type || q.data.own_quarter?.quarter_type || '',
      own_colony: s.own_colony || q.data.own_quarter?.colony_name || '',
      own_number: s.own_number || q.data.own_quarter?.quarter_number || '',
      postal_address: s.postal_address || q.data.employee?.current_address || q.data.previous?.postal_address || '',
      // what the employee typed in an earlier request (still editable)
      office_address: s.office_address || q.data.previous?.office_address || '',
      bill_preparing_authority: s.bill_preparing_authority || q.data.previous?.bill_preparing_authority || '',
      bill_unit_no: s.bill_unit_no || q.data.previous?.bill_unit_no || '',
      pf_account_no: s.pf_account_no || q.data.previous?.pf_no || '',
      aadhaar_no: s.aadhaar_no || formatAadhaar(q.data.previous?.aadhaar_no),
    }));
  }, [q.data]);

  const aadhaarError = localErr?.errors?.aadhaar_no?.[0] ?? save.error?.errors?.aadhaar_no?.[0] ?? null;

  const submit = async (e) => {
    e.preventDefault();
    const bad = {};
    if (!isValidAadhaar(f.aadhaar_no)) bad.aadhaar_no = [AADHAAR_MESSAGE];
    setLocalErr(Object.keys(bad).length ? { errors: bad } : null);
    if (Object.keys(bad).length) { document.getElementById('aadhaar_no')?.focus(); document.getElementById('aadhaar_no')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    const { own_type, own_colony, own_number, ...rest } = f;
    const body = f.allotment_id === 'own'
      ? { ...rest, allotment_id: '', own_quarter: { quarter_type: own_type, colony_name: own_colony.trim(), quarter_number: own_number.trim() } }
      : rest;
    const res = await save.run(() => api.post('/vacations', body));
    if (res) navigate(`/vacations/${res.id}`, { state: { flash: res.message } });
  };

  return (
    <Async q={q}>
      {({ allotments, triggers, employee, own_quarter: ownQuarter, has_open_own_request: openOwn }) => {
        if (allotments.length === 0 && !ownQuarter) {
          return <Navigate to="/vacations" replace state={{ flash: openOwn ? 'A vacation request for your present quarter is already open.' : 'You have no quarter that can be vacated (no active allotment, and your profile does not name a government quarter).' }} />;
        }
        const isOwn = f.allotment_id === 'own' || (allotments.length === 0 && !!ownQuarter);
        const al = isOwn ? {} : (allotments.find((a) => String(a.id) === String(f.allotment_id)) ?? allotments[0]);
        return (
          <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
            <ErrorBanner error={localErr ?? save.error} />

            <Card title="Quarter being vacated" subtitle="I have vacated Railway quarter ... which was allotted to me on account of ...">
              <div className="grid gap-4 sm:grid-cols-2">
                {allotments.length + (ownQuarter ? 1 : 0) > 1 && (
                  <div className="sm:col-span-2">
                    <label className="lbl">Quarter to vacate<Required /></label>
                    <select className="input" required value={f.allotment_id} onChange={set('allotment_id')}>
                      {allotments.map((a) => <option key={a.id} value={a.id}>{a.quarter_number} — {a.colony_name} ({a.allotment_order_no})</option>)}
                      {ownQuarter && <option value="own">My present government quarter (from my profile)</option>}
                    </select>
                  </div>
                )}
                {isOwn ? (<>
                  <div className="sm:col-span-2 rounded-lg bg-canvas px-4 py-3 text-xs text-rail">You named this government quarter in your profile. Check the details; the same clearance applies as for an allotted quarter.</div>
                  <div><label className="lbl" htmlFor="own_number">Quarter No.<Required /></label><input id="own_number" className="input" required maxLength={50} value={f.own_number} onChange={set('own_number')} /></div>
                  <div><label className="lbl" htmlFor="own_type">Type<Required /></label>
                    <select id="own_type" className="input" required value={f.own_type} onChange={set('own_type')}><option value="">Select…</option>{QUARTER_TYPES.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}</select></div>
                  <div className="sm:col-span-2"><label className="lbl" htmlFor="own_colony">Railway Colony<Required /></label><input id="own_colony" className="input" required maxLength={255} value={f.own_colony} onChange={set('own_colony')} /></div>
                </>) : (<>
                  <Fixed label="Quarter No.">{al.quarter_number}</Fixed>
                  <Fixed label="Type">{al.quarter_type ? quarterTypeLabel(al.quarter_type) : ''}</Fixed>
                  <Fixed label="Railway Colony">{al.colony_name}</Fixed>
                  <Fixed label="Allotted on">{al.possession_date ? fmtDate(al.possession_date) : ''}</Fixed>
                </>)}
                <div className="sm:col-span-2">
                  <label className="lbl" htmlFor="allotted_on_account_of">Allotted to me on account of<Required /></label>
                  <input id="allotted_on_account_of" className="input" required maxLength={255} value={f.allotted_on_account_of} onChange={set('allotted_on_account_of')} placeholder="e.g. regular allotment, medical ground, transfer" />
                </div>
                <div>
                  <label className="lbl" htmlFor="trigger">Vacating due to<Required /></label>
                  <select id="trigger" className="input" required value={f.trigger} onChange={set('trigger')}>
                    <option value="" disabled>Select the reason…</option>
                    {triggers.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="lbl" htmlFor="requested_vacation_date">Date of vacation<Required /></label>
                  <input id="requested_vacation_date" type="date" className="input" required value={f.requested_vacation_date} onChange={set('requested_vacation_date')} />
                </div>
                <div className="sm:col-span-2">
                  <label className="lbl" htmlFor="reason">Please give your reason of vacation as mentioned above{f.trigger === 'eviction' ? <Required /> : <span className="font-normal text-slate-400"> (optional)</span>}</label>
                  <textarea id="reason" rows="2" className="input" required={f.trigger === 'eviction'} maxLength={1000} value={f.reason} onChange={set('reason')} />
                </div>
              </div>
            </Card>

            <Card title="Certificate and clearances">
              <div className="space-y-4">
                <label className="flex items-start gap-2 text-sm text-ink">
                  <input type="checkbox" required className="mt-1 rounded border-edge text-rail focus:ring-rail" checked={f.no_unauthorized_construction} onChange={set('no_unauthorized_construction')} />
                  <span><i>I certify that I have not made any un-authorized construction in/around or adjoining the quarter.</i><Required /></span>
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2 -mb-2 text-xs text-slate-500">I have got removed/checked Electric Meter &amp; Electrical fittings &amp; fixtures by the Electric staff of SSE/P.S./N. Railway:</div>
                  <div><label className="lbl" htmlFor="electric_checked_by">Section / SSE<span className="font-normal text-slate-400"> (optional)</span></label><input id="electric_checked_by" className="input" maxLength={255} value={f.electric_checked_by} onChange={set('electric_checked_by')} /></div>
                  <div><label className="lbl" htmlFor="electric_checked_on">On<span className="font-normal text-slate-400"> (date)</span></label><input id="electric_checked_on" type="date" className="input" required={!!f.electric_checked_by} max={todayIso()} value={f.electric_checked_on} onChange={set('electric_checked_on')} /></div>
                </div>
                <fieldset className="space-y-3">
                  <legend className="lbl">Transfer out of Delhi Area<Required /></legend>
                  <div className="flex flex-wrap gap-4 text-sm text-ink">
                    <label className="flex items-center gap-2"><input type="radio" name="transfer_status" value="never" checked={f.transfer_status === 'never'} onChange={set('transfer_status')} /> I was never transferred out of Delhi Area</label>
                    <label className="flex items-center gap-2"><input type="radio" name="transfer_status" value="transferred" checked={f.transfer_status === 'transferred'} onChange={set('transfer_status')} /> I was transferred out of Delhi Area</label>
                  </div>
                  {f.transfer_status === 'transferred' && (
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div><label className="lbl" htmlFor="transferred_on">Transferred on<Required /></label><input id="transferred_on" type="date" className="input" required value={f.transferred_on} onChange={set('transferred_on')} /></div>
                      <div><label className="lbl" htmlFor="relieved_on">Relieved from my office on<Required /></label><input id="relieved_on" type="date" className="input" required value={f.relieved_on} onChange={set('relieved_on')} /></div>
                      <div>
                        <label className="lbl" htmlFor="relieved_shift">FN / AN<Required /></label>
                        <select id="relieved_shift" className="input" required value={f.relieved_shift} onChange={set('relieved_shift')}>
                          <option value="" disabled>Select…</option><option value="FN">FN (forenoon)</option><option value="AN">AN (afternoon)</option>
                        </select>
                      </div>
                    </div>
                  )}
                </fieldset>
              </div>
            </Card>

            <Card title="Your details" subtitle="Name, designation, pay, dates, HRMS ID, mobile and email are taken from your profile">
              <div className="grid gap-4 sm:grid-cols-2">
                <Fixed label="1. Name (in block letters)">{String(employee.name ?? '').toUpperCase()}</Fixed>
                <Fixed label="S/o, W/o">{employee.father_name}</Fixed>
                <Fixed label="Designation">{employee.designation}</Fixed>
                <div><label className="lbl" htmlFor="office_address">2. Office address<Required /></label><input id="office_address" className="input" required maxLength={500} value={f.office_address} onChange={set('office_address')} /></div>
                <Fixed label="3. Present rate of pay & grade">{employee.grade_pay ? `Grade pay ${employee.grade_pay}${employee.pay_level ? ` (${employee.pay_level})` : ''}` : ''}</Fixed>
                <div><label className="lbl" htmlFor="bill_unit_no">Bill unit no.<Required /></label><input id="bill_unit_no" className="input" required maxLength={50} value={f.bill_unit_no} onChange={set('bill_unit_no')} /></div>
                <Fixed label="4. Date of birth">{employee.date_of_birth ? fmtDate(employee.date_of_birth) : ''}</Fixed>
                <Fixed label="Date of appointment">{employee.date_of_appointment ? fmtDate(employee.date_of_appointment) : ''}</Fixed>
                {employee.retirement_date
                  ? <Fixed label="Date of retirement">{fmtDate(employee.retirement_date)}</Fixed>
                  : <div><label className="lbl" htmlFor="retirement_date">Date of retirement<span className="font-normal text-slate-400"> (not in your profile)</span></label><input id="retirement_date" type="date" className="input" value={f.retirement_date} onChange={set('retirement_date')} /></div>}
                <div />
                <div><label className="lbl" htmlFor="bill_preparing_authority">5. Bill preparing authority<Required /></label><input id="bill_preparing_authority" className="input" required maxLength={255} value={f.bill_preparing_authority} onChange={set('bill_preparing_authority')} /></div>
                <div><label className="lbl" htmlFor="pf_account_no">P.F. account no.<Required /></label><input id="pf_account_no" className="input mono" required maxLength={25} value={f.pf_account_no} onChange={set('pf_account_no')} /></div>
                <div>
                  <label className="lbl" htmlFor="aadhaar_no">6. Aadhaar no.<Required /></label>
                  <input id="aadhaar_no" className={`input mono ${aadhaarError ? 'border-rose-500 ring-1 ring-rose-300' : ''}`} aria-invalid={!!aadhaarError} required inputMode="numeric" maxLength={40} placeholder="XXXX XXXX XXXX" autoComplete="off" value={f.aadhaar_no}
                    onChange={(e) => { setLocalErr(null); setF((s) => ({ ...s, aadhaar_no: formatAadhaar(e.target.value) })); }} />
                  {aadhaarError && <p className="mt-1 text-xs text-rose-700">{aadhaarError}</p>}
                </div>
                <Fixed label="10. HRMS ID">{employee.hrms_id}</Fixed>
                <Fixed label="7. Mobile no.">{employee.mobile}</Fixed>
                <Fixed label="Email id">{employee.email}</Fixed>
                <div className="sm:col-span-2"><label className="lbl" htmlFor="igl_noc">8. NOC from Indraprastha Gas Limited (IGL)<span className="font-normal text-slate-400"> (NOC no., if your quarter had a gas connection)</span></label><input id="igl_noc" className="input" maxLength={100} value={f.igl_noc} onChange={set('igl_noc')} /></div>
                <div className="sm:col-span-2"><label className="lbl" htmlFor="postal_address">9. Postal address<Required /></label><textarea id="postal_address" rows="2" className="input" required maxLength={500} value={f.postal_address} onChange={set('postal_address')} /></div>
              </div>
            </Card>

            <div className="rounded-lg bg-canvas px-4 py-3 text-xs text-rail">
              <p className="font-semibold">NOTE</p>
              <p>Please ensure that no un-authorized construction exists in this unit. Also ensure that no malba (debris) is kept/stored in or around the quarter. If such a thing is found, the SSE/Estate or a representative will re-inspect after ten days of the first inspection and the delay cost will be deducted from the vacatee.</p>
              <p className="mt-2">After you submit, the clearance runs: SSE/Works inspection (with the Inventory Form) → SSE/Power (meter reading and bill) → you hand the keys in at the Quarter Section → SSE/Estate signs the form and receives the keys.</p>
            </div>

            <div className="flex justify-end gap-2 border-t border-edge pt-4">
              <Link to="/vacations" className="btn-ghost">Cancel</Link>
              <button className="btn-signal px-6" disabled={save.busy}>{save.busy ? 'Submitting…' : 'Submit vacation form'}</button>
            </div>
          </form>
        );
      }}
    </Async>
  );
}

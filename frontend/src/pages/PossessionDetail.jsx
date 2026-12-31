import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import DocPreview from '../components/DocPreview.jsx';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, Dl, ErrorBanner, Pill, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { QUARTER_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { useFlash } from '../lib/flash.jsx';
import { fmtDate, fmtDateTime, inr, titleCase, todayIso } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';
import { LETTER_ISSUER_LABELS, POSSESSION_STATUS_LABELS } from '../lib/possession.js';
import { useAuth } from '../lib/auth.jsx';
import QuarterPicker from '../components/QuarterPicker.jsx';
import SignaturePad from '../components/SignaturePad.jsx';

const STEPS = [['submitted', 'Applied'], ['approved', 'Approved by SSE/Estate'], ['signed', 'Slip signed']];
const RELATION = { son: 'Son of', wife: 'Wife of', daughter: 'Daughter of' };

function Progress({ status }) {
  const at = status === 'rejected' ? 0 : STEPS.findIndex(([k]) => k === status);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs">
      {STEPS.map(([k, label], i) => (
        <li key={k} className={`flex items-center gap-2 rounded-full px-3 py-1 font-medium ${i <= at ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20' : 'bg-slate-100 text-slate-500'}`}>
          <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${i <= at ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-white'}`}>{i + 1}</span>{label}
        </li>
      ))}
    </ol>
  );
}

export default function PossessionDetail() {
  const { id } = useParams();
  const q = useApi(`/possession-requests/${id}`);
  const { refresh } = useAuth();
  const flash = useFlash();
  const act = useAction();
  useHeader(`Possession slip request #${id}`, q.data ? (q.data.request.source === 'letter' ? 'Quarter allotted by a letter' : 'Quarter allotted in the system') : '');

  const [reason, setReason] = useState('');
  const [quarter, setQuarter] = useState({ quarter_number: '', colony_name: '', quarter_type: 'III' });
  const [override, setOverride] = useState(false);
  const [drawn, setDrawn] = useState(null); // the signature drawn on the slip
  const [keysDate, setKeysDate] = useState(todayIso());
  const [keysFrom, setKeysFrom] = useState('');
  const [charges, setCharges] = useState({ wef: '', rent: '', water: '', lawn: '', change_from: '', sse_ps: '' });
  const d = q.data;
  const keySources = d?.key_sources ?? {};
  useEffect(() => {
    if (!d) return;
    if (d.request?.keys_handed_from) setKeysFrom((x) => x || d.request.keys_handed_from);
    if (d.request?.keys_handed_on) setKeysDate(String(d.request.keys_handed_on).slice(0, 10));
    if (d.quarter) setQuarter({ quarter_number: d.quarter.quarter_number ?? '', colony_name: d.quarter.colony_name ?? '', quarter_type: d.quarter.quarter_type ?? 'III' });
    setCharges((c) => ({
      ...c,
      wef: c.wef || (d.form?.possession_from ?? '').slice(0, 10),
      // somebody who moves from a quarter (Change / Alternate accommodation): the quarter being left
      change_from: c.change_from || (d.held_quarter?.quarter_number ? `${d.held_quarter.quarter_number}${d.held_quarter.colony_name ? `, ${d.held_quarter.colony_name}` : ''}` : ''),
    }));
  }, [d]);

  const done = async (fn, message) => {
    const res = await act.run(fn);
    if (res) { flash.success(res.message ?? message); q.reload(); refresh(); }
  };
  const approve = () => done(() => api.post(`/possession-requests/${id}/approve`, {
    ...(d.request.source === 'letter' ? { quarter } : {}), override,
  }), 'Approved.');
  const reject = () => {
    if (!reason.trim()) { act.run(async () => { throw Object.assign(new Error('Give the reason for rejecting this request.'), { errors: { remarks: ['Give the reason for rejecting this request.'] } }); }); return; }
    if (window.confirm('Reject this request? The employee will be told the reason and can apply again.')) done(() => api.post(`/possession-requests/${id}/reject`, { remarks: reason.trim() }), 'Rejected.');
  };
  const recordKeys = () => done(() => api.post(`/possession-requests/${id}/keys`, { from: keysFrom, date: keysDate }), 'Key handover recorded.');
  const sign = () => {
    if (window.confirm('Sign the possession slip? Possession will be recorded and the quarter marked occupied.')) done(() => api.post(`/possession-requests/${id}/sign`, { ...charges, keys_from: keysFrom, keys_on: keysDate, ...(drawn ? { signature: drawn } : {}) }), 'Signed.');
  };
  const setC = (k) => (e) => setCharges((c) => ({ ...c, [k]: e.target.value }));
  const keyFields = (
    <>
      <div>
        <label className="lbl">Keys handed over from<Required /></label>
        <div className="space-y-1">
          {Object.entries(keySources).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" name="keys_from" value={k} checked={keysFrom === k} onChange={() => setKeysFrom(k)} />{label}</label>
          ))}
        </div>
      </div>
      <div><label className="lbl" htmlFor="keys_on">Keys handed to the employee on<Required /></label><input id="keys_on" type="date" className="input" max={todayIso()} value={keysDate} onChange={(ev) => setKeysDate(ev.target.value)} /></div>
    </>
  );
  const chargeFields = (
    <>
      <div><label className="lbl">Deductions w.e.f.<Required /></label><input type="date" className="input" value={charges.wef} onChange={setC('wef')} /></div>
      <div className="grid grid-cols-3 gap-2">
        <div><label className="lbl">Rent (Rs.)<Required /></label><input type="number" min="0" step="0.01" className="input" value={charges.rent} onChange={setC('rent')} /></div>
        <div><label className="lbl">Water (Rs.)<Required /></label><input type="number" min="0" step="0.01" className="input" value={charges.water} onChange={setC('water')} /></div>
        <div><label className="lbl">Lawn (Rs.)<Required /></label><input type="number" min="0" step="0.01" className="input" value={charges.lawn} onChange={setC('lawn')} /></div>
      </div>
      <div><label className="lbl">Change from</label><input className="input" maxLength={255} value={charges.change_from} onChange={setC('change_from')} placeholder="Earlier quarter, if any" /></div>
      <div><label className="lbl">SSE/PS (copy to)</label><input className="input" maxLength={255} value={charges.sse_ps} onChange={setC('sse_ps')} /></div>
    </>
  );

  return (
    <Async q={q}>
      {({ request: r, form: f, employee: e, quarter: qt, quarter_check: check, allotment, letter_file: letter, is_owner: isOwner, can_edit: canEdit, can_review: canReview, can_sign: canSign, can_record_keys: canKeys, has_signature: hasSig }) => (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <ErrorBanner error={act.error} />
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold text-ink">{e.name}</p>
                  <p className="mt-1 text-sm text-slate-500">{[e.employee_id, e.hrms_id, e.designation].filter(Boolean).join(' · ')}</p>
                </div>
                <Pill status={r.status}>{POSSESSION_STATUS_LABELS[r.status]}</Pill>
              </div>
              <div className="mt-4"><Progress status={r.status} /></div>
              {r.status === 'rejected' && (
                <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  <span className="font-semibold">Rejected{r.reviewed_by ? ` by ${r.reviewed_by}` : ''}:</span> {r.reject_reason}
                  {canEdit && <div className="mt-3"><Link to={`/possession/${id}/edit`} className="btn-primary">Correct and apply again</Link></div>}
                </div>
              )}
              {r.status === 'signed' && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
                  <div>
                    <p className="font-semibold">Slip {r.slip_no}</p>
                    <p className="text-xs">Signed by {r.signed_by} (SSE/Estate) on {fmtDateTime(r.signed_at)} · Verification no. <span className="mono">{r.verification_code}</span></p>
                  </div>
                  <a href={`/api/possession-requests/${id}/pdf`} target="_blank" rel="noreferrer" className="btn-primary">View / download slip</a>
                </div>
              )}
              {r.status === 'submitted' && isOwner && (
                <div className="mt-4 rounded-lg bg-canvas px-4 py-3 text-sm text-slate-600">
                  Your request is with the SSE/Estate. {canEdit && <Link to={`/possession/${id}/edit`} className="font-medium text-rail underline">Edit the request</Link>}
                </div>
              )}
              {r.status === 'approved' && isOwner && <div className="mt-4 rounded-lg bg-canvas px-4 py-3 text-sm text-slate-600">Approved. The SSE/Estate will sign the slip; it will then appear here to download.</div>}
            </Card>

            <Card title="Quarter and allotment letter">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                <Dl label="Quarter" mono>{qt?.quarter_number}</Dl>
                <Dl label="Type">{qt?.quarter_type ? quarterTypeLabel(qt.quarter_type) : '—'}</Dl>
                <Dl label="Colony">{qt?.colony_name}</Dl>
                <Dl label="Letter issued by">{LETTER_ISSUER_LABELS[r.letter_issuer] ?? r.letter_issuer}</Dl>
                <Dl label="Letter no." mono>{r.letter_no}</Dl>
                <Dl label="Letter dated">{fmtDate(r.letter_date)}</Dl>
                {allotment && <Dl label="Allotment order">{allotment.allotment_order_no}</Dl>}
                {allotment && <Dl label="Allotment">{titleCase(allotment.status)}</Dl>}
              </dl>
              {letter && (
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-edge pt-4 text-sm">
                  <span className="text-slate-500">Allotment letter:</span><DocPreview doc={letter} label="View" /><span className="text-slate-600">{letter.original_name}</span>
                  <a href={`/api/documents/${letter.id}`} className="btn-ghost btn-xs">Download</a>
                </div>
              )}
            </Card>

            <Card title="The forms filled by the employee" subtitle="Possession Slip · Identity Slip · Undertaking"
              actions={<a href={`/api/possession-requests/${id}/forms-pdf`} target="_blank" rel="noreferrer" className="btn-ghost btn-xs">PDF (3 pages)</a>}>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                <Dl label="Name">{e.name}</Dl>
                <Dl label={RELATION[f.relation] ?? 'Son / wife / daughter of'}>{f.father_name ?? e.father_name}</Dl>
                <Dl label="Designation">{e.designation}</Dl>
                <Dl label="Office address" className="col-span-2 sm:col-span-3">{f.office_address}</Dl>
                <Dl label="P.F. no." mono>{f.pf_no}</Dl>
                <Dl label="HRMS ID" mono>{e.hrms_id}</Dl>
                <Dl label="Aadhaar no." mono>{f.aadhaar_no}</Dl>
                <Dl label="Date of birth">{fmtDate(e.date_of_birth)}</Dl>
                <Dl label="Date of appointment">{fmtDate(e.date_of_appointment)}</Dl>
                <Dl label="Pay">{e.grade_pay ? `Grade pay ${e.grade_pay}${e.pay_level ? ` (${e.pay_level})` : ''}` : '—'}</Dl>
                <Dl label="Possession from">{fmtDate(f.possession_from)} {f.possession_session}</Dl>
                <Dl label="In Delhi Area since">{fmtDate(f.working_since)}</Dl>
                <Dl label="Mobile">{e.mobile}</Dl>
                <Dl label="Bill preparing authority">{f.bill_preparing_authority}</Dl>
                <Dl label="Bill unit no." mono>{f.bill_unit_no}</Dl>
                <Dl label="Identity card no." mono>{f.id_card_no}</Dl>
                {f.hra_status && <Dl label="HRA">{f.hra_status === 'in_quarter' ? `Holds Type-${f.held_quarter_type} quarter ${f.held_quarter_no}, ${f.held_colony}` : 'Not holding a quarter — paid HRA'}</Dl>}
                <Dl label="Quarter to vacate">{f.vacate_quarter_no ? `${f.vacate_quarter_no}, ${f.vacate_colony ?? ''}` : '—'}</Dl>
                <Dl label="Garage">{f.garage_no ? `${f.garage_no}, ${f.garage_at ?? ''}` : '—'}</Dl>
                {f.salary_day && <Dl label="Salary paid on">{`${f.salary_day} (${f.salary_tour ?? ''})`}</Dl>}
                {f.sub_incharge_name && <Dl label="Sub-ordinate incharge">{f.sub_incharge_name}</Dl>}
                <Dl label="Certified">{f.no_other_quarter && f.no_own_house ? 'No other quarter, no own house' : '—'}</Dl>
                <Dl label="Undertaking">{f.undertaking_accepted ? 'Accepted' : '—'}</Dl>
              </dl>
            </Card>
          </div>

          <div className="space-y-6">
            {canReview && (
              <Card title="Approve or reject" subtitle="SSE/Estate">
                {r.source === 'letter' && (
                  <div className="space-y-3 text-sm">
                    <p className="text-xs text-slate-500">Quarter as written by the employee — correct it if the letter says otherwise.</p>
                    <QuarterPicker type={quarter.quarter_type} colony={quarter.colony_name} number={quarter.quarter_number}
                      onChange={(p) => setQuarter((x) => ({
                        ...x,
                        ...('quarter_type' in p ? { quarter_type: p.quarter_type, colony_name: '', quarter_number: '' } : {}),
                        ...('colony_name' in p ? { colony_name: p.colony_name, quarter_number: '' } : {}),
                        ...('quarter_number' in p ? { quarter_number: p.quarter_number } : {}),
                      }))} />
                    {check?.found && (
                      <div className={`rounded-lg border px-3 py-2 text-xs ${check.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                        {check.ok ? <>This quarter is <span className="font-semibold">vacant</span> in the quarter master.</> : check.message}
                        {check.open_vacation && <p className="mt-1 font-semibold">Open vacation request {check.open_vacation}: finish it first.</p>}
                        {check.found && !check.ok && !check.open_vacation && <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={override} onChange={(ev) => setOverride(ev.target.checked)} /><span>The allotment letter is genuine: close the earlier record and approve</span></label>}
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-4 space-y-3 border-t border-edge pt-4 text-sm">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Charges (rent, water, lawn)</p>
                  <p className="text-xs text-slate-500">Fill them now or after approving - they are printed on the slip when you sign.</p>
                  {chargeFields}
                </div>
                <button className="btn-primary mt-4 w-full" disabled={act.busy} onClick={approve}>Approve</button>
                <div className="mt-5 border-t border-edge pt-4">
                  <label className="lbl">Reason for rejecting<Required /></label>
                  <textarea className="input" rows={3} maxLength={1000} value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="The employee reads this and corrects the request" />
                  <button className="btn-ghost mt-2 w-full text-rose-700" disabled={act.busy} onClick={reject}>Reject</button>
                </div>
              </Card>
            )}

            {canSign && (
              <Card title="Charges and signature" subtitle="Fill in the deductions, then sign the slip">
                <div className="space-y-3 text-sm">
                  {chargeFields}
                  <div className="space-y-3 border-t border-edge pt-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Key handover</p>
                    {keyFields}
                  </div>
                  <div>
                    <label className="lbl">Your digital signature<Required /></label>
                    <p className="mb-1 text-xs text-slate-500">Sign in the box with the mouse or your finger. It is printed on the slip with your name, the date and time and a verification number.</p>
                    <SignaturePad onChange={setDrawn} />
                    {hasSig && !drawn && <p className="mt-2 text-xs text-slate-500">Leave the box empty to use the signature you saved earlier.</p>}
                  </div>
                  <a href={`/api/possession-requests/${id}/pdf?${new URLSearchParams(Object.entries(charges).filter(([, v]) => v !== '')).toString()}`} target="_blank" rel="noreferrer" className="btn-ghost block text-center">Preview the slip (draft)</a>
                  <button className="btn-primary w-full" disabled={act.busy || (!drawn && !hasSig) || !keysFrom || !keysDate} onClick={sign}>Sign the slip</button>
                  <p className="text-xs text-slate-400">Signing issues the slip number, records possession and makes the quarter occupied.</p>
                </div>
              </Card>
            )}

            {canKeys && (
              <Card title="Key handover" subtitle="SSE/Estate - correct the keys entry if needed">
                <div className="space-y-3 text-sm">
                  {r.keys_handed_on && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">Keys handed over on <span className="font-semibold">{fmtDate(r.keys_handed_on)}</span>{r.keys_handed_from_label ? ` · ${r.keys_handed_from_label}` : ''}.</p>}
                  {keyFields}
                  <button className="btn-primary w-full" disabled={act.busy || !keysDate || !keysFrom} onClick={recordKeys}>{r.keys_handed_on ? 'Update the date' : 'Record key handover'}</button>
                </div>
              </Card>
            )}

            <Card title="Details">
              <dl className="space-y-3 text-sm">
                <Dl label="Applied on">{fmtDateTime(r.submitted_at)}</Dl>
                {r.keys_handed_on && <Dl label="Keys handed over">{fmtDate(r.keys_handed_on)}{r.keys_handed_from_label ? ` · ${r.keys_handed_from_label}` : ''}</Dl>}
                {r.reviewed_at && <Dl label="Reviewed">{fmtDateTime(r.reviewed_at)}{r.reviewed_by ? ` · ${r.reviewed_by}` : ''}</Dl>}
                {r.charges && <Dl label="Deductions">{`Rent ${inr(r.charges.rent)} · Water ${inr(r.charges.water)} · Lawn ${inr(r.charges.lawn)} (w.e.f. ${fmtDate(r.charges.wef)})`}</Dl>}
                {allotment && <Dl label="Allotment"><Link to={`/allotments/${allotment.id}`} className="text-rail hover:underline">{allotment.allotment_order_no}</Link></Dl>}
              </dl>
              <Link to="/possession" className="btn-ghost mt-4 block text-center">Back to the list</Link>
            </Card>
          </div>
        </div>
      )}
    </Async>
  );
}

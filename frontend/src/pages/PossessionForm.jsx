import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { QUARTER_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { fmtDate, todayIso } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';
import { AADHAAR_MESSAGE, formatAadhaar, isValidAadhaar } from '../lib/validators.js';


// the text of the Undertaking form (same as the printed PDF, backend/src/services/formPdfs.js)
const UNDERTAKING_POINTS = [
  'I have taken possession of the above Railway quarter after inspecting the premises.',
  'If any unauthorized construction is found in the above Railway quarter during or after my occupation, I shall be held fully responsible for the same.',
  'I shall not carry out or permit any unauthorized construction, alteration, addition, modification or encroachment in or around the allotted Railway accommodation without prior approval of the competent Railway authority.',
  'I shall neither sublet nor allow any unauthorized person to occupy the allotted Railway accommodation. I understand that it is my responsibility to ensure that no subletting or unauthorized occupation takes place during my stay.',
  'I understand that any violation of this undertaking shall make me liable for disciplinary action under the Railway Servants (Discipline & Appeal) Rules, 1968, besides cancellation of allotment, eviction, recovery of damage rent / penal rent and any other action as per extant Railway rules.',
];

const FORM_FIELDS = {
  father_name: '', possession_from: todayIso(), possession_session: 'FN', no_other_quarter: false, no_own_house: false,
  garage_no: '', garage_at: '', garage_since: '', vacate_quarter_no: '', vacate_colony: '',
  working_since: '', office_address: '', bill_preparing_authority: '', bill_unit_no: '', pf_no: '', id_card_no: '', aadhaar_no: '',
  relation: 'son', hra_status: 'no_quarter', held_quarter_type: '', held_quarter_no: '', held_colony: '',
  salary_day: '', salary_tour: 'Delhi', sub_incharge_name: '', undertaking_accepted: false,
};
const LETTER_FIELDS = { letter_issuer: 'hq', letter_no: '', letter_date: '', quarter_colony: '', quarter_number: '', quarter_type: 'III' };

const Fixed = ({ label, children }) => (
  <div><p className="lbl">{label}</p><div className="input flex min-h-[2.5rem] items-center bg-canvas text-slate-600">{children || <span className="text-slate-300">—</span>}</div></div>
);

/**
 * Apply for the Possession Slip: the Possession Slip + Identity Slip + Undertaking forms, plus - for a quarter that was allotted outside
 * the system - the allotment letter. Also used to correct a rejected request (/possession/:id/edit).
 */
export default function PossessionForm() {
  const { id } = useParams();
  const editing = !!id;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const opts = useApi('/possession-requests/options', undefined, { enabled: !editing });
  const detail = useApi(`/possession-requests/${id}`, undefined, { enabled: editing });
  const colonies = useApi('/colonies');
  const save = useAction();
  const [f, setF] = useState({ ...FORM_FIELDS, ...LETTER_FIELDS });
  const [allotmentId, setAllotmentId] = useState(params.get('allotment') ?? '');
  const [file, setFile] = useState(null);
  const [localErr, setLocalErr] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  useHeader(editing ? 'Correct the possession slip request' : 'Apply for the Possession Slip', 'Possession Slip · Identity Slip · Undertaking');

  const d = detail.data;
  const o = opts.data;
  useEffect(() => {
    if (editing && d) {
      const form = d.form ?? {};
      const q = d.quarter ?? {};
      setF((s) => ({
        ...s,
        ...Object.fromEntries(Object.keys(FORM_FIELDS).map((k) => [k, form[k] ?? FORM_FIELDS[k]])),
        ...(d.request.source === 'letter' ? { letter_issuer: d.request.letter_issuer ?? 'hq', letter_no: d.request.letter_no ?? '', letter_date: (d.request.letter_date ?? '').slice(0, 10), quarter_colony: q.colony_name ?? '', quarter_number: q.quarter_number ?? '', quarter_type: q.quarter_type ?? 'III' } : {}),
      }));
    }
  }, [editing, d]);
  useEffect(() => {
    if (!editing && o) {
      const pv = o.previous ?? {};
      setF((s) => ({
        ...s,
        father_name: s.father_name || o.employee?.father_name || '',
        // what the employee typed in an earlier request (still editable)
        office_address: s.office_address || pv.office_address || '',
        bill_preparing_authority: s.bill_preparing_authority || pv.bill_preparing_authority || '',
        bill_unit_no: s.bill_unit_no || pv.bill_unit_no || '',
        pf_no: s.pf_no || pv.pf_no || '',
        id_card_no: s.id_card_no || pv.id_card_no || '',
        aadhaar_no: s.aadhaar_no || formatAadhaar(pv.aadhaar_no),
      }));
    }
  }, [editing, o]);

  // which kind of request: a quarter the system allotted, or one allotted by a letter
  const freeAllotments = useMemo(() => (o?.allotments ?? []).filter((a) => !a.request_id), [o]);
  useEffect(() => {
    if (!editing && o && allotmentId === '' && freeAllotments.length === 1 && !params.get('letter')) setAllotmentId(String(freeAllotments[0].id));
  }, [editing, o, freeAllotments, allotmentId, params]);
  const source = editing ? d?.request.source : allotmentId ? 'system' : 'letter';
  const chosen = freeAllotments.find((a) => String(a.id) === String(allotmentId));

  const aadhaarError = localErr?.errors?.aadhaar_no?.[0] ?? save.error?.errors?.aadhaar_no?.[0] ?? null;

  const submit = async (e) => {
    e.preventDefault();
    const bad = {};
    if (!isValidAadhaar(f.aadhaar_no)) bad.aadhaar_no = [AADHAAR_MESSAGE];
    if (source === 'letter' && !file && !(editing && d?.letter_file)) bad.letter = ['Attach the allotment letter (PDF, JPG or PNG).'];
    setLocalErr(Object.keys(bad).length ? { errors: bad } : null);
    if (Object.keys(bad).length) {
      const el = bad.aadhaar_no ? document.getElementById('aadhaar_no') : null;
      if (el) { el.focus(); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } else window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const fd = new FormData();
    const fields = source === 'letter' ? { ...FORM_FIELDS, ...LETTER_FIELDS } : FORM_FIELDS;
    for (const k of Object.keys(fields)) fd.append(k, typeof f[k] === 'boolean' ? String(f[k]) : f[k] ?? '');
    if (!editing && source === 'system') fd.append('allotment_id', allotmentId);
    if (file) fd.append('letter', file);
    const res = await save.run(() => api.upload(editing ? `/possession-requests/${id}/resubmit` : '/possession-requests', fd));
    if (res) navigate(`/possession/${editing ? id : res.id}`, { state: { flash: res.message } });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const Check = ({ k, children }) => (
    <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" className="mt-1" checked={f[k]} onChange={set(k)} /><span>{children}</span></label>
  );

  const ready = editing ? detail : opts;
  return (
    <Async q={ready}>
      {() => {
        if (!editing && !o.can_apply) {
          return (
            <Card title="You cannot apply right now">
              <p className="text-sm text-slate-600">{o.block ?? `Please complete your profile first (missing: ${(o.missing ?? []).join(', ')}).`}</p>
              <div className="mt-4 flex gap-2">
                {!o.block && <Link to="/profile/edit" className="btn-primary">Complete profile</Link>}
                <Link to="/possession" className="btn-ghost">My possession slip requests</Link>
              </div>
            </Card>
          );
        }
        const emp = editing ? d.employee : o.employee;
        return (
          <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
            <ErrorBanner error={localErr ?? save.error} />
            {editing && d.request.status === 'rejected' && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><span className="font-semibold">Rejected by the SSE/Estate:</span> {d.request.reject_reason}</div>
            )}

            {!editing && (
              <Card title="Which quarter?" subtitle="The possession slip is made for a quarter that has been allotted to you">
                <div className="space-y-2 text-sm">
                  {freeAllotments.map((a) => (
                    <label key={a.id} className="flex items-start gap-2 rounded-lg border border-edge px-3 py-2.5">
                      <input type="radio" name="which" className="mt-1" checked={String(a.id) === String(allotmentId)} onChange={() => setAllotmentId(String(a.id))} />
                      <span><span className="font-medium text-ink">Quarter {a.quarter_number}</span> · {quarterTypeLabel(a.quarter_type)} · {a.colony_name}
                        <span className="block text-xs text-slate-500">Allotted to you on {fmtDate(a.offered_at)} (order {a.allotment_order_no})</span></span>
                    </label>
                  ))}
                  <label className="flex items-start gap-2 rounded-lg border border-edge px-3 py-2.5">
                    <input type="radio" name="which" className="mt-1" checked={!allotmentId} onChange={() => setAllotmentId('')} />
                    <span><span className="font-medium text-ink">My quarter was allotted by a letter</span>
                      <span className="block text-xs text-slate-500">Divisional, Medical, HQ, RPF or DAHC allotment letter. You attach the letter below.</span></span>
                  </label>
                </div>
              </Card>
            )}

            {source === 'letter' && (
              <Card title="Allotment letter and quarter" subtitle="As written in the letter">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><label className="lbl">Letter issued by<Required /></label>
                    <select className="input" value={f.letter_issuer} onChange={set('letter_issuer')}>
                      {Object.entries(o?.letter_issuers ?? { dahc: 'DAHC', div: 'Divisional office', med: 'Medical', hq: 'HQ office', rpf: 'RPF' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select></div>
                  <div><label className="lbl">Letter no.<Required /></label><input className="input" required maxLength={100} value={f.letter_no} onChange={set('letter_no')} /></div>
                  <div><label className="lbl">Letter dated<Required /></label><input type="date" className="input" required max={todayIso()} value={f.letter_date} onChange={set('letter_date')} /></div>
                  <div><label className="lbl">Allotment letter (PDF / JPG / PNG, up to 5 MB)<Required />{editing && d.letter_file && <span className="ml-1 font-normal text-slate-400">— attached: {d.letter_file.original_name}</span>}</label>
                    <input type="file" className="input" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
                  <div><label className="lbl">Colony<Required /></label>
                    <select className="input" required value={f.quarter_colony} onChange={set('quarter_colony')}>
                      <option value="">Select…</option>
                      {(colonies.data?.data ?? []).map((c) => <option key={c.colony_name} value={c.colony_name}>{c.colony_name}</option>)}
                      {f.quarter_colony && !(colonies.data?.data ?? []).some((c) => c.colony_name === f.quarter_colony) && <option value={f.quarter_colony}>{f.quarter_colony}</option>}
                    </select></div>
                  <div><label className="lbl">Quarter number<Required /></label><input className="input" required maxLength={50} value={f.quarter_number} onChange={set('quarter_number')} /></div>
                  <div><label className="lbl">Quarter type<Required /></label>
                    <select className="input" value={f.quarter_type} onChange={set('quarter_type')}>{QUARTER_TYPES.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}</select></div>
                </div>
              </Card>
            )}

            {source === 'system' && (chosen || (editing && d.quarter)) && (
              <Card title="Allotment" subtitle="Permanent allotment of railway quarter in Delhi Area">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Fixed label="Quarter">{(chosen ?? d.quarter).quarter_number}</Fixed>
                  <Fixed label="Type">{quarterTypeLabel((chosen ?? d.quarter).quarter_type)}</Fixed>
                  <Fixed label="Railway colony">{(chosen ?? d.quarter).colony_name}</Fixed>
                  <Fixed label="Allotment order">{chosen?.allotment_order_no ?? d.allotment?.allotment_order_no}</Fixed>
                  <Fixed label="Allotted on">{fmtDate(chosen?.offered_at ?? d.form?.letter_date)}</Fixed>
                </div>
              </Card>
            )}

            <Card title="Allottee">
              <div className="grid gap-4 sm:grid-cols-3">
                <Fixed label="Name">{emp?.name ?? ''}</Fixed>
                <Fixed label="Designation">{emp?.designation}</Fixed>
                <Fixed label="Mobile / HRMS ID">{[emp?.mobile, emp?.hrms_id].filter(Boolean).join(' / ')}</Fixed>
                <div className="sm:col-span-3"><label className="lbl">Father's / husband's name<Required /></label><input className="input" required maxLength={255} value={f.father_name} onChange={set('father_name')} /></div>
              </div>
            </Card>

            <Card title="1 · Possession Slip" subtitle="I have taken over physical possession of the quarter">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2"><label className="lbl">Possession from<Required /></label><input type="date" className="input" required value={f.possession_from} onChange={set('possession_from')} /></div>
                  <div><label className="lbl">FN / AN</label><select className="input" value={f.possession_session} onChange={set('possession_session')}><option value="FN">FN</option><option value="AN">AN</option></select></div>
                </div>
                <div><label className="lbl">Working in Railways within Delhi Area since<Required /></label><input type="date" className="input" required value={f.working_since} onChange={set('working_since')} /></div>
                <div className="sm:col-span-2 space-y-2">
                  <Check k="no_other_quarter">I am not in occupation of any Railway quarter and have not built any unauthorised hut / construction on any Railway land in Delhi area and its adjoining municipalities.<Required /></Check>
                  <Check k="no_own_house">I have no own house in my name within Delhi Area or its adjoining Municipalities as per Railway Board Circular.<Required /></Check>
                </div>
                <div><label className="lbl">Motor garage / scooter garage no. (if any)</label><input className="input" maxLength={50} value={f.garage_no} onChange={set('garage_no')} /></div>
                <div><label className="lbl">Garage at</label><input className="input" maxLength={255} value={f.garage_at} onChange={set('garage_at')} /></div>
                <div><label className="lbl">Garage since</label><input type="date" className="input" value={f.garage_since} onChange={set('garage_since')} /></div>
                <div />
                <div><label className="lbl">Railway quarter I will vacate — no. (if any)</label><input className="input" maxLength={50} value={f.vacate_quarter_no} onChange={set('vacate_quarter_no')} /></div>
                <div><label className="lbl">…at colony</label><input className="input" maxLength={255} value={f.vacate_colony} onChange={set('vacate_colony')} /></div>
                <div className="sm:col-span-2"><label className="lbl">Office address<Required /></label><input className="input" required maxLength={500} value={f.office_address} onChange={set('office_address')} /></div>
                <div><label className="lbl">Bill preparing authority<Required /></label><input className="input" required maxLength={255} value={f.bill_preparing_authority} onChange={set('bill_preparing_authority')} /></div>
                <div><label className="lbl">Bill unit no.<Required /></label><input className="input" required maxLength={50} value={f.bill_unit_no} onChange={set('bill_unit_no')} /></div>
                <div><label className="lbl">P.F. no.<Required /></label><input className="input" required maxLength={25} value={f.pf_no} onChange={set('pf_no')} /></div>
                <div><label className="lbl">Identity card no.</label><input className="input" maxLength={50} value={f.id_card_no} onChange={set('id_card_no')} /></div>
                <div>
                  <label className="lbl" htmlFor="aadhaar_no">Aadhaar card no.<Required /></label>
                  <input id="aadhaar_no" className={`input mono ${aadhaarError ? 'border-rose-500 ring-1 ring-rose-300' : ''}`} aria-invalid={!!aadhaarError} required inputMode="numeric" maxLength={40} placeholder="XXXX XXXX XXXX" autoComplete="off" value={f.aadhaar_no}
                    onChange={(e) => { setLocalErr(null); setF((s) => ({ ...s, aadhaar_no: formatAadhaar(e.target.value) })); }} />
                  {aadhaarError && <p className="mt-1 text-xs text-rose-700">{aadhaarError}</p>}
                </div>
              </div>
            </Card>

            <Card title="2 · Identity Slip" subtitle="Certified by the Sr. Subordinate Incharge">
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className="lbl">Son / wife / daughter of<Required /></label>
                  <select className="input" value={f.relation} onChange={set('relation')}><option value="son">Son of</option><option value="wife">Wife of</option><option value="daughter">Daughter of</option></select></div>
                <div><label className="lbl">HRA<Required /></label>
                  <select className="input" value={f.hra_status} onChange={set('hra_status')}>
                    <option value="no_quarter">Not in possession of any quarter — paid HRA</option>
                    <option value="in_quarter">Already in possession of a quarter — not paid HRA</option>
                  </select></div>
                {f.hra_status === 'in_quarter' && (<>
                  <div><label className="lbl">Type of quarter held<Required /></label>
                    <select className="input" required value={f.held_quarter_type} onChange={set('held_quarter_type')}><option value="">Select…</option>{QUARTER_TYPES.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}</select></div>
                  <div><label className="lbl">Quarter no. held<Required /></label><input className="input" required maxLength={50} value={f.held_quarter_no} onChange={set('held_quarter_no')} /></div>
                  <div className="sm:col-span-2"><label className="lbl">Colony of the quarter held<Required /></label><input className="input" required maxLength={255} value={f.held_colony} onChange={set('held_colony')} /></div>
                </>)}
                <div><label className="lbl">Salary / wages paid on (day of month)</label><input type="number" min="1" max="31" className="input" value={f.salary_day} onChange={set('salary_day')} /></div>
                <div><label className="lbl">Tour</label><input className="input" maxLength={100} value={f.salary_tour} onChange={set('salary_tour')} /></div>
                <div className="sm:col-span-2"><label className="lbl">Name of the sub-ordinate incharge<Required /></label><input className="input" required maxLength={255} value={f.sub_incharge_name} onChange={set('sub_incharge_name')} /></div>
              </div>
              <p className="mt-3 text-xs text-slate-400">The passport-size photograph and the specimen signature are put on the printed form by hand.</p>
            </Card>

            <Card title="3 · Undertaking" subtitle="To be submitted by the allottee at the time of taking possession of Railway Accommodation">
              <div className="rounded-lg bg-canvas px-4 py-3 text-sm leading-relaxed text-rail">
                <p className="font-medium">I hereby declare and undertake that:-</p>
                <ul className="mt-2 list-disc space-y-2 pl-5">
                  {UNDERTAKING_POINTS.map((t) => <li key={t}>{t}</li>)}
                </ul>
                <p className="mt-3">I certify that the above declaration is true and correct to the best of my knowledge and belief.</p>
              </div>
              <div className="mt-4">
                <Check k="undertaking_accepted">I have read the undertaking above, I give it and accept its conditions.<Required /></Check>
              </div>
            </Card>

            <div className="flex flex-wrap items-center gap-3">
              <button className="btn-primary" disabled={save.busy}>{editing ? 'Send again to the SSE/Estate' : 'Send to the SSE/Estate'}</button>
              <Link to={editing ? `/possession/${id}` : '/possession'} className="btn-ghost">Cancel</Link>
            </div>
          </form>
        );
      }}
    </Async>
  );
}

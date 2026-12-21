import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { quarterTypeLabel, QUARTER_TYPES } from '../lib/constants.js';
import { fmtDate, todayIso } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';
import { AADHAAR_MESSAGE, isValidAadhaar } from '../lib/validators.js';

const EMPTY = {
  possession_from: todayIso(), no_other_quarter: false, no_own_house: false,
  garage_no: '', garage_at: '', garage_since: '', vacate_quarter_no: '', vacate_colony: '',
  working_since: '', office_address: '', bill_preparing_authority: '', bill_unit_no: '', pf_no: '', id_card_no: '', aadhaar_no: '',
  relation: 'son', hra_status: 'no_quarter', held_quarter_type: '', held_quarter_no: '', held_colony: '',
  salary_day: '', salary_tour: 'Delhi', sub_incharge_name: '', undertaking_accepted: false,
};

const Fixed = ({ label, children }) => (
  <div><p className="lbl">{label}</p><div className="input flex min-h-[2.5rem] items-center bg-canvas text-slate-600">{children || <span className="text-slate-300">—</span>}</div></div>
);

/** The three forms of taking possession: Possession Slip, Identity Slip and Undertaking (one online form, printed as a PDF). */
export default function PossessionForm() {
  const { id } = useParams();
  const q = useApi(`/allotments/${id}/possession-form`);
  const navigate = useNavigate();
  const save = useAction();
  const [f, setF] = useState(EMPTY);
  const [localErr, setLocalErr] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  useHeader('Possession Slip, Identity Slip & Undertaking', q.data ? `Quarter ${q.data.quarter.quarter_number} · ${q.data.allotment.allotment_order_no}` : '');

  useEffect(() => {
    const d = q.data;
    if (!d) return;
    if (d.data) setF((s) => ({ ...s, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, d.data[k] ?? EMPTY[k]])) }));
  }, [q.data]);

  const submit = async (e) => {
    e.preventDefault();
    const bad = {};
    if (!isValidAadhaar(f.aadhaar_no)) bad.aadhaar_no = [AADHAAR_MESSAGE];
    setLocalErr(Object.keys(bad).length ? { errors: bad } : null);
    if (Object.keys(bad).length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const res = await save.run(() => api.put(`/allotments/${id}/possession-form`, f));
    if (res) navigate(`/allotments/${id}`, { state: { flash: res.message } });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const Check = ({ k, children }) => (
    <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" className="mt-1" checked={f[k]} onChange={set(k)} /><span>{children}</span></label>
  );

  return (
    <Async q={q}>
      {({ editable, submitted, allotment, quarter, employee }) => (
        <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
          <ErrorBanner error={localErr ?? save.error} />
          {!editable && (
            <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {submitted ? 'These forms were submitted by the allottee.' : 'The allottee has not filled these forms yet.'}{' '}
              <Link to={`/allotments/${id}`} className="underline">Back to the allotment</Link>
            </div>
          )}
          <fieldset disabled={!editable} className="space-y-6">
            <Card title="Allotment" subtitle="Permanent allotment of railway quarter in Delhi Area">
              <div className="grid gap-4 sm:grid-cols-3">
                <Fixed label="Quarter">{quarter.quarter_number}</Fixed>
                <Fixed label="Type">{quarterTypeLabel(quarter.quarter_type)}</Fixed>
                <Fixed label="Railway colony">{quarter.colony_name}</Fixed>
                <Fixed label="Allotment letter">{allotment.allotment_order_no}</Fixed>
                <Fixed label="Letter dated">{fmtDate(allotment.offered_at)}</Fixed>
                <Fixed label="Allottee">{employee.name}</Fixed>
                <Fixed label="Father / husband's name">{employee.father_name}</Fixed>
                <Fixed label="Designation">{employee.designation}</Fixed>
                <Fixed label="Mobile / HRMS ID">{[employee.mobile, employee.hrms_id].filter(Boolean).join(' / ')}</Fixed>
              </div>
            </Card>

            <Card title="1 · Possession Slip" subtitle="I have taken over physical possession of the quarter">
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className="lbl">Possession taken from<Required /></label><input type="date" className="input" required value={f.possession_from} onChange={set('possession_from')} /></div>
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
                <div><label className="lbl">Aadhaar card no.<Required /></label><input className="input" required inputMode="numeric" maxLength={14} value={f.aadhaar_no} onChange={set('aadhaar_no')} /></div>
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

            <Card title="3 · Undertaking">
              <Check k="undertaking_accepted">I give the undertaking printed on the Undertaking form and accept its conditions.<Required /></Check>
            </Card>
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            {editable && <button className="btn-primary" disabled={save.busy}>{submitted ? 'Update forms' : 'Save forms'}</button>}
            {submitted && <a href={`/api/allotments/${id}/possession-form/pdf`} target="_blank" rel="noreferrer" className="btn-ghost">Open PDF (3 pages)</a>}
            <Link to={`/allotments/${id}`} className="btn-ghost">Back</Link>
          </div>
        </form>
      )}
    </Async>
  );
}

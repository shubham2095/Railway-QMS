import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import ColonyPreferences, { colonyProblem } from '../components/ColonyPreferences.jsx';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { quarterTypeLabel } from '../lib/constants.js';
import { fmtDate, todayIso } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';

const EMPTY = {
  designation: '', pay_level: '', pay_index: '', pf_account_no: '', attached_with: '', tele_no: '', date_of_reporting: '', posting_letter_no: '', posting_letter_date: '',
  residence: '', accommodation_details: '', reported_within_year: false, previous_registration_no: '', accommodation_type: '', entitled_type: '',
  has_house: false, house_locality: '', house_plot_size: '', house_floor_area: '', house_monthly_rent: '', agrees_to_rules: false,
};

const DOCS = [
  ['posting_order', 'Posting order'],
  ['charge_assumption', 'Charge assumption'],
  ['handover_takeover', 'Handing over - taking over'],
  ['payslip', 'Pay slip'],
];

const Fixed = ({ label, children }) => (
  <div><p className="lbl">{label}</p><div className="input flex min-h-[2.5rem] items-center bg-canvas text-slate-600">{children || <span className="text-slate-300">—</span>}</div></div>
);

/** The quarter type an officer registers for: fixed for Type IV / IV Special, otherwise the one written in as per entitlement. */
const quarterTypeOf = (f) => (f.accommodation_type === 'type_iv' ? 'IV' : f.accommodation_type === 'type_iv_spl' ? 'IV-S' : f.entitled_type || '');

/** Application for Allotment of Residential Accommodation, Delhi Area (OFFICERS ONLY). */
export default function OfficerApplicationForm() {
  useHeader('Gazetted Employee Application', 'Application for Allotment of Residential Accommodation, Delhi Area (Gazetted Employees only)');
  const q = useApi('/officer-applications/options');
  const navigate = useNavigate();
  const save = useAction();
  const [f, setF] = useState(EMPTY);
  const [colonies, setColonies] = useState(['', '', '', '', '']); // localities in order of preference
  const [listSize, setListSize] = useState(null);
  const [localErr, setLocalErr] = useState(null);
  const [files, setFiles] = useState({});
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setBool = (k, v) => setF((s) => ({ ...s, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    const problem = listSize === 0 ? null : colonyProblem(colonies);
    setLocalErr(problem ? { message: problem } : null);
    if (problem) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, String(v)));
    colonies.forEach((c, i) => fd.append(`colony_${i + 1}`, c.trim()));
    DOCS.forEach(([k]) => { if (files[k]) fd.append(k, files[k]); });
    const res = await save.run(() => api.upload('/officer-applications', fd));
    if (res) navigate(`/applications/${res.id}`, { state: { flash: res.message } });
  };

  return (
    <Async q={q}>
      {({ officer, pay_matrix: matrix, accommodation_types: types }) => {
        const chosen = types.find((t) => t.value === f.accommodation_type);
        const qType = quarterTypeOf(f);
        return (
          <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
            <ErrorBanner error={localErr ?? save.error} />

            <Card title="Your details" subtitle="Name, phone and HRMS ID come from your account">
              <div className="grid gap-4 sm:grid-cols-2">
                <Fixed label="1. Name (in block letters)">{String(officer.name ?? '').toUpperCase()}</Fixed>
                <Fixed label="HRMS ID">{officer.hrms_id}</Fixed>
                <div><label className="lbl" htmlFor="designation">2. Designation<Required /></label><input id="designation" className="input" required maxLength={255} value={f.designation} onChange={set('designation')} /></div>
                <div>
                  <label className="lbl" htmlFor="pay_level">3. Last pay drawn: Pay level (7th CPC pay matrix)<Required /></label>
                  <select id="pay_level" className="input" required value={f.pay_level} onChange={(e) => setF((s) => ({ ...s, pay_level: e.target.value, pay_index: '' }))}>
                    <option value="">Select pay level</option>
                    {Object.keys(matrix).map((l) => <option key={l} value={l}>{l.replace('Level-', 'Level ')}</option>)}
                  </select>
                </div>
                <div>
                  <label className="lbl" htmlFor="pay_index">Basic pay in that level (cell)<Required /></label>
                  <select id="pay_index" className="input" required disabled={!f.pay_level} value={f.pay_index} onChange={set('pay_index')}>
                    <option value="">{f.pay_level ? 'Select basic pay' : 'Select the pay level first'}</option>
                    {(matrix[f.pay_level] ?? []).map((v, i) => <option key={i} value={i + 1}>{`Cell ${i + 1} — ₹${v.toLocaleString('en-IN')}`}</option>)}
                  </select>
                </div>
                <div><label className="lbl" htmlFor="pf_account_no">4. P.F. account no.<Required /></label><input id="pf_account_no" className="input mono" required maxLength={25} value={f.pf_account_no} onChange={set('pf_account_no')} /></div>
                <Fixed label="Ph no.">{officer.mobile}</Fixed>
                <div><label className="lbl" htmlFor="attached_with">5. Officer / authority attached with<Required /></label><input id="attached_with" className="input" required maxLength={255} value={f.attached_with} onChange={set('attached_with')} /></div>
                <div><label className="lbl" htmlFor="tele_no">Tele no.<Required /></label><input id="tele_no" className="input" required maxLength={20} inputMode="tel" value={f.tele_no} onChange={set('tele_no')} /></div>
              </div>
            </Card>

            <Card title="Posting in Delhi Area">
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className="lbl" htmlFor="date_of_reporting">6. Date of reporting in Delhi Area<Required /></label><input id="date_of_reporting" type="date" className="input" required max={todayIso()} value={f.date_of_reporting} onChange={set('date_of_reporting')} /></div>
                <div />
                <div><label className="lbl" htmlFor="posting_letter_no">7. Letter no. under which posting orders issued<Required /></label><input id="posting_letter_no" className="input" required maxLength={100} value={f.posting_letter_no} onChange={set('posting_letter_no')} /></div>
                <div><label className="lbl" htmlFor="posting_letter_date">Date of the letter<Required /></label><input id="posting_letter_date" type="date" className="input" required max={todayIso()} value={f.posting_letter_date} onChange={set('posting_letter_date')} /></div>
                <div className="sm:col-span-2">
                  <label className="lbl" htmlFor="residence">Where do you live now?<Required /></label>
                  <select id="residence" className="input" required value={f.residence} onChange={set('residence')}>
                    <option value="">Select</option>
                    <option value="private">Private house (own / rented)</option>
                    <option value="govt_quarter">Government quarter</option>
                  </select>
                </div>
                <div className="sm:col-span-2"><label className="lbl" htmlFor="accommodation_details">8. Details of railway accommodation in occupation, or outside Delhi<Required /></label><textarea id="accommodation_details" rows="2" className="input" required maxLength={500} value={f.accommodation_details} onChange={set('accommodation_details')} /></div>
                <fieldset className="sm:col-span-2 space-y-2">
                  <legend className="lbl">9. Have you been reported in DLI Area within one year?<Required /></legend>
                  <div className="flex flex-wrap gap-5 text-sm text-ink">
                    <label className="flex items-center gap-2"><input type="radio" name="reported_within_year" checked={!f.reported_within_year} onChange={() => setBool('reported_within_year', false)} /> No</label>
                    <label className="flex items-center gap-2"><input type="radio" name="reported_within_year" checked={f.reported_within_year} onChange={() => setBool('reported_within_year', true)} /> Yes</label>
                  </div>
                  {f.reported_within_year && (
                    <div><label className="lbl" htmlFor="previous_registration_no">Previous registration no. / house no.<Required /></label><input id="previous_registration_no" className="input" required maxLength={100} value={f.previous_registration_no} onChange={set('previous_registration_no')} /></div>
                  )}
                </fieldset>
              </div>
            </Card>

            <Card title="Accommodation wanted" subtitle="10. Type of accommodation for which registration is being done">
              <div className="space-y-4">
                <div className="grid gap-2 sm:grid-cols-2">
                  {types.map((t) => (
                    <label key={t.value} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm ${f.accommodation_type === t.value ? 'border-rail bg-canvas font-semibold text-rail' : 'border-edge text-ink hover:bg-canvas'}`}>
                      <input type="radio" name="accommodation_type" required value={t.value} checked={f.accommodation_type === t.value}
                        onChange={() => { setF((s) => ({ ...s, accommodation_type: t.value, entitled_type: '' })); setColonies(['', '', '', '', '']); }} />
                      {t.label}
                    </label>
                  ))}
                </div>
                {chosen?.entitled_types && (
                  <div>
                    <label className="lbl" htmlFor="entitled_type">Quarter type as per your entitlement<Required /></label>
                    <select id="entitled_type" className="input" required value={f.entitled_type}
                      onChange={(e) => { set('entitled_type')(e); setColonies(['', '', '', '', '']); }}>
                      <option value="" disabled>Select the type…</option>
                      {chosen.entitled_types.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}
                    </select>
                  </div>
                )}
                {qType ? (
                  <div className="grid">
                    <p className="mb-2 text-sm text-slate-600">You are registering for <b className="text-ink">{quarterTypeLabel(qType)}</b>.</p>
                    <ColonyPreferences value={colonies} onChange={setColonies} onLoaded={setListSize} quarterType={qType} station="" />
                  </div>
                ) : <p className="rounded-lg bg-canvas px-3 py-2.5 text-sm text-slate-500">11. Locality preference: choose the type of accommodation first.</p>}
              </div>
            </Card>

            <Card title="Documents to attach" subtitle="PDF, JPG or PNG, up to 5 MB each. All four are required">
              <div className="grid gap-4 sm:grid-cols-2">
                {DOCS.map(([k, label]) => (
                  <div key={k}>
                    <label className="lbl" htmlFor={k}>{label}<Required /></label>
                    <input id={k} type="file" accept=".pdf,.jpg,.jpeg,.png" required className="input" onChange={(e) => setFiles((s) => ({ ...s, [k]: e.target.files?.[0] ?? null }))} />
                  </div>
                ))}
              </div>
            </Card>

            <Card title="Declaration" subtitle="I declare that I have no house either in my name or any member of my family">
              <div className="space-y-4">
                <fieldset className="space-y-2">
                  <legend className="lbl">Do you or any member of your family own a house?<Required /></legend>
                  <div className="flex flex-wrap gap-5 text-sm text-ink">
                    <label className="flex items-center gap-2"><input type="radio" name="has_house" checked={!f.has_house} onChange={() => setBool('has_house', false)} /> No, I have no house</label>
                    <label className="flex items-center gap-2"><input type="radio" name="has_house" checked={f.has_house} onChange={() => setBool('has_house', true)} /> Yes</label>
                  </div>
                </fieldset>
                {f.has_house && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div><label className="lbl" htmlFor="house_locality">(i) Locality (area)<Required /></label><input id="house_locality" className="input" required maxLength={255} value={f.house_locality} onChange={set('house_locality')} /></div>
                    <div><label className="lbl" htmlFor="house_plot_size">(ii) Size of the plot on which the house is constructed<Required /></label><input id="house_plot_size" className="input" required maxLength={100} value={f.house_plot_size} onChange={set('house_plot_size')} /></div>
                    <div><label className="lbl" htmlFor="house_floor_area">(iii) Total floor area (in sqm)<Required /></label><input id="house_floor_area" type="number" min="0" step="0.01" className="input" required value={f.house_floor_area} onChange={set('house_floor_area')} /></div>
                    <div><label className="lbl" htmlFor="house_monthly_rent">(iv) Monthly rental value (₹)<Required /></label><input id="house_monthly_rent" type="number" min="0" step="0.01" className="input" required value={f.house_monthly_rent} onChange={set('house_monthly_rent')} /></div>
                  </div>
                )}
                <label className="flex items-start gap-2 text-sm text-ink">
                  <input type="checkbox" required className="mt-1 rounded border-edge text-rail focus:ring-rail" checked={f.agrees_to_rules} onChange={set('agrees_to_rules')} />
                  <span>I have gone through the rules for allotment of residential accommodation for the gazetted employees of Delhi Area thoroughly and I agree to abide by the same.<Required /></span>
                </label>
                <p className="text-xs text-slate-500">Dated: {fmtDate(todayIso())}</p>
              </div>
            </Card>

            <div className="rounded-lg bg-canvas px-4 py-3 text-xs text-rail">
              <p className="font-semibold">NOTE</p>
              <p>If a gazetted employee fails to accept the allotment of a quarter within 5 days or fails to take possession of that residence within 10 days from the date of receipt of the letter of allotment, the allotment letter issued to him stands automatically cancelled. In addition, his name will be brought down in the waiting list to the bottom.</p>
              <p className="mt-2">In the event of regular allotment made to the occupants of ORR, Officers Rest House, Transit Camp, S.E. Road, Mg. Suite, Non-vacation of this transit accommodation will be unauthorized and market rent will be charged (Rly. Board&apos;s letter no. 77G (cc)51/TAS dt. 2.12.77).</p>
            </div>

            <div className="flex justify-end gap-2 border-t border-edge pt-4">
              <Link to="/applications" className="btn-ghost">Cancel</Link>
              <button className="btn-signal px-6" disabled={save.busy}>{save.busy ? 'Submitting…' : 'Submit application'}</button>
            </div>
          </form>
        );
      }}
    </Async>
  );
}

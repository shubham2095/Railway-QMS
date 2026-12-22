import { GRADE_PAY_LEVELS, QUARTER_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { fmtDate, inr, todayIso } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';
import ProfileEdit from './ProfileEdit.jsx';
import ProfileShow from './ProfileShow.jsx';

const EMPTY = {
  designation: '', grade_pay: '', pay_level: '', pay_index: '', pf_account_no: '', attached_with: '', tele_no: '', date_of_reporting: '', posting_letter_no: '', posting_letter_date: '',
  residence: '', current_quarter_type: '', current_quarter_colony: '', current_quarter_number: '', private_ownership: '', accommodation_details: '', reported_within_year: false, previous_registration_no: '',
  has_house: false, house_locality: '', house_plot_size: '', house_floor_area: '', house_monthly_rent: '', agrees_to_rules: false,
};

const DOCS = [
  ['posting_order', 'Posting order'],
  ['handover_takeover', 'Handing over - taking over'],
  ['payslip', 'Pay slip'],
];

const Fixed = ({ label, children }) => (
  <div><p className="lbl">{label}</p><div className="input flex min-h-[2.5rem] items-center bg-canvas text-slate-600">{children || <span className="text-slate-300">—</span>}</div></div>
);

/** A gazetted employee completes this before anything else: the service / posting part of the Delhi Area form + the documents. */
/** Colony and quarter number of the government quarter the officer lives in: drop-downs from the quarter master (typed when the master has none). */
function PresentQuarter({ f, set, setF }) {
  const colonies = useApi('/colonies', { type: f.current_quarter_type }, { enabled: !!f.current_quarter_type });
  const list = colonies.data?.data ?? [];
  const numbersQ = useApi('/colonies/quarters', { type: f.current_quarter_type, colony: f.current_quarter_colony }, { enabled: !!f.current_quarter_type && !!f.current_quarter_colony });
  const numbers = numbersQ.data?.data ?? [];
  return (
    <>
      <div>
        <label className="lbl" htmlFor="current_quarter_colony">Colony of that quarter<Required /></label>
        {list.length > 0 || !f.current_quarter_type ? (
          <select id="current_quarter_colony" className="input" required disabled={!f.current_quarter_type} value={f.current_quarter_colony}
            onChange={(e) => setF((s) => ({ ...s, current_quarter_colony: e.target.value, current_quarter_number: '' }))}>
            <option value="" disabled>{f.current_quarter_type ? 'Select colony…' : 'Choose the quarter type first'}</option>
            {list.map((c) => <option key={c.colony_name} value={c.colony_name}>{c.colony_name}</option>)}
          </select>
        ) : (
          <input id="current_quarter_colony" className="input" required maxLength={255} value={f.current_quarter_colony} onChange={set('current_quarter_colony')} placeholder={colonies.loading ? 'Loading…' : 'No colony is listed for this type - type its name'} />
        )}
      </div>
      <div>
        <label className="lbl" htmlFor="current_quarter_number">Quarter No.<Required /></label>
        {numbers.length > 0 || !f.current_quarter_colony ? (
          <select id="current_quarter_number" className="input mono" required disabled={!f.current_quarter_colony} value={f.current_quarter_number} onChange={set('current_quarter_number')}>
            <option value="" disabled>{f.current_quarter_colony ? 'Select quarter number…' : 'Choose the colony first'}</option>
            {numbers.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        ) : (
          <input id="current_quarter_number" className="input mono" required maxLength={50} value={f.current_quarter_number} onChange={set('current_quarter_number')} placeholder={numbersQ.loading ? 'Loading…' : 'No quarter is listed - type the number'} />
        )}
      </div>
    </>
  );
}

function OfficerProfileEdit() {
  const { user: me, refresh } = useAuth();
  const firstTime = !me.profile_complete;
  useHeader(firstTime ? 'Complete your profile' : 'Edit Profile', firstTime ? 'Required before you can apply for a quarter' : 'Service and posting details, documents');
  const q = useApi('/officer-profile');
  const navigate = useNavigate();
  const save = useAction();
  const [f, setF] = useState(EMPTY);
  const [files, setFiles] = useState({});
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setBool = (k, v) => setF((s) => ({ ...s, [k]: v }));
  useEffect(() => {
    if (q.data?.profile) setF({ ...EMPTY, ...Object.fromEntries(Object.entries(q.data.profile).map(([k, v]) => [k, v ?? ''])), agrees_to_rules: !!q.data.profile.agrees_to_rules, has_house: !!q.data.profile.has_house, reported_within_year: !!q.data.profile.reported_within_year, pay_index: q.data.profile.pay_index ?? '' });
  }, [q.data]);

  const submit = async (e) => {
    e.preventDefault();
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => { if (k !== 'last_pay_drawn') fd.append(k, String(v)); });
    DOCS.forEach(([k]) => { if (files[k]) fd.append(k, files[k]); });
    const res = await save.run(() => api.upload('/officer-profile', fd));
    if (res) {
      await refresh();
      navigate(firstTime ? '/dashboard' : '/profile', { state: { flash: res.message } });
    }
  };

  return (
    <Async q={q}>
      {({ officer, pay_matrix: matrix, grade_pays: gradePays = [], documents: saved }) => (
          <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
            <ErrorBanner error={save.error} />
            <Card title="Your details" subtitle="Name, phone and HRMS ID come from your account">
              <div className="grid gap-4 sm:grid-cols-2">
                <Fixed label="1. Name (in block letters)">{String(officer.name ?? '').toUpperCase()}</Fixed>
                <Fixed label="HRMS ID">{officer.hrms_id}</Fixed>
                <div><label className="lbl" htmlFor="designation">2. Designation<Required /></label><input id="designation" className="input" required maxLength={255} value={f.designation} onChange={set('designation')} /></div>
                <div>
                  <label className="lbl" htmlFor="grade_pay">Grade pay (₹)<Required /></label>
                  <select id="grade_pay" className="input" required value={f.grade_pay} onChange={(e) => { const g = e.target.value; setF((s) => { const ok = GRADE_PAY_LEVELS[Number(g)]; return { ...s, grade_pay: g, pay_level: ok && !ok.includes(s.pay_level) ? '' : s.pay_level, pay_index: ok && !ok.includes(s.pay_level) ? '' : s.pay_index }; }); }}>
                    <option value="">Select grade pay</option>
                    {gradePays.map((g) => <option key={g} value={g}>{`₹${g.toLocaleString('en-IN')}`}</option>)}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-400">Below ₹6,600: Type-IV · ₹6,600: Type-IV Special · above ₹6,600: Type-V (or a lower type).</p>
                </div>
                <div>
                  <label className="lbl" htmlFor="pay_level">3. Last pay drawn: Pay level (7th CPC pay matrix)<Required /></label>
                  <select id="pay_level" className="input" required value={f.pay_level} onChange={(e) => setF((s) => ({ ...s, pay_level: e.target.value, pay_index: '' }))}>
                    <option value="">Select pay level</option>
                    {Object.keys(matrix).filter((l) => !GRADE_PAY_LEVELS[Number(f.grade_pay)] || GRADE_PAY_LEVELS[Number(f.grade_pay)].includes(l)).map((l) => <option key={l} value={l}>{l.replace('Level-', 'Level ')}</option>)}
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
                <div><label className="lbl" htmlFor="tele_no">CUG no.<Required /></label><input id="tele_no" className="input" required maxLength={20} inputMode="tel" value={f.tele_no} onChange={set('tele_no')} /></div>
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
                {f.residence === 'govt_quarter' && (<>
                  <div className="sm:col-span-2">
                    <label className="lbl" htmlFor="current_quarter_type">Type of the quarter you live in now<Required /></label>
                    <select id="current_quarter_type" className="input sm:max-w-xs" required value={f.current_quarter_type} onChange={(e) => setF((s) => ({ ...s, current_quarter_type: e.target.value, current_quarter_colony: '', current_quarter_number: '' }))}>
                      <option value="">Select</option>
                      {QUARTER_TYPES.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}
                    </select>
                    <p className="mt-1 text-[11px] text-slate-400">You can apply only for the type just below or just above it, not the same type.</p>
                  </div>
                  <PresentQuarter f={f} set={set} setF={setF} />
                </>)}
                {f.residence === 'private' && (
                  <div className="sm:col-span-2">
                    <label className="lbl" htmlFor="private_ownership">Is this house your own or rented?<Required /></label>
                    <select id="private_ownership" className="input sm:max-w-xs" required value={f.private_ownership} onChange={set('private_ownership')}>
                      <option value="">Select</option>
                      <option value="rented">Rented</option>
                      <option value="own">Own house</option>
                    </select>
                    {f.private_ownership === 'own' && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Officers living in their own house cannot apply for a government quarter. You can still save your profile.</p>}
                  </div>
                )}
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

            <Card title="Documents to attach" subtitle="PDF, JPG or PNG, up to 5 MB each. All three are required">
              <div className="grid gap-4 sm:grid-cols-2">
                {DOCS.map(([k, label]) => (
                  <div key={k}>
                    <label className="lbl" htmlFor={k}>{label}<Required /></label>
                    {saved[k] && !files[k] && (
                      <p className="mb-1 text-sm text-emerald-700">Already uploaded: <a className="font-semibold underline" href={`/api/documents/${saved[k].id}`}>{saved[k].original_name}</a>. Choose a file only to replace it.</p>
                    )}
                    <input id={k} type="file" accept=".pdf,.jpg,.jpeg,.png" required={!saved[k]} className="input" onChange={(e) => setFiles((s) => ({ ...s, [k]: e.target.files?.[0] ?? null }))} />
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

            <div className="flex justify-end gap-2 border-t border-edge pt-4">
              {!firstTime && <Link to="/profile" className="btn-ghost">Cancel</Link>}
              <button className="btn-signal px-6" disabled={save.busy}>{save.busy ? 'Saving…' : 'Save profile'}</button>
            </div>
          </form>
      )}
    </Async>
  );
}

const Dl = ({ label, children, className = '' }) => (
  <div className={className}><dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</dt><dd className="mt-0.5 text-sm text-ink">{children || '—'}</dd></div>
);

function OfficerProfileShow() {
  useHeader('My Profile', 'Gazetted employee details');
  const q = useApi('/officer-profile');
  return (
    <Async q={q}>
      {({ officer, profile: p, documents, missing }) => (
        <div className="mx-auto max-w-3xl space-y-6">
          {missing.length > 0 && (
            <div className="rounded-lg border border-signal/40 bg-signal/10 px-4 py-3 text-sm text-ink">
              Your profile is incomplete (missing: {missing.join(', ')}). <Link to="/profile/edit" className="font-semibold underline">Complete it now</Link>.
            </div>
          )}
          <Card title="Details" actions={<Link to="/profile/edit" className="btn-ghost btn-xs">Edit profile</Link>}>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Dl label="Name">{officer.name}</Dl>
              <Dl label="HRMS ID">{officer.hrms_id}</Dl>
              <Dl label="Phone">{officer.mobile}</Dl>
              <Dl label="Email">{officer.email}</Dl>
              {p && (
                <>
                  <Dl label="Designation">{p.designation}</Dl>
                  <Dl label="Grade pay">{p.grade_pay ? inr(p.grade_pay) : '—'}</Dl>
                  <Dl label="Last pay drawn">{inr(p.last_pay_drawn)} · {String(p.pay_level).replace('Level-', 'Level ')}, cell {p.pay_index}</Dl>
                  <Dl label="P.F. account no.">{p.pf_account_no}</Dl>
                  <Dl label="Officer / authority attached with">{p.attached_with}</Dl>
                  <Dl label="CUG no.">{p.tele_no}</Dl>
                  <Dl label="Date of reporting in Delhi Area">{fmtDate(p.date_of_reporting)}</Dl>
                  <Dl label="Posting orders letter">{p.posting_letter_no} · {fmtDate(p.posting_letter_date)}</Dl>
                  <Dl label="Lives now in">{p.residence === 'private' ? `Private house (${p.private_ownership === 'own' ? 'own' : p.private_ownership === 'rented' ? 'rented' : 'own / rented not stated'})` : `Government quarter${[p.current_quarter_type && quarterTypeLabel(p.current_quarter_type), p.current_quarter_number, p.current_quarter_colony].filter(Boolean).length ? ` (${[p.current_quarter_type && quarterTypeLabel(p.current_quarter_type), p.current_quarter_number && `No. ${p.current_quarter_number}`, p.current_quarter_colony].filter(Boolean).join(', ')})` : ''}`}</Dl>
                  <Dl label="Railway accommodation in occupation / outside Delhi" className="sm:col-span-2">{p.accommodation_details}</Dl>
                  <Dl label="Reported in DLI Area within one year">{p.reported_within_year ? `Yes — previous registration / house no. ${p.previous_registration_no}` : 'No'}</Dl>
                  <Dl label="House in own / family's name">{p.has_house ? `Yes — ${p.house_locality}; plot ${p.house_plot_size}; floor area ${p.house_floor_area} sqm; monthly rental value ${inr(p.house_monthly_rent)}` : 'No house'}</Dl>
                </>
              )}
            </dl>
          </Card>
          <Card title="Documents">
            <dl className="grid gap-4 sm:grid-cols-2">
              {DOCS.map(([k, label]) => (
                <Dl key={k} label={label}>{documents[k] ? <a className="font-semibold text-rail underline" href={`/api/documents/${documents[k].id}`}>{documents[k].original_name}</a> : <span className="text-signal">Not uploaded</span>}</Dl>
              ))}
            </dl>
          </Card>
          <p className="text-sm text-slate-500">To change your password go to <Link to="/change-password" className="font-semibold text-rail underline">My Account</Link>.</p>
        </div>
      )}
    </Async>
  );
}

/** /profile and /profile/edit: gazetted employees have their own profile, everybody else the employee profile. */
export function ProfileShowRoute() { const { hasRole } = useAuth(); return hasRole('officer') ? <OfficerProfileShow /> : <ProfileShow />; }
export function ProfileEditRoute() { const { hasRole } = useAuth(); return hasRole('officer') ? <OfficerProfileEdit /> : <ProfileEdit />; }

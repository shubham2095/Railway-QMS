import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { CATEGORIES, GRADE_PAY_LEVELS, QUARTER_TYPES, SERVICE_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { todayIso } from '../lib/format.js';
import { HRMS_MESSAGE, MOBILE_MESSAGE, isValidHrms, normalizeMobile } from '../lib/validators.js';
import { useAction, useApi } from '../lib/hooks.js';

// Name, email and phone come from signup (pre-filled); the rest are personal and service particulars.
// Every field is required except employee ID and retirement date - keep in sync with REQUIRED_PROFILE_FIELDS in backend/src/services/profile.js.
const EMPTY = {
  name: '', email: '', mobile: '', father_name: '', date_of_birth: '',
  address_type: '', current_address: '', private_ownership: '', quarter_type: '', quarter_colony: '', quarter_number: '',
  employee_id: '', pf_number: '', hrms_id: '', designation: '', department: '', station: '',
  category: '', grade_pay: '', pay_level: '', date_of_appointment: '', date_of_joining: '', retirement_date: '',
};
// stored on the employee profile (name / email / mobile live on the login account)
const PROFILE_FIELDS = Object.keys(EMPTY).filter((k) => !['name', 'email', 'mobile'].includes(k));

function Pick({ label, name, f, set, options, placeholder, optional = false, render = (o) => o }) {
  return (
    <div>
      <label className="lbl" htmlFor={name}>{label}{optional ? <span className="font-normal text-slate-400"> (optional)</span> : <Required />}</label>
      <select id={name} name={name} required={!optional} className="input" value={f[name]} onChange={set(name)}>
        <option value="" disabled>{placeholder}</option>
        {options.map((o) => <option key={String(o)} value={o}>{render(o)}</option>)}
      </select>
    </div>
  );
}

/**
 * Quarter residence: type of quarter, colony and quarter number.
 * Govt. Quarter (Delhi): colony and quarter number are drop-downs from the quarter master (the numbers follow the colony).
 * Govt. Quarter Outside Delhi: the type is a drop-down, colony and quarter number are typed.
 */
function QuarterResidence({ f, set, setF, outside = false }) {
  const colonies = useApi('/colonies', { type: f.quarter_type }, { enabled: !outside && !!f.quarter_type });
  const list = colonies.data?.data ?? [];
  const numbersQ = useApi('/colonies/quarters', { type: f.quarter_type, colony: f.quarter_colony }, { enabled: !outside && !!f.quarter_type && !!f.quarter_colony });
  const numbers = numbersQ.data?.data ?? [];
  return (
    <>
      <div>
        <label className="lbl" htmlFor="quarter_type">Quarter Type<Required /></label>
        <select id="quarter_type" name="quarter_type" required className="input" value={f.quarter_type}
          onChange={(e) => setF((s) => ({ ...s, quarter_type: e.target.value, ...(outside ? {} : { quarter_colony: '', quarter_number: '' }) }))}>
          <option value="" disabled>Select quarter type…</option>
          {QUARTER_TYPES.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}
        </select>
      </div>
      {outside ? (
        <>
          <Text label="Colony" name="quarter_colony" f={f} set={set} maxLength={255} placeholder="Type the colony name" />
          <Text label="Quarter No." name="quarter_number" f={f} set={set} mono maxLength={50} placeholder="e.g. B-12/3" />
        </>
      ) : (
        <>
          <div>
            <label className="lbl" htmlFor="quarter_colony">Colony<Required /></label>
            {list.length > 0 || !f.quarter_type ? (
              <select id="quarter_colony" name="quarter_colony" required className="input" value={f.quarter_colony}
                onChange={(e) => setF((s) => ({ ...s, quarter_colony: e.target.value, quarter_number: '' }))} disabled={!f.quarter_type}>
                <option value="" disabled>{f.quarter_type ? 'Select colony…' : 'Choose the quarter type first'}</option>
                {list.map((c) => <option key={c.colony_name} value={c.colony_name}>{c.colony_name}</option>)}
              </select>
            ) : (
              <input id="quarter_colony" name="quarter_colony" required className="input" maxLength={255} value={f.quarter_colony} onChange={set('quarter_colony')}
                placeholder={colonies.loading ? 'Loading…' : 'No colony is listed for this type - type its name'} />
            )}
          </div>
          <div>
            <label className="lbl" htmlFor="quarter_number">Quarter No.<Required /></label>
            {numbers.length > 0 || !f.quarter_colony ? (
              <select id="quarter_number" name="quarter_number" required className="input mono" value={f.quarter_number} onChange={set('quarter_number')} disabled={!f.quarter_colony}>
                <option value="" disabled>{f.quarter_colony ? 'Select quarter number…' : 'Choose the colony first'}</option>
                {numbers.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            ) : (
              <input id="quarter_number" name="quarter_number" required className="input mono" maxLength={50} value={f.quarter_number} onChange={set('quarter_number')}
                placeholder={numbersQ.loading ? 'Loading…' : 'No quarter is listed - type the number'} />
            )}
          </div>
        </>
      )}
    </>
  );
}

function Text({ label, name, f, set, mono = false, optional = false, ...rest }) {
  return (
    <div>
      <label className="lbl" htmlFor={name}>{label}{optional ? <span className="font-normal text-slate-400"> (optional)</span> : <Required />}</label>
      <input id={name} name={name} required={!optional} className={`input ${mono ? 'mono' : ''}`} value={f[name]} onChange={set(name)} {...rest} />
    </div>
  );
}

export default function ProfileEdit() {
  const q = useApi('/profile');
  const navigate = useNavigate();
  const { refresh, user: me, canApply } = useAuth();
  const firstTime = !me.profile_complete; // finishing the profile for the first time -> unlocks the app
  useHeader(firstTime ? 'Complete your profile' : 'Edit Profile', firstTime ? 'Step 1 — required before you can use the system' : 'Update your details');
  const save = useAction();
  const opts = useApi('/profile/options');
  const lists = opts.data ?? { departments: [], designations: [], grade_pays: [], pay_levels: [], stations: [] };
  const [f, setF] = useState(EMPTY);
  // the pay level must be one that goes with the grade pay (pay matrix)
  useEffect(() => {
    const ok = GRADE_PAY_LEVELS[Number(f.grade_pay)];
    if (ok && f.pay_level && !ok.includes(f.pay_level)) setF((s) => ({ ...s, pay_level: ok.length === 1 ? ok[0] : '' }));
    else if (ok && ok.length === 1 && !f.pay_level) setF((s) => ({ ...s, pay_level: ok[0] }));
  }, [f.grade_pay]); // eslint-disable-line react-hooks/exhaustive-deps
  const [localErr, setLocalErr] = useState(null); // strict mobile / HRMS ID checks done in the browser
  const [certFile, setCertFile] = useState(null); // SC/ST / Handicap-Divyangjan certificate chosen in this form
  const [svcFile, setSvcFile] = useState(null); // service certificate chosen in this form
  const [payFile, setPayFile] = useState(null); // payslip chosen in this form
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  useEffect(() => {
    if (!q.data) return;
    const { profile: p, user } = q.data;
    // signup details (name, email, phone) are pre-filled from the account; service fields from the saved profile
    const saved = Object.fromEntries(PROFILE_FIELDS.map((k) => [k, p?.[k] ?? '']));
    // drop-down fields keep a saved value only when it is on the list; an older free-text value must be chosen again
    const same = (list, v) => list.find((x) => String(x).toLowerCase() === String(v ?? '').trim().toLowerCase()) ?? '';
    if (opts.data) {
      saved.department = same(opts.data.departments, saved.department);
      saved.designation = same(opts.data.designations.map((d) => d.name), saved.designation);
      saved.grade_pay = opts.data.grade_pays.includes(Number(saved.grade_pay)) ? Number(saved.grade_pay) : '';
      saved.pay_level = same(opts.data.pay_levels, saved.pay_level);
      saved.station = same(opts.data.stations, saved.station);
    }
    setF({ ...EMPTY, ...saved, hrms_id: user.hrms_id || saved.hrms_id, name: user.name ?? '', email: user.email ?? '', mobile: user.mobile ?? '' });
  }, [q.data, opts.data]);
  // staff accounts (no employee role, no profile) have nothing to complete
  if (!canApply && !me.profile) return <Navigate to="/profile" replace />;

  // SC/ST and Handicap / Divyangjan need a category certificate: the one already on file counts only while the category is unchanged
  const savedCategory = q.data?.profile?.category;
  const savedCert = q.data?.category_certificate;
  // plain drop-downs; only the service type is automatic (safety category designation = essential)
  const des = lists.designations.find((d) => d.name === f.designation);
  const serviceType = des ? (des.essential ? 'essential' : 'non_essential') : '';
  const needsCert = !!f.category && f.category !== 'GENERAL';
  const haveCert = !!savedCert && f.category === savedCategory;
  const lockedHrms = !!q.data?.user?.hrms_id; // the HRMS ID given at sign-up
  const savedService = q.data?.service_certificate;
  const savedPayslip = q.data?.payslip;

  const submit = async (e) => {
    e.preventDefault();
    const bad = {};
    if (!normalizeMobile(f.mobile)) bad.mobile = [MOBILE_MESSAGE];
    if (!isValidHrms(f.hrms_id)) bad.hrms_id = [HRMS_MESSAGE];
    setLocalErr(Object.keys(bad).length ? { errors: bad } : null);
    if (Object.keys(bad).length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const { email: _email, ...payload } = f; // the email (login ID) is not editable
    const ok = await save.run(async () => {
      const res = await api.put('/profile', payload);
      if (needsCert && certFile) {
        const fd = new FormData();
        fd.append('certificate', certFile);
        await api.upload('/profile/category-certificate', fd);
      }
      if (svcFile) {
        const fd = new FormData();
        fd.append('certificate', svcFile);
        await api.upload('/profile/service-certificate', fd);
      }
      if (payFile) {
        const fd = new FormData();
        fd.append('certificate', payFile);
        await api.upload('/profile/payslip', fd);
      }
      return res;
    });
    if (ok) {
      await refresh();
      navigate(firstTime ? '/dashboard' : '/profile', {
        state: { flash: (ok?.message?.includes('old request') || ok?.message?.includes('old pending list')) ? ok.message : firstTime ? 'Profile completed. You can now apply for a quarter.' : 'Profile saved.' },
      });
    }
  };

  return (
    <Async q={q}>
      {() => (
        <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
          <ErrorBanner error={localErr ?? save.error} />
          {firstTime && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <p className="font-semibold">Please complete your profile to continue.</p>
              <p className="mt-0.5">Fields marked <span className="text-signal">*</span> are required. The rest of the system opens as soon as you save.</p>
            </div>
          )}

          <Card title="Personal details" subtitle="Name, email and phone are filled in from your sign-up">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Text label="Full name" name="name" f={f} set={set} maxLength={120} autoComplete="name" />
              <div>
                <label className="lbl" htmlFor="email">Email ID</label>
                <input id="email" name="email" className="input cursor-not-allowed bg-canvas text-slate-500" value={f.email} readOnly disabled />
                <p className="mt-1 text-[11px] text-slate-400">This is your login ID and cannot be changed here.</p>
              </div>
              <Text label="Phone number" name="mobile" f={f} set={set} type="tel" maxLength={25} autoComplete="tel" />
              <Text label="Father's Name" name="father_name" f={f} set={set} maxLength={120} />
              <Text label="Date of Birth" name="date_of_birth" f={f} set={set} type="date" max={todayIso()} autoComplete="bday" />
              <div className="sm:col-span-2">
                <label className="lbl" htmlFor="address_type">Current Residence<Required /></label>
                <select id="address_type" name="address_type" required className="input" value={f.address_type} onChange={set('address_type')}>
                  <option value="" disabled>Where do you live now?</option>
                  <option value="private">Private</option>
                  <option value="govt_quarter">Govt. Quarter</option>
                  <option value="govt_quarter_outside_delhi">Govt. Quarter Outside Delhi</option>
                </select>
              </div>
              {(f.address_type === 'govt_quarter' || f.address_type === 'govt_quarter_outside_delhi') && <QuarterResidence f={f} set={set} setF={setF} outside={f.address_type === 'govt_quarter_outside_delhi'} />}
              {f.address_type === 'private' && (
                <div className="sm:col-span-2">
                  <label className="lbl" htmlFor="private_ownership">Is this house your own or rented?<Required /></label>
                  <select id="private_ownership" name="private_ownership" required className="input sm:max-w-xs" value={f.private_ownership} onChange={set('private_ownership')}>
                    <option value="">Select</option>
                    <option value="rented">Rented</option>
                    <option value="own">Own house</option>
                  </select>
                  {f.private_ownership === 'own' && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Employees living in their own house cannot apply for a government quarter. You can still save your profile.</p>}
                  <div className="mt-4"></div>
                  <label className="lbl" htmlFor="current_address">Current Address<Required /></label>
                  <textarea id="current_address" name="current_address" required rows="3" maxLength={500} className="input"
                    placeholder="House / quarter no., street, city, state, PIN code" value={f.current_address} onChange={set('current_address')} />
                </div>
              )}
            </div>
          </Card>

          <Card title="Service details" subtitle="Used for the priority score">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Text label="Employee ID" name="employee_id" f={f} set={set} mono maxLength={50} optional />
              <div>
                <label className="lbl" htmlFor="pf_number">PF number <span className="font-normal text-slate-400">(optional)</span></label>
                <input id="pf_number" name="pf_number" className="input mono uppercase" maxLength={25} value={f.pf_number ?? ''} onChange={(e) => setF((s) => ({ ...s, pf_number: e.target.value.replace(/[^A-Za-z0-9/-]/g, '') }))} />
                <p className="mt-1 text-[11px] text-slate-400">If you already had a quarter request before this system, enter your PF number: that request (and its date of priority) is linked to your profile automatically, if your name matches the old list.</p>
              </div>
              <div>
                <label className="lbl" htmlFor="hrms_id">HRMS ID<Required /></label>
                <input id="hrms_id" name="hrms_id" required className={`input mono uppercase ${lockedHrms ? 'cursor-not-allowed bg-canvas text-slate-500' : ''}`} maxLength={6} minLength={6} pattern="[A-Za-z0-9]{6}"
                  title="Exactly 6 letters or digits" placeholder="6 letters / digits" autoComplete="off" readOnly={lockedHrms}
                  value={f.hrms_id} onChange={(e) => setF((s) => ({ ...s, hrms_id: e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() }))} />
                <p className="mt-1 text-[11px] text-slate-400">{lockedHrms ? 'Given at sign-up; it cannot be changed.' : 'Exactly 6 characters, letters and digits only.'}</p>
              </div>
              <div>
                <label className="lbl" htmlFor="department">Department<Required /></label>
                <select id="department" name="department" required className="input" value={f.department} onChange={set('department')}>
                  <option value="" disabled>Select department…</option>
                  {lists.departments.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div>
                <label className="lbl" htmlFor="designation">Designation<Required /></label>
                <select id="designation" name="designation" required className="input" value={f.designation} onChange={set('designation')}>
                  <option value="" disabled>Select designation…</option>
                  {lists.designations.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
                </select>
              </div>
              <Pick label="Station" name="station" f={f} set={set} options={lists.stations} placeholder="Select station…" />
              <div>
                <label className="lbl" htmlFor="category">Category<Required /></label>
                <select id="category" name="category" required className="input" value={f.category} onChange={set('category')}>
                  <option value="" disabled>Select category…</option>
                  {Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div>
                <label className="lbl">Service Type</label>
                <div className="input flex items-center bg-canvas text-slate-600" aria-live="polite">
                  {serviceType ? SERVICE_TYPES[serviceType] : <span className="text-slate-400">Set automatically from the designation</span>}
                  {des && <span className="ml-2 text-[11px] text-slate-400">({des.essential ? 'safety category' : 'non-safety category'})</span>}
                </div>
              </div>
              {needsCert && (
                <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <label className="lbl" htmlFor="category_certificate">
                    {CATEGORIES[f.category]} certificate<Required />
                  </label>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Upload your {f.category === 'VIKLANG' ? 'Handicap / Divyangjan (disability) certificate' : 'SC/ST caste certificate'} (PDF, JPG or PNG, up to 5 MB). It is required for {CATEGORIES[f.category]}.
                  </p>
                  {haveCert && !certFile && (
                    <p className="mt-2 text-sm text-emerald-700">Already uploaded: <a className="font-semibold underline" href={`/api/documents/${savedCert.id}`}>{savedCert.original_name}</a>. Choose a file only to replace it.</p>
                  )}
                  <input id="category_certificate" type="file" accept=".pdf,.jpg,.jpeg,.png" required={!haveCert}
                    onChange={(e) => setCertFile(e.target.files[0] ?? null)}
                    className="mt-2 w-full min-w-0 text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-rail file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-ink" />
                </div>
              )}
              <Pick label="Grade Pay (₹)" name="grade_pay" f={f} set={set} options={lists.grade_pays} placeholder="Select grade pay…" />
              <Pick label="Pay Level" name="pay_level" f={f} set={set} options={f.grade_pay && GRADE_PAY_LEVELS[Number(f.grade_pay)] ? GRADE_PAY_LEVELS[Number(f.grade_pay)] : lists.pay_levels} placeholder="Select pay level…" />
              <Text label="Date of Appointment" name="date_of_appointment" f={f} set={set} type="date" min={f.date_of_birth || undefined} max={f.date_of_joining || todayIso()} />
              <Text label="Date of Joining in Current Pay" name="date_of_joining" f={f} set={set} type="date" min={f.date_of_appointment || f.date_of_birth || undefined} max={todayIso()} />
              <Text label="Retirement Date" name="retirement_date" f={f} set={set} type="date" min={f.date_of_joining || undefined} optional />
              <div className="sm:col-span-2 rounded-lg border border-edge bg-canvas/60 p-3">
                <label className="lbl" htmlFor="service_certificate">Service Certificate<Required /></label>
                <p className="mt-0.5 text-sm font-medium text-ink">Upload service certificate duly signed by reporting Incharge</p>
                <p className="mt-0.5 text-xs text-slate-500">PDF, JPG or PNG, up to 5 MB.{' '}
                  <a href="/api/profile/service-certificate-sample" className="font-semibold text-rail underline">Download sample of service certificate (Working Certificate)</a>
                </p>
                {savedService && !svcFile && (
                  <p className="mt-2 text-sm text-emerald-700">Already uploaded: <a className="font-semibold underline" href={`/api/documents/${savedService.id}`}>{savedService.original_name}</a>. Choose a file only to replace it.</p>
                )}
                <input id="service_certificate" type="file" accept=".pdf,.jpg,.jpeg,.png" required={!savedService}
                  onChange={(e) => setSvcFile(e.target.files[0] ?? null)}
                  className="mt-2 w-full min-w-0 text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-rail file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-ink" />
              </div>
              <div className="sm:col-span-2 rounded-lg border border-edge bg-canvas/60 p-3">
                <label className="lbl" htmlFor="payslip">Payslip<Required /></label>
                <p className="mt-0.5 text-sm font-medium text-ink">Attach your latest payslip</p>
                <p className="mt-0.5 text-xs text-slate-500">PDF, JPG or PNG, up to 5 MB.</p>
                {savedPayslip && !payFile && (
                  <p className="mt-2 text-sm text-emerald-700">Already uploaded: <a className="font-semibold underline" href={`/api/documents/${savedPayslip.id}`}>{savedPayslip.original_name}</a>. Choose a file only to replace it.</p>
                )}
                <input id="payslip" type="file" accept=".pdf,.jpg,.jpeg,.png" required={!savedPayslip}
                  onChange={(e) => setPayFile(e.target.files[0] ?? null)}
                  className="mt-2 w-full min-w-0 text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-rail file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-ink" />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2 border-t border-edge pt-4">
              {!firstTime && <Link to="/profile" className="btn-ghost">Cancel</Link>}
              <button className="btn-signal px-6" disabled={save.busy}>{save.busy ? 'Saving…' : firstTime ? 'Save & continue' : 'Save profile'}</button>
            </div>
          </Card>
        </form>
      )}
    </Async>
  );
}

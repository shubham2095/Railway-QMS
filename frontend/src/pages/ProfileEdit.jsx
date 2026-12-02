import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { CATEGORIES, PAY_LEVELS, SERVICE_TYPES } from '../lib/constants.js';
import { todayIso } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';

// Name, email and phone come from signup (pre-filled); the rest are personal and service particulars.
// Every field is required except employee ID and retirement date - keep in sync with REQUIRED_PROFILE_FIELDS in backend/src/services/profile.js.
const EMPTY = {
  name: '', email: '', mobile: '', father_name: '', date_of_birth: '', current_address: '',
  employee_id: '', pf_number: '', designation: '', department: '', station: '', division: '', railway_zone: '',
  category: '', service_type: '', grade_pay: '', pay_level: '', date_of_joining: '', retirement_date: '',
};
// stored on the employee profile (name / email / mobile live on the login account)
const PROFILE_FIELDS = Object.keys(EMPTY).filter((k) => !['name', 'email', 'mobile'].includes(k));

const levelOf = (v) => {
  const n = Number(String(v ?? '').match(/\d{1,2}/)?.[0]);
  return n >= 1 && n <= 18 ? `Level-${n}` : '';
};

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
  const [f, setF] = useState(EMPTY);
  const [certFile, setCertFile] = useState(null); // SC / ST / OBC certificate chosen in this form
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  useEffect(() => {
    if (!q.data) return;
    const { profile: p, user } = q.data;
    // signup details (name, email, phone) are pre-filled from the account; service fields from the saved profile
    const saved = Object.fromEntries(PROFILE_FIELDS.map((k) => [k, p?.[k] ?? '']));
    saved.pay_level = levelOf(saved.pay_level); // older free-text values such as "level 6" map onto the list
    setF({ ...EMPTY, ...saved, name: user.name ?? '', email: user.email ?? '', mobile: user.mobile ?? '' });
  }, [q.data]);
  // staff accounts (no employee role, no profile) have nothing to complete
  if (!canApply && !me.profile) return <Navigate to="/profile" replace />;

  // SC / ST / OBC need a certificate: the one already on file counts only while the category is unchanged
  const savedCategory = q.data?.profile?.category;
  const savedCert = q.data?.category_certificate;
  const needsCert = !!f.category && f.category !== 'GENERAL';
  const haveCert = !!savedCert && f.category === savedCategory;

  const submit = async (e) => {
    e.preventDefault();
    const { email: _email, ...payload } = f; // the email (login ID) is not editable
    const ok = await save.run(async () => {
      const res = await api.put('/profile', payload);
      if (needsCert && certFile) {
        const fd = new FormData();
        fd.append('certificate', certFile);
        await api.upload('/profile/category-certificate', fd);
      }
      return res;
    });
    if (ok) {
      await refresh();
      navigate(firstTime ? '/dashboard' : '/profile', {
        state: { flash: firstTime ? 'Profile completed. You can now apply for a quarter.' : 'Profile saved.' },
      });
    }
  };

  return (
    <Async q={q}>
      {() => (
        <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
          <ErrorBanner error={save.error} />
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
                <label className="lbl" htmlFor="current_address">Current Address<Required /></label>
                <textarea id="current_address" name="current_address" required rows="3" maxLength={500} className="input"
                  placeholder="House / quarter no., street, city, state, PIN code" value={f.current_address} onChange={set('current_address')} />
              </div>
            </div>
          </Card>

          <Card title="Service details" subtitle="Used by the eligibility & priority engine">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Text label="Employee ID" name="employee_id" f={f} set={set} mono maxLength={50} optional />
              <Text label="PF Number" name="pf_number" f={f} set={set} mono maxLength={50} />
              <Text label="Designation" name="designation" f={f} set={set} maxLength={120} />
              <Text label="Department" name="department" f={f} set={set} maxLength={120} />
              <Text label="Station" name="station" f={f} set={set} maxLength={120} />
              <Text label="Division" name="division" f={f} set={set} maxLength={120} />
              <Text label="Railway Zone" name="railway_zone" f={f} set={set} maxLength={120} />
              <div>
                <label className="lbl" htmlFor="category">Category<Required /></label>
                <select id="category" name="category" required className="input" value={f.category} onChange={set('category')}>
                  <option value="" disabled>Select category…</option>
                  {Object.entries(CATEGORIES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div>
                <label className="lbl" htmlFor="service_type">Service Type<Required /></label>
                <select id="service_type" name="service_type" required className="input" value={f.service_type} onChange={set('service_type')}>
                  <option value="" disabled>Select service type…</option>
                  {Object.entries(SERVICE_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              {needsCert && (
                <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <label className="lbl" htmlFor="category_certificate">
                    {CATEGORIES[f.category]} certificate<Required />
                  </label>
                  <p className="mt-0.5 text-xs text-slate-500">Upload your caste / category certificate (PDF, JPG or PNG, up to 5 MB). It is required for {CATEGORIES[f.category]}.</p>
                  {haveCert && !certFile && (
                    <p className="mt-2 text-sm text-emerald-700">Already uploaded: <a className="font-semibold underline" href={`/api/documents/${savedCert.id}`}>{savedCert.original_name}</a>. Choose a file only to replace it.</p>
                  )}
                  <input id="category_certificate" type="file" accept=".pdf,.jpg,.jpeg,.png" required={!haveCert}
                    onChange={(e) => setCertFile(e.target.files[0] ?? null)}
                    className="mt-2 w-full min-w-0 text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-rail file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-ink" />
                </div>
              )}
              <Text label="Grade Pay (₹)" name="grade_pay" f={f} set={set} type="number" min="0" step="1" inputMode="numeric" />
              <div>
                <label className="lbl" htmlFor="pay_level">Pay Level<Required /></label>
                <select id="pay_level" name="pay_level" required className="input" value={f.pay_level} onChange={set('pay_level')}>
                  <option value="" disabled>Select pay level…</option>
                  {PAY_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
                </select>
              </div>
              <Text label="Date of Joining" name="date_of_joining" f={f} set={set} type="date" min={f.date_of_birth || undefined} max={todayIso()} />
              <Text label="Retirement Date" name="retirement_date" f={f} set={set} type="date" min={f.date_of_joining || undefined} optional />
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

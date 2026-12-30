import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import ColonyPreferences, { colonyProblem } from '../components/ColonyPreferences.jsx';
import { Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { CATEGORIES, REQUEST_CATEGORIES, allowedFromCurrentType, entitledQuarterTypes, SERVICE_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { useAction, useApi } from '../lib/hooks.js';
import OfficerApplicationForm from './OfficerApplicationForm.jsx';

function StaffApplicationForm() {
  useHeader('New Application', 'Module 3 — apply for a quarter allotment');
  const { user } = useAuth();
  const navigate = useNavigate();
  const submit = useAction();
  const profile = user.profile;

  const [f, setF] = useState({
    request_category: 'popular',
    preferred_quarter_type: 'I',
    reason: '',
  });
  const [file, setFile] = useState(null); // the medical / condemnation certificate of a Change request
  const ro = useApi('/applications/request-options');
  const held = ro.data?.held ?? null; // the quarter the employee lives in now
  const [colonies, setColonies] = useState(['', '', '', '', '']); // up to 5, in order of priority
  const [listSize, setListSize] = useState(null); // how many colonies the quarter master offers for the chosen type / station
  const [localError, setLocalError] = useState('');
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  // entitled by grade pay, and (living in a government quarter) only the type just below / above the present one
  const livesInQuarter = ['govt_quarter', 'govt_quarter_outside_delhi'].includes(profile?.address_type);
  const special = ['change', 'alternate'].includes(f.request_category);
  const moveAllowed = livesInQuarter && !special ? allowedFromCurrentType(profile.quarter_type) : null;
  // a change stays in the type they live in now; an alternate accommodation may be any entitled type
  const typeOptions = !profile ? [] : f.request_category === 'change' ? (held ? [held.quarter_type] : []) : entitledQuarterTypes(profile.grade_pay).filter((t) => !moveAllowed || moveAllowed.includes(t));
  useEffect(() => {
    if (typeOptions.length && !typeOptions.includes(f.preferred_quarter_type)) setF((s) => ({ ...s, preferred_quarter_type: typeOptions[0] }));
  }, [typeOptions.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user.profile_complete) return <Navigate to="/profile/edit" replace state={{ flash: 'Please complete your profile before applying.' }} />;

  const onSubmit = async (e) => {
    e.preventDefault();
    const problem = listSize === 0 ? null : colonyProblem(colonies, listSize); // nothing listed for this type: no colony needed
    if (problem) {
      setLocalError(problem);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setLocalError('');
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => fd.append(k, typeof v === 'boolean' ? String(v) : v));
    colonies.forEach((c, i) => c.trim() && fd.append(`colony_${i + 1}`, c.trim()));
    if (f.request_category === 'change' && !file) { setLocalError('Attach the medical certificate or the condemnation certificate.'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (file) { fd.append('documents', file); fd.append('document_categories', f.request_category === 'change' ? 'medical_certificate' : 'supporting_document'); }
    const res = await submit.run(() => api.upload('/applications', fd));
    if (res) navigate(`/applications/${res.id}`, { state: { flash: res.message } });
  };

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-3xl space-y-6">
      <ErrorBanner error={submit.error ?? (localError ? { message: localError } : null)} />
      {profile.address_type === 'private' && profile.private_ownership !== 'rented' && (
        <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {profile.private_ownership === 'own'
            ? 'You live in a house you own, so you cannot apply for a government quarter. Only employees living in rented private accommodation (or a government quarter) can apply.'
            : 'Please update your profile and say whether your private house is own or rented before applying.'}
        </div>
      )}
      <Card title="Application details">
        <div className="mb-4 rounded-lg bg-canvas px-4 py-3 text-xs text-rail">
          Applying as <span className="font-semibold">{user.name}</span> {(profile.employee_id || profile.hrms_id || user.hrms_id) && <>(<span className="mono">{profile.employee_id || profile.hrms_id || user.hrms_id}</span>) </>}·{' '}
          {CATEGORIES[profile.category]} · {SERVICE_TYPES[profile.service_type]} · These drive your priority score.
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="lbl" htmlFor="request_category">What do you want to apply for?<Required /></label>
            <select id="request_category" className="input" required value={f.request_category} onChange={set('request_category')}>
              {Object.keys(REQUEST_CATEGORIES).map((v, i) => (ro.data?.categories ?? [{ value: 'popular' }]).some((c) => c.value === v) && <option key={v} value={v}>Option {i + 1} - {REQUEST_CATEGORIES[v]}</option>)}
            </select>
            {f.request_category === 'change' && (held
              ? <p className="mt-1 text-[11px] text-slate-500">You live in {held.quarter_number ? <>quarter <b>{held.quarter_number}</b>{held.colony_name ? `, ${held.colony_name}` : ''}</> : 'a'} {quarterTypeLabel(held.quarter_type)} quarter. A change is only in the same type.</p>
              : <p className="mt-1 text-[11px] text-amber-700">A change in the same type is only for an employee who lives in a quarter now (taken through this system, or named in your profile).</p>)}
          </div>
          {special && (
            <div className="sm:col-span-2">
              <label className="lbl" htmlFor="reason">{f.request_category === 'change' ? 'Reason (condemnation of the quarter / medical grounds)' : 'Administrative grounds (for example: your quarter is under construction / redevelopment)'}<Required /></label>
              <textarea id="reason" rows="3" required maxLength={1000} className="input" value={f.reason} onChange={set('reason')} />
            </div>
          )}
          {special && (
            <div className="sm:col-span-2">
              <label className="lbl" htmlFor="support_doc">{f.request_category === 'change' ? 'Medical / condemnation certificate' : 'Supporting order or letter'}{f.request_category === 'change' ? <Required /> : <span className="font-normal text-slate-400"> (optional)</span>}</label>
              <input id="support_doc" type="file" accept=".pdf,.jpg,.jpeg,.png" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <p className="mt-1 text-[11px] text-slate-400">PDF, JPG or PNG, up to 5 MB.</p>
            </div>
          )}
          <div>
            <label className="lbl">Preferred Quarter Type<Required /></label>
            <select className="input" required value={f.preferred_quarter_type} onChange={set('preferred_quarter_type')}>
              {typeOptions.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}
            </select>
            {moveAllowed && <p className="mt-1 text-[11px] text-amber-700">You live in a {quarterTypeLabel(profile.quarter_type)} quarter: you can apply only for {moveAllowed.map(quarterTypeLabel).join(' or ')}{typeOptions.length ? '' : ' — and none of these is within your grade pay entitlement, so you cannot apply right now'}.</p>}
            <p className="mt-1 text-[11px] text-slate-400">Grade pay {profile.grade_pay}: you can apply for {entitledQuarterTypes(profile.grade_pay).includes('IV-S') ? 'Type-IV or Type-IV Special' : quarterTypeLabel(entitledQuarterTypes(profile.grade_pay).at(-1))} or lower (Railway Board Master Circular 49).</p>
          </div>
          <ColonyPreferences value={colonies} onChange={setColonies} onLoaded={setListSize} quarterType={f.preferred_quarter_type} station="" />
        </div>
      </Card>

      <div className="flex justify-end gap-2">
        <Link to="/applications" className="btn-ghost">Cancel</Link>
        <button className="btn-signal px-6" disabled={submit.busy}>{submit.busy ? 'Submitting…' : 'Submit application'}</button>
      </div>
    </form>
  );
}

/** Officers fill their own form (Application for Allotment of Residential Accommodation, Delhi Area - officers only). */
export default function ApplicationForm() {
  const { hasRole } = useAuth();
  return hasRole('officer') ? <OfficerApplicationForm /> : <StaffApplicationForm />;
}

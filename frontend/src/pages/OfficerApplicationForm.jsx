import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import ColonyPreferences, { colonyProblem } from '../components/ColonyPreferences.jsx';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { quarterTypeLabel } from '../lib/constants.js';
import { useAction, useApi } from '../lib/hooks.js';

/** The quarter type an officer registers for: fixed for Type IV / IV Special, otherwise the one written in as per entitlement. */
const quarterTypeOf = (f) => (f.accommodation_type === 'type_iv' ? 'IV' : f.accommodation_type === 'type_iv_spl' ? 'IV-S' : f.entitled_type || '');

/** Quarter application of a gazetted employee: the type of accommodation and the localities. The service / posting details are in the profile. */
export default function OfficerApplicationForm() {
  useHeader('Gazetted Employee Application', 'Apply for a quarter — your service and posting details are taken from your profile');
  const q = useApi('/officer-applications/options');
  const navigate = useNavigate();
  const save = useAction();
  const [f, setF] = useState({ accommodation_type: '', entitled_type: '' });
  const [colonies, setColonies] = useState(['', '', '', '', '']); // localities in order of preference
  const [listSize, setListSize] = useState(null);
  const [localErr, setLocalErr] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const problem = listSize === 0 ? null : colonyProblem(colonies, listSize);
    setLocalErr(problem ? { message: problem } : null);
    if (problem) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const body = { ...f };
    colonies.forEach((c, i) => { body[`colony_${i + 1}`] = c.trim(); });
    const res = await save.run(() => api.post('/officer-applications', body));
    if (res) navigate(`/applications/${res.id}`, { state: { flash: res.message } });
  };

  return (
    <Async q={q}>
      {({ profile_complete: complete, accommodation_types: allTypes, entitled_quarter_types: entitled = [], grade_pay: gradePay }) => {
        // only what the grade pay entitles to (Master Circular 49): Type-IV, Type-IV Special or Type-V, or lower
        const fixed = { type_iv: 'IV', type_iv_spl: 'IV-S' };
        const types = allTypes
          .filter((t) => !fixed[t.value] || entitled.includes(fixed[t.value]))
          .map((t) => (t.entitled_types ? { ...t, entitled_types: t.entitled_types.filter((x) => entitled.includes(x)) } : t))
          .filter((t) => !t.entitled_types || t.entitled_types.length);
        if (!complete) return <Navigate to="/profile/edit" replace state={{ flash: 'Please complete your profile before applying.' }} />;
        const chosen = types.find((t) => t.value === f.accommodation_type);
        const qType = quarterTypeOf(f);
        return (
          <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6">
            <ErrorBanner error={localErr ?? save.error} />
            <Card title="Accommodation wanted" subtitle="10. Type of accommodation for which registration is being done">
              {gradePay && <p className="mb-3 rounded-lg bg-canvas px-3 py-2 text-xs text-rail">Grade pay ₹{Number(gradePay).toLocaleString('en-IN')}: you can apply for {quarterTypeLabel(entitled.at(-1))} or a lower type.</p>}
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

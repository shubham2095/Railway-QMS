import { useEffect, useMemo, useState } from 'react';
import AppNumbers from '../components/AppNumbers.jsx';
import { Link, useSearchParams } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import QueueFilters from '../components/QueueFilters.jsx';
import { Async, Card, ErrorBanner, Stat } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { CATEGORIES, OFFICER_ACCOMMODATION, REQUEST_CATEGORY_SHORT, quarterTypeLabel } from '../lib/constants.js';
import { useFlash } from '../lib/flash.jsx';
import { fmtDate } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';

export default function ApprovalQueue() {
  useHeader('Approval Queue', 'Applications verified by the clerk — approve the top of the line in one go');
  const [params, setParams] = useSearchParams();
  // the staff payload always supplies the tab counts; the officers' line is fetched by its own component
  const staffParams = Object.fromEntries([...params].filter(([k]) => k !== 'list'));
  const q = useApi('/approval-queue', staffParams);
  return <Async q={q}>{(data) => <Queue key={`${data.request}-${data.type}`} data={data} reload={q.reload} setRequest={(r) => { const next = new URLSearchParams(params); next.set('request', r); next.delete('type'); next.delete('list'); setParams(next); }} setType={(t) => { const next = new URLSearchParams(params); next.set('type', t); next.delete('list'); setParams(next); }} setList={(l) => { const next = new URLSearchParams(params); next.set('list', l); setParams(next); }} list={params.get('list') ?? ''} />}</Async>;
}

function Queue({ data, reload, setType, setList, setRequest, list }) {
  const { type, types, categories = [], request = 'popular', entries, vacant_quarters: vacant, officers_pending: officersPending = 0, filters = {}, total_in_line: inLine = entries.length } = data;
  const filtered = Boolean(filters.service_type || filters.category);
  const officers = list === 'officers';
  const { refresh, user: me } = useAuth();
  const flash = useFlash();
  const act = useAction();
  const [selected, setSelected] = useState(() => new Set());
  const [count, setCount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [result, setResult] = useState(null); // who was allotted which quarter by the last approval
  const total = entries.length;

  // Anything no longer in the line (approved elsewhere) drops out of the selection.
  useEffect(() => {
    setSelected((s) => new Set([...s].filter((id) => entries.some((e) => e.application.id === id))));
  }, [entries]);

  // a Super Admin who applied for a quarter cannot approve their own application: another Super Admin / the super admin does that
  const mine = (e) => e.application.owner_user_id === me.id;
  const open = entries.filter((e) => !mine(e));
  const selectTop = (n) => {
    const k = Math.max(0, Math.min(open.length, Math.floor(Number(n) || 0)));
    setSelected(new Set(open.slice(0, k).map((e) => e.application.id)));
  };
  const pct = (p) => Math.max(1, Math.ceil((open.length * p) / 100));
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = open.length > 0 && selected.size === open.length;
  const ranks = useMemo(() => new Map(entries.map((e) => [e.application.id, e.rank])), [entries]);

  const approve = async () => {
    if (selected.size === 0) return;
    if (!window.confirm(`Approve ${selected.size} applicant${selected.size === 1 ? '' : 's'} of ${quarterTypeLabel(type)}? Each one is allotted a vacant quarter right away: in their 1st choice colony if it has one, otherwise the 2nd, then the 3rd. Applicants with none of their choices vacant stay in the line.`)) return;
    const ids = [...selected].sort((a, b) => ranks.get(a) - ranks.get(b));
    const res = await act.run(() => api.post('/approval-queue/approve', { application_ids: ids, remarks }));
    if (res) { flash.success(res.message); setResult(res); setSelected(new Set()); setRemarks(''); setCount(''); reload(); refresh(); }
  };

  return (
    <div className="space-y-6">
      {!officers && <QueueFilters base="/approval-queue" type={type} />}
      {/* two lists, like the old pending list: staff (by quarter type) and officers (their own form and fields) */}
      <div className="space-y-2">
        <div className="flex justify-end">
          <a href="/api/approval-queue/dahc-list/export" download className="btn-ghost" title="Every request waiting for a decision, a sheet per kind of request, with the vacant quarters">DAHC meeting list (Excel)</a>
        </div>
        {!officers && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Request</span>
            {categories.map((c) => {
              const on = c.request_category === request;
              return (
                <button key={c.request_category} onClick={() => setRequest(c.request_category)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition ${on ? 'bg-signal text-white' : 'bg-paper text-rail ring-1 ring-edge hover:bg-canvas'}`}>
                  {REQUEST_CATEGORY_SHORT[c.request_category]}
                  <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${on ? 'bg-white/20' : 'bg-canvas ring-1 ring-edge'}`}>{c.pending}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Staff</span>
          {types.map((t) => {
            const on = !officers && t.type === type;
            return (
              <button key={t.type} onClick={() => setType(t.type)}
                className={`rounded-lg px-3 py-2 text-sm font-medium transition ${on ? 'bg-rail text-white' : 'bg-paper text-rail ring-1 ring-edge hover:bg-canvas'}`}>
                {quarterTypeLabel(t.type)}
                <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${on ? 'bg-white/20' : 'bg-canvas ring-1 ring-edge'}`}>{t.pending}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-24 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Gazetted</span>
          <button onClick={() => setList('officers')}
            className={`rounded-lg px-3 py-2 text-sm font-medium transition ${officers ? 'bg-rail text-white' : 'bg-paper text-rail ring-1 ring-edge hover:bg-canvas'}`}>
            Gazetted employees
            <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${officers ? 'bg-white/20' : 'bg-canvas ring-1 ring-edge'}`}>{officersPending}</span>
          </button>
        </div>
      </div>

      {officers ? (
        <OfficerLine reload={reload} />
      ) : (
      <>

      <div className="grid gap-4 sm:grid-cols-2">
        <Stat label="In the line" value={total} tone="amber" hint={filtered ? `matching the filters, of ${inLine} waiting` : 'waiting for Super Admin approval'} />
        <Stat label="Vacant quarters" value={vacant} tone="emerald" hint={`${quarterTypeLabel(type)} available now`} />
      </div>

      <ErrorBanner error={act.error} />

      {result && result.allotments?.length > 0 && (
        <Card title="Allotted just now" subtitle="Approval = allotment: each approved applicant was given a quarter"
          actions={<button type="button" className="btn-ghost btn-xs" onClick={() => setResult(null)}>Hide</button>}>
          <ul className="divide-y divide-edge text-sm">
            {result.allotments.map((a) => (
              <li key={a.allotment_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-medium text-ink">{a.employee_name ?? 'Applicant'}</span>
                <span className="text-slate-600">
                  Quarter <Link to={`/quarters/${a.quarter_id}`} className="mono text-rail hover:underline">{a.quarter_number}</Link>
                  {a.colony_name ? ` · ${a.colony_name}` : ''}<span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">{['1st', '2nd', '3rd', '4th', '5th'][a.choice_no - 1] ?? `${a.choice_no}th`} choice</span>
                </span>
                <Link to={`/allotments/${a.allotment_id}`} className="mono text-xs text-rail hover:underline">{a.allotment_order_no}</Link>
              </li>
            ))}
          </ul>
          {result.skipped > 0 && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{result.skipped} could not be allotted (no vacant quarter in any of their chosen colonies) and stay in the line.</p>}
        </Card>
      )}

      <Card flush title={`${quarterTypeLabel(type)} — line by priority`}
        subtitle="Rank 1 is the highest priority. Select how many from the top to approve — each is allotted a quarter at once; the rest move up.">
        {total === 0 ? <div className="p-5 text-sm text-slate-400">{filtered ? 'Nobody in this line matches the filters.' : 'Nobody is waiting for approval for this quarter type.'}</div> : (
          <>
            {filtered && (
              <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800">
                Showing only <b>{[filters.service_type === 'essential' ? 'Essential' : filters.service_type === 'non_essential' ? 'Non-essential' : null, filters.category ? CATEGORIES[filters.category] : null].filter(Boolean).join(' · ')}</b>
                {' '}— {total} of {inLine} in the line. &ldquo;Select from the top&rdquo;, &ldquo;Top 10% / 20%&rdquo;, the select-all box and <b>Approve &amp; allot</b> apply to these {total} only; the others stay in the line.
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 border-b border-edge px-5 py-3 text-sm">
              <span className="text-slate-500">Select from the top:</span>
              <input type="number" min="1" max={open.length} placeholder="N" className="input mt-0 w-20" value={count}
                onChange={(e) => { setCount(e.target.value); selectTop(e.target.value); }} />
              <button className="btn-ghost btn-xs" onClick={() => { setCount(String(pct(10))); selectTop(pct(10)); }}>Top 10% ({pct(10)})</button>
              <button className="btn-ghost btn-xs" onClick={() => { setCount(String(pct(20))); selectTop(pct(20)); }}>Top 20% ({pct(20)})</button>
              {vacant > 0 && <button className="btn-ghost btn-xs" onClick={() => { setCount(String(Math.min(vacant, open.length))); selectTop(vacant); }}>As many as vacant quarters ({Math.min(vacant, open.length)})</button>}
              <button className="btn-ghost btn-xs" onClick={() => { setCount(''); setSelected(new Set()); }}>Clear</button>
              <span className="ml-auto font-medium text-ink">{selected.size} selected</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                    <th className="th w-10"><input type="checkbox" aria-label="Select all" checked={allOn} onChange={() => { setCount(''); setSelected(allOn ? new Set() : new Set(open.map((e) => e.application.id))); }} /></th>
                    <th className="th">Rank</th><th className="th">Employee</th><th className="th">Category</th><th className="th">Service</th><th className="th">Colony preference</th><th className="th">Date of priority</th><th className="th">Application / priority no.</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => {
                    const on = selected.has(e.application.id);
                    return (
                      <tr key={e.id} onClick={() => !mine(e) && toggle(e.application.id)} className={`border-b border-edge last:border-0 ${mine(e) ? 'bg-amber-50/60' : `cursor-pointer ${on ? 'bg-emerald-50' : 'hover:bg-canvas'}`}`}>
                        <td className="td"><input type="checkbox" aria-label={`Select ${e.application.employee_name}`} checked={on} disabled={mine(e)} onChange={() => toggle(e.application.id)} onClick={(ev) => ev.stopPropagation()} /></td>
                        <td className="td"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-canvas font-display text-sm font-bold text-rail ring-1 ring-edge">{e.rank}</span></td>
                        <td className="td">
                          <div className="font-medium text-ink">{e.application.employee_name ?? '—'}{mine(e) && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Your application — another Super Admin approves it</span>}</div>
                          <div className="mono text-[11px] text-slate-400">{e.application.employee_id}{e.application.designation ? ` · ${e.application.designation}` : ''}</div>
                          {e.application.special_grounds && <div className="mt-1 max-w-xs text-[11px] italic text-slate-500">“{e.application.special_grounds}”</div>}
                        </td>
                        <td className="td text-slate-600">{CATEGORIES[e.application.category] ?? e.application.category ?? '—'}</td>
                        <td className="td text-slate-600">{e.application.service_type === 'essential' ? 'Essential' : e.application.service_type === 'non_essential' ? 'Non-essential' : '—'}</td>
                        <td className="td">
                          {e.application.colony_preferences?.length ? (
                            <ol className="space-y-0.5 text-xs text-slate-600">
                              {e.application.colony_preferences.map((p) => <li key={p.priority}><span className="mr-1 font-semibold text-rail">{p.priority}.</span>{p.colony_name}</li>)}
                            </ol>
                          ) : <span className="text-slate-300">—</span>}
                        </td>
                        <td className="td text-slate-600">{fmtDate(e.waiting_since)}</td>
                        <td className="td"><Link to={`/applications/${e.application.id}`} onClick={(ev) => ev.stopPropagation()} className="hover:underline"><AppNumbers app={e.application} /></Link></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t border-edge px-5 py-4">
              <input className="input mt-0 min-w-0 flex-1" placeholder="Remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              <button className="btn-ok" disabled={act.busy || selected.size === 0} onClick={approve}>Approve &amp; allot {selected.size || ''} selected</button>
            </div>
          </>
        )}
      </Card>
      </>
      )}
    </div>
  );
}

/** The officers' line: officers apply with their own form; they are listed in the order they applied (no points). */
function OfficerLine({ reload }) {
  const q = useApi('/approval-queue', { list: 'officers' });
  const { refresh, user: me } = useAuth();
  const flash = useFlash();
  const act = useAction();
  const [selected, setSelected] = useState(() => new Set());
  const [remarks, setRemarks] = useState('');
  const [result, setResult] = useState(null);

  return (
    <Async q={q}>
      {({ entries, vacant_by_type: vacant }) => {
        const mine = (e) => e.application.owner_user_id === me.id;
        const open = entries.filter((e) => !mine(e));
        const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
        const allOn = open.length > 0 && selected.size === open.length;
        const approve = async () => {
          if (selected.size === 0) return;
          if (!window.confirm(`Approve ${selected.size} gazetted employee${selected.size === 1 ? '' : 's'}? Each one is allotted a vacant quarter of the type they registered for right away, in their 1st locality choice if it has one, otherwise the 2nd, then the 3rd.`)) return;
          const ids = entries.filter((e) => selected.has(e.application.id)).map((e) => e.application.id);
          const res = await act.run(() => api.post('/approval-queue/approve', { application_ids: ids, remarks }));
          if (res) { flash.success(res.message); setResult(res); setSelected(new Set()); setRemarks(''); q.reload(); reload(); refresh(); }
        };
        return (
          <div className="space-y-6">
            <ErrorBanner error={act.error} />
            {result && result.allotments?.length > 0 && (
              <Card title="Allotted just now" actions={<button type="button" className="btn-ghost btn-xs" onClick={() => setResult(null)}>Hide</button>}>
                <ul className="divide-y divide-edge text-sm">
                  {result.allotments.map((a) => (
                    <li key={a.allotment_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="font-medium text-ink">{a.employee_name ?? 'Gazetted employee'}</span>
                      <span className="text-slate-600">Quarter <Link to={`/quarters/${a.quarter_id}`} className="mono text-rail hover:underline">{a.quarter_number}</Link>{a.colony_name ? ` · ${a.colony_name}` : ''}
                        <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">{['1st', '2nd', '3rd', '4th', '5th'][a.choice_no - 1] ?? `${a.choice_no}th`} choice</span></span>
                      <Link to={`/allotments/${a.allotment_id}`} className="mono text-xs text-rail hover:underline">{a.allotment_order_no}</Link>
                    </li>
                  ))}
                </ul>
                {result.skipped > 0 && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{result.skipped} could not be allotted (no vacant quarter in any of their chosen localities) and stay in the line.</p>}
              </Card>
            )}
            <Card flush title="Gazetted employees — in the order they applied" subtitle="Gazetted employees apply with their own form. Approving allots a vacant quarter of the type they registered for, in their locality order. Open an application to reject it.">
              {entries.length === 0 ? <div className="p-5 text-sm text-slate-400">No gazetted employee is waiting for approval.</div> : (
                <>
                  <div className="flex items-center justify-between border-b border-edge px-5 py-3 text-sm">
                    <span className="text-slate-500">{entries.length} gazetted employee{entries.length === 1 ? '' : 's'} waiting</span>
                    <span className="font-medium text-ink">{selected.size} selected</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                          <th className="th w-10"><input type="checkbox" aria-label="Select all gazetted employees" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(open.map((e) => e.application.id)))} /></th>
                          <th className="th">#</th><th className="th">Gazetted employee</th><th className="th">Accommodation</th><th className="th">Locality preference</th><th className="th">Reported in Delhi</th><th className="th">Date of priority</th><th className="th">Application / priority no.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {entries.map((e) => {
                          const o = e.application.officer ?? {};
                          const on = selected.has(e.application.id);
                          return (
                            <tr key={e.id} onClick={() => !mine(e) && toggle(e.application.id)} className={`border-b border-edge last:border-0 ${mine(e) ? 'bg-amber-50/60' : `cursor-pointer ${on ? 'bg-emerald-50' : 'hover:bg-canvas'}`}`}>
                              <td className="td"><input type="checkbox" aria-label={`Select ${e.application.officer_name}`} checked={on} disabled={mine(e)} onChange={() => toggle(e.application.id)} onClick={(ev) => ev.stopPropagation()} /></td>
                              <td className="td"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-canvas font-display text-sm font-bold text-rail ring-1 ring-edge">{e.rank}</span></td>
                              <td className="td">
                                <div className="font-medium text-ink">{e.application.officer_name}</div>
                                <div className="text-[11px] text-slate-400">{o.designation}{o.pf_account_no ? ` · PF ${o.pf_account_no}` : ''}</div>
                              </td>
                              <td className="td text-slate-600">
                                {OFFICER_ACCOMMODATION[o.accommodation_type] ?? '—'}
                                <div className="text-[11px] text-slate-400">{quarterTypeLabel(e.quarter_type)} · {vacant?.[e.quarter_type] ?? 0} vacant</div>
                              </td>
                              <td className="td">
                                {e.application.colony_preferences?.length ? (
                                  <ol className="space-y-0.5 text-xs text-slate-600">
                                    {e.application.colony_preferences.map((p) => <li key={p.priority}><span className="mr-1 font-semibold text-rail">{p.priority}.</span>{p.colony_name}</li>)}
                                  </ol>
                                ) : <span className="text-slate-300">—</span>}
                              </td>
                              <td className="td text-slate-600">{fmtDate(o.date_of_reporting)}<div className="text-[11px] text-slate-400">{o.posting_letter_no}</div></td>
                              <td className="td text-slate-600">{fmtDate(e.waiting_since)}</td>
                              <td className="td"><Link to={`/applications/${e.application.id}`} onClick={(ev) => ev.stopPropagation()} className="hover:underline"><AppNumbers app={e.application} /></Link></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 border-t border-edge px-5 py-4">
                    <input className="input mt-0 min-w-0 flex-1" placeholder="Remarks (optional)" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                    <button className="btn-ok" disabled={act.busy || selected.size === 0} onClick={approve}>Approve &amp; allot {selected.size || ''} selected</button>
                  </div>
                </>
              )}
            </Card>
          </div>
        );
      }}
    </Async>
  );
}

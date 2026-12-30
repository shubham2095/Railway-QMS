import { Link, useNavigate } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, EmptyRow, Pagination, Pill, useFilters } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';
import { QUARTER_STATUSES, QUARTER_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { titleCase } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import { useState } from 'react';
import { fmtDate } from '../lib/format.js';

export default function Quarters() {
  useHeader('Quarter Master', 'Module 2 — quarter inventory');
  const filters = useFilters();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const q = useApi('/quarters', Object.fromEntries(filters.params));
  const vacant = useApi('/quarters/vacant-summary'); // the vacant list is always at hand
  const colonies = useApi('/colonies');
  const [draft, setDraft] = useState({ q: filters.get('q'), station: filters.get('station'), type: filters.get('type'), colony: filters.get('colony'), status: filters.get('status') });
  const onlyVacant = filters.get('status') === 'vacant';
  const exportQuery = new URLSearchParams(Object.fromEntries([...filters.params].filter(([k, v]) => v && ['q', 'station', 'type', 'colony', 'status'].includes(k)))).toString();
  const d = (k) => (e) => setDraft((s) => ({ ...s, [k]: e.target.value }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form onSubmit={(e) => { e.preventDefault(); filters.set(draft); }} className="flex flex-wrap items-end gap-2">
          <div><label className="lbl-up">Search no.</label><input value={draft.q} onChange={d('q')} placeholder="Q-101" className="input-sm mt-1 w-32" /></div>
          <div><label className="lbl-up">Station</label><input value={draft.station} onChange={d('station')} className="input-sm mt-1 w-32" /></div>
          <div>
            <label className="lbl-up">Type</label>
            <select value={draft.type} onChange={d('type')} className="input-sm mt-1">
              <option value="">All</option>{QUARTER_TYPES.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}
            </select>
          </div>
          <div>
            <label className="lbl-up">Status</label>
            <select value={draft.status} onChange={d('status')} className="input-sm mt-1">
              <option value="">All</option>{QUARTER_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </select>
          </div>
          <div>
            <label className="lbl-up">Colony</label>
            <select value={draft.colony} onChange={d('colony')} className="input-sm mt-1 max-w-[12rem]">
              <option value="">All</option>{(colonies.data?.data ?? []).map((c) => <option key={c.colony_name} value={c.colony_name}>{c.colony_name}</option>)}
            </select>
          </div>
          <button className="btn-primary py-1.5">Filter</button>
          {filters.any('q', 'station', 'type', 'colony', 'status') && (
            <button type="button" onClick={() => { setDraft({ q: '', station: '', type: '', colony: '', status: '' }); filters.clear(); }} className="text-xs font-medium text-slate-500 hover:underline">Clear</button>
          )}
        </form>
        <div className="flex flex-wrap items-center gap-2">
          <a href={`/api/quarters/export?${exportQuery}`} className="btn-ghost" download>Export to Excel{filters.any('q', 'station', 'type', 'colony', 'status') ? ' (filtered)' : ''}</a>
          {hasPermission('quarter.manage') && <Link to="/quarters/new" className="btn-signal">Add quarter</Link>}
        </div>
      </div>

      {/* the vacant list: how many quarters are vacant now, by type; a click shows them */}
      {vacant.data && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-edge bg-paper px-4 py-3 text-sm">
          <button type="button" onClick={() => { setDraft((s) => ({ ...s, status: 'vacant', type: '' })); filters.set({ status: 'vacant', type: '' }); }}
            className={`rounded-lg px-3 py-1.5 font-semibold ${onlyVacant && !filters.get('type') ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'}`}>
            Vacant list · {vacant.data.total}
          </button>
          {vacant.data.by_type.filter((t) => t.vacant > 0).map((t) => (
            <button key={t.quarter_type} type="button" onClick={() => { setDraft((s) => ({ ...s, status: 'vacant', type: t.quarter_type })); filters.set({ status: 'vacant', type: t.quarter_type }); }}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium ${onlyVacant && filters.get('type') === t.quarter_type ? 'bg-rail text-white' : 'bg-canvas text-rail ring-1 ring-edge'}`}>
              {quarterTypeLabel(t.quarter_type)} <span className="ml-1 font-semibold">{t.vacant}</span>
            </button>
          ))}
        </div>
      )}

      <Async q={q}>
        {({ data, meta }) => (
          <>
            <Card flush>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="th">Number</th><th className="th">Type</th><th className="th">Colony</th><th className="th">Station</th><th className="th">{onlyVacant ? 'Vacant since' : 'Occupant'}</th><th className="th">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.length === 0 && <EmptyRow cols={6}>No quarters match your filters.</EmptyRow>}
                    {data.map((x) => (
                      <tr key={x.id} onClick={() => navigate(`/quarters/${x.id}`)} className="cursor-pointer border-b border-edge last:border-0 hover:bg-canvas">
                        <td className="td"><span className="mono font-medium text-ink">{x.quarter_number}</span></td>
                        <td className="td text-slate-600">{quarterTypeLabel(x.quarter_type)}</td>
                        <td className="td text-slate-600">{x.colony_name ?? '—'}</td>
                        <td className="td text-slate-600">{x.station ?? '—'}</td>
                        <td className="td text-slate-600">{onlyVacant ? (x.vacant_since ? fmtDate(x.vacant_since) : '—') : (x.occupant_name ?? '—')}</td>
                        <td className="td"><Pill status={x.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Pagination meta={meta} />
          </>
        )}
      </Async>
    </div>
  );
}

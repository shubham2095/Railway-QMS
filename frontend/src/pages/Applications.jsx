import { Link, useNavigate } from 'react-router-dom';
import AppNumbers from '../components/AppNumbers.jsx';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, EmptyRow, Pagination, Pill, useFilters } from '../components/ui.jsx';
import { REQUEST_CATEGORY_SHORT, quarterTypeLabel } from '../lib/constants.js';
import { fmtDate, titleCase } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import { useAuth } from '../lib/auth.jsx';

export default function Applications() {
  const filters = useFilters();
  const navigate = useNavigate();
  const q = useApi('/applications', Object.fromEntries(filters.params));
  const { hasPermission, hasRole, canApply } = useAuth();
  const staff = hasPermission('application.verify') || hasPermission('application.decide') || hasRole('super_admin');
  useHeader('Applications', staff ? 'Verify, run the engine and decide on quarter applications' : 'Your quarter applications');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {staff && q.data ? (
          <div className="flex flex-wrap items-center gap-2">
            <select value={filters.get('status')} onChange={(e) => filters.set({ status: e.target.value })} className="input-sm">
              <option value="">All statuses</option>
              {q.data.statuses.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
            </select>
            <select value={filters.get('type')} onChange={(e) => filters.set({ type: e.target.value })} className="input-sm">
              <option value="">All types</option>
              {q.data.types.map((t) => <option key={t} value={t}>{quarterTypeLabel(t)}</option>)}
            </select>
            <select value={filters.get('request')} onChange={(e) => filters.set({ request: e.target.value })} className="input-sm" aria-label="Kind of request">
              <option value="">All kinds of request</option>
              {Object.entries(REQUEST_CATEGORY_SHORT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <a href={`/api/applications/export?${new URLSearchParams(Object.fromEntries(['status', 'type', 'request'].filter((k) => filters.get(k)).map((k) => [k, filters.get(k)])))}`} className="btn-ghost" download>Download Excel</a>
            {filters.any('status', 'type', 'request') && <button onClick={filters.clear} className="text-xs font-medium text-slate-500 hover:underline">Clear</button>}
          </div>
        ) : <div />}
        {canApply ? <Link to="/applications/new" className="btn-signal">New application</Link> : <div />}
      </div>

      <Async q={q}>
        {(d) => (
          <>
            <Card flush>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="th">Application / priority no.</th>
                      {d.is_staff && <th className="th">Employee</th>}
                      <th className="th">Type</th><th className="th">Station</th><th className="th">Applied</th><th className="th">Status</th><th className="th">Form</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.data.length === 0 && <EmptyRow cols={7}>No applications found.</EmptyRow>}
                    {d.data.map((a) => (
                      <tr key={a.id} onClick={() => navigate(`/applications/${a.id}`)} className="cursor-pointer border-b border-edge last:border-0 hover:bg-canvas">
                        <td className="td"><AppNumbers app={a} /></td>
                        {d.is_staff && (
                          <td className="td">
                            <div className="font-medium text-ink">{a.employee_name ?? '—'}</div>
                            <div className="mono text-[11px] text-slate-400">{a.employee_id}</div>
                          </td>
                        )}
                        <td className="td text-slate-600">{quarterTypeLabel(a.preferred_quarter_type)}{a.request_category && a.request_category !== 'popular' && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">{REQUEST_CATEGORY_SHORT[a.request_category]}</span>}</td>
                        <td className="td text-slate-600">{a.station ?? '—'}</td>
                        <td className="td text-slate-600">{fmtDate(a.applied_at)}</td>
                        <td className="td"><Pill status={a.status} /></td>
                        <td className="td">
                          <a href={`/api/applications/${a.id}/pdf`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                            className="btn-ghost btn-xs" title="Open the whole application form as a PDF">PDF</a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Pagination meta={d.meta} />
          </>
        )}
      </Async>
    </div>
  );
}

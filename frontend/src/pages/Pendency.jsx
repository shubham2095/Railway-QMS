import { Link } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, EmptyRow, useFilters } from '../components/ui.jsx';
import { fmtDate } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';

/** Sr. DEN (Super Admin): what waits at each desk, the oldest first; 15+ days highlighted; Excel download. */
export default function Pendency() {
  useHeader('Pendency', 'What is waiting at each desk - requests waiting 15 days or more are highlighted');
  const filters = useFilters();
  const desk = filters.get('desk');
  const overdue = filters.get('overdue') === '1';
  const q = useApi('/pendency', Object.fromEntries(filters.params));
  const exportQuery = new URLSearchParams({ ...(desk ? { desk } : {}), ...(overdue ? { overdue: '1' } : {}) }).toString();

  return (
    <Async q={q}>
      {(d) => (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {d.desks.map((x) => {
              const on = desk === x.desk;
              return (
                <button key={x.desk} type="button" onClick={() => filters.set({ desk: on ? '' : x.desk })}
                  className={`rounded-xl border p-4 text-left transition ${on ? 'border-rail bg-rail text-white' : 'border-edge bg-paper hover:bg-canvas'}`}>
                  <div className={`text-[11px] font-semibold uppercase tracking-wide ${on ? 'text-white/70' : 'text-slate-400'}`}>{x.label}</div>
                  <div className="mt-1 text-2xl font-semibold">{x.waiting}</div>
                  <div className={`mt-1 text-xs ${on ? 'text-white/80' : x.overdue ? 'font-semibold text-red-700' : 'text-slate-500'}`}>
                    {x.overdue ? `${x.overdue} waiting ${d.overdue_days}+ days` : 'none overdue'}{x.waiting ? ` · oldest ${x.oldest_days} d` : ''}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={overdue} onChange={(e) => filters.set({ overdue: e.target.checked ? '1' : '' })} />
              Only waiting {d.overdue_days}+ days <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">{d.overdue_total}</span>
            </label>
            {(desk || overdue) && <button type="button" onClick={filters.clear} className="text-xs font-medium text-slate-500 hover:underline">Clear filters</button>}
            <a href={`/api/pendency/export?${exportQuery}`} download className="btn-ghost ml-auto">Export to Excel{desk || overdue ? ' (filtered)' : ''}</a>
          </div>

          <Card flush>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                    <th className="th">Desk</th><th className="th">Request</th><th className="th">Employee</th><th className="th">Waiting for</th><th className="th">Since</th><th className="th">Days</th>
                  </tr>
                </thead>
                <tbody>
                  {d.items.length === 0 && <EmptyRow cols={6}>Nothing is waiting here.</EmptyRow>}
                  {d.items.map((i) => (
                    <tr key={`${i.kind}-${i.record_id}`} className={`border-b border-edge last:border-0 ${i.overdue ? 'bg-red-50' : ''}`}>
                      <td className="td text-slate-600">{i.desk_label}</td>
                      <td className="td">
                        <Link to={i.path} className="mono font-medium text-rail hover:underline">{i.ref}</Link>
                        <div className="text-[11px] text-slate-500">{i.kind}{i.detail ? ` · ${i.detail}` : ''}</div>
                      </td>
                      <td className="td"><div className="font-medium text-ink">{i.employee_name ?? '—'}</div><div className="mono text-[11px] text-slate-400">{i.employee_id}</div></td>
                      <td className="td text-slate-600">{i.step}</td>
                      <td className="td text-slate-600">{fmtDate(i.since)}</td>
                      <td className="td"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${i.overdue ? 'bg-red-600 text-white' : 'bg-canvas text-slate-600 ring-1 ring-edge'}`}>{i.age_days}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </Async>
  );
}

import { Link, useNavigate } from 'react-router-dom';
import AppNumbers from '../components/AppNumbers.jsx';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, EmptyRow, Pagination, useFilters } from '../components/ui.jsx';
import { quarterTypeLabel } from '../lib/constants.js';
import { fmtDate } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';

/** Every rejected application, with who rejected it, when and why. */
export default function Rejections() {
  useHeader('Rejection History', 'All rejected quarter applications, with the reason');
  const filters = useFilters();
  const navigate = useNavigate();
  const q = useApi('/rejections', Object.fromEntries(filters.params));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" placeholder="Search priority number, applicant or reason" defaultValue={filters.get('q')} className="input-sm w-72"
          onKeyDown={(e) => { if (e.key === 'Enter') filters.set({ q: e.currentTarget.value.trim() }); }} />
        <select value={filters.get('stage')} onChange={(e) => filters.set({ stage: e.target.value })} className="input-sm">
          <option value="">Rejected by clerk or admin</option>
          <option value="clerk">Rejected by clerk</option>
          <option value="admin">Rejected by Super Admin</option>
        </select>
        {filters.any('q', 'stage') && <button onClick={filters.clear} className="text-xs font-medium text-slate-500 hover:underline">Clear</button>}
      </div>

      <Async q={q}>
        {(d) => (
          <>
            <Card flush>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="th">Application / priority no.</th><th className="th">Applicant</th><th className="th">Type</th><th className="th">Applied</th><th className="th">Rejected by</th><th className="th">Rejected on</th><th className="th">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.data.length === 0 && <EmptyRow cols={7}>No rejected applications.</EmptyRow>}
                    {d.data.map((r) => (
                      <tr key={r.id} onClick={() => navigate(`/applications/${r.id}`)} className="cursor-pointer border-b border-edge align-top last:border-0 hover:bg-canvas">
                        <td className="td"><Link to={`/applications/${r.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline"><AppNumbers app={r} /></Link></td>
                        <td className="td">
                          <div className="font-medium text-ink">{r.applicant_name ?? '—'}{r.applicant_kind === 'officer' && <span className="ml-1 text-[11px] font-normal text-slate-400">(gazetted)</span>}</div>
                          <div className="mono text-[11px] text-slate-400">{r.hrms_id}</div>
                        </td>
                        <td className="td text-slate-600">{quarterTypeLabel(r.preferred_quarter_type)}</td>
                        <td className="td whitespace-nowrap text-slate-600">{fmtDate(r.applied_at, '')}</td>
                        <td className="td">{r.rejected_by ?? '—'} <span className="text-[11px] text-slate-400">({r.stage === 'clerk' ? 'Clerk' : 'Admin'})</span></td>
                        <td className="td whitespace-nowrap text-slate-600">{fmtDate(r.decided_at, '')}</td>
                        <td className="td max-w-xs text-slate-600">{r.remarks ?? '—'}</td>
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

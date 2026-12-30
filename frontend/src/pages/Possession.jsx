import { Link, useNavigate } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, EmptyRow, Pagination, Pill, useFilters } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';
import { quarterTypeLabel } from '../lib/constants.js';
import { fmtDate } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import { LETTER_ISSUER_LABELS, POSSESSION_STATUS_LABELS } from '../lib/possession.js';

const TABS = [['', 'All'], ['submitted', 'Waiting for approval'], ['approved', 'To be signed'], ['signed', 'Signed'], ['rejected', 'Rejected']];

/** Possession Slip requests: the employee's own, or - for the Estate Office - every request with its data (the SSE/Estate's dashboard). */
export default function Possession() {
  const { canApply } = useAuth();
  const filters = useFilters();
  const navigate = useNavigate();
  const q = useApi('/possession-requests', Object.fromEntries(filters.params));
  const opts = useApi('/possession-requests/options', undefined, { enabled: canApply });
  useHeader('Possession Slip', 'Apply for the slip, and follow it to the signed copy');

  return (
    <div className="space-y-5">
      {canApply && opts.data && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-slate-600">
              {opts.data.can_apply
                ? 'Apply for the possession slip of a quarter allotted to you — through the system or by a Div / Med / HQ / RPF / DAHC letter.'
                : (opts.data.block ?? `Complete your profile first (missing: ${(opts.data.missing ?? []).join(', ')}).`)}
            </div>
            {opts.data.can_apply
              ? <Link to="/possession/new" className="btn-signal">Apply for Possession Slip</Link>
              : !opts.data.block && <Link to="/profile/edit" className="btn-primary">Complete profile</Link>}
          </div>
        </Card>
      )}

      <Async q={q}>
        {({ data, meta, is_staff: staff, counts }) => (
          <>
            {staff && (
              <div className="flex flex-wrap items-center gap-2">
                {TABS.map(([k, label]) => (
                  <button key={k || 'all'} onClick={() => filters.set({ status: k })} className={`rounded-md px-3 py-1.5 text-sm font-medium ${filters.get('status') === k ? 'bg-rail text-white' : 'text-rail hover:bg-canvas'}`}>
                    {label}{k && counts?.[k] ? ` (${counts[k]})` : ''}
                  </button>
                ))}
                <input className="input-sm ml-auto w-56" placeholder="Search name, PF / HRMS, letter no." value={filters.get('q')} onChange={(e) => filters.set({ q: e.target.value })} />
              </div>
            )}
            <Card flush>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="th">Request</th>{staff && <th className="th">Employee</th>}<th className="th">Quarter</th><th className="th">Allotment letter</th><th className="th">Applied</th><th className="th">Slip no.</th><th className="th">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.length === 0 && <EmptyRow cols={staff ? 7 : 6}>No possession slip requests found.</EmptyRow>}
                    {data.map((r) => (
                      <tr key={r.id} onClick={() => navigate(`/possession/${r.id}`)} className="cursor-pointer border-b border-edge last:border-0 hover:bg-canvas">
                        <td className="td"><span className="mono font-medium text-ink">#{r.id}</span><span className="block text-[11px] text-slate-400">{r.source === 'letter' ? 'By letter' : 'System allotment'}</span></td>
                        {staff && <td className="td text-slate-600">{r.employee_name}<span className="block text-[11px] text-slate-400">{[r.employee_id, r.hrms_id, r.designation].filter(Boolean).join(' · ')}</span></td>}
                        <td className="td"><span className="mono text-slate-600">{r.quarter_number ?? '—'}</span><span className="text-slate-400"> · {r.quarter_type ? quarterTypeLabel(r.quarter_type) : ''}</span><span className="block text-[11px] text-slate-400">{r.colony_name}</span></td>
                        <td className="td text-slate-600">{r.letter_no ?? '—'}<span className="block text-[11px] text-slate-400">{LETTER_ISSUER_LABELS[r.letter_issuer] ?? ''} {r.letter_date ? `· ${fmtDate(r.letter_date)}` : ''}</span></td>
                        <td className="td text-slate-600">{fmtDate(r.submitted_at)}</td>
                        <td className="td mono text-slate-600">{r.slip_no ?? '—'}</td>
                        <td className="td"><Pill status={r.status}>{POSSESSION_STATUS_LABELS[r.status]}</Pill></td>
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

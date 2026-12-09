import { Link, useSearchParams } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import QueueFilters from '../components/QueueFilters.jsx';
import { Async, Card } from '../components/ui.jsx';
import { CATEGORIES, quarterTypeLabel } from '../lib/constants.js';
import { fmtDate } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';


export default function WaitingList() {
  useHeader('Approved Applicants', 'Approved earlier and still waiting — new approvals are allotted a quarter at once');
  const [params] = useSearchParams();
  const q = useApi('/waiting-list', Object.fromEntries(params));

  return (
    <Async q={q}>
      {({ queues, entries, filters = {}, selected_type: type }) => (
        <div className="space-y-5">
        {type && <QueueFilters base="/waiting-list" type={type} />}
        <div className="grid gap-6 lg:grid-cols-4">
          <Card title="Quarter types" className="lg:col-span-1">
            {queues.length === 0 ? <p className="text-sm text-slate-400">Nobody is approved and waiting for a quarter.</p> : (
              <div className="space-y-1">
                {queues.map((qu) => (
                  <Link key={qu.quarter_type} to={`/waiting-list?${new URLSearchParams({ ...Object.fromEntries(params), type: qu.quarter_type })}`}
                    className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm transition ${qu.quarter_type === type ? 'bg-rail text-white' : 'text-rail hover:bg-canvas'}`}>
                    <span className="font-medium">{quarterTypeLabel(qu.quarter_type)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${qu.quarter_type === type ? 'bg-white/20' : 'bg-canvas text-rail ring-1 ring-edge'}`}>{qu.total}</span>
                  </Link>
                ))}
              </div>
            )}
          </Card>

          <Card flush className="lg:col-span-3" title={type ? `${quarterTypeLabel(type)} — approved, best priority first` : 'Select a quarter type'}
            subtitle="Quarters are allotted only when the admin approves an application in the Approval Queue, so this list is normally empty.">
            {entries.length === 0 ? <div className="p-5 text-sm text-slate-400">{filters.service_type || filters.category ? 'Nobody matches the filters.' : 'No approved applicants for this type.'}</div> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="th">#</th><th className="th">Employee</th><th className="th">Category</th><th className="th">Priority</th><th className="th">Colony preference</th><th className="th">Approved</th><th className="th">Application</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((e, i) => (
                      <tr key={e.id} className="border-b border-edge last:border-0 hover:bg-canvas">
                        <td className="td"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-canvas font-display text-sm font-bold text-rail ring-1 ring-edge">{i + 1}</span></td>
                        <td className="td">
                          <div className="font-medium text-ink">{e.application.employee_name ?? '—'}</div>
                          <div className="mono text-[11px] text-slate-400">{e.application.employee_id}</div>
                        </td>
                        <td className="td text-slate-600">{CATEGORIES[e.application.category] ?? e.application.category ?? '—'}<div className="text-[11px] text-slate-400">{e.application.service_type === 'essential' ? 'Essential' : e.application.service_type === 'non_essential' ? 'Non-essential' : ''}</div></td>
                        <td className="td font-semibold text-ink">{e.priority_score} <span className="font-normal text-slate-400">pts</span></td>
                        <td className="td">
                          {e.application.colony_preferences?.length ? (
                            <ol className="space-y-0.5 text-xs text-slate-600">
                              {e.application.colony_preferences.map((p) => <li key={p.priority}><span className="mr-1 font-semibold text-rail">{p.priority}.</span>{p.colony_name}</li>)}
                            </ol>
                          ) : <span className="text-slate-300">—</span>}
                        </td>
                        <td className="td text-slate-600">{fmtDate(e.application.decided_at)}</td>
                        <td className="td"><Link to={`/applications/${e.application.id}`} className="mono text-xs text-rail hover:underline">{e.application.reference_no}</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
        </div>
      )}
    </Async>
  );
}

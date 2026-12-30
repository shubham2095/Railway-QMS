import { Link } from 'react-router-dom';
import AppNumbers from '../components/AppNumbers.jsx';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, Pill, Stat } from '../components/ui.jsx';
import { useAuth } from '../lib/auth.jsx';
import { STATUS_TONES, quarterTypeLabel } from '../lib/constants.js';
import { STATUS_BOX, applicationStatus } from '../lib/applicationStatus.js';
import { fmtDate, titleCase } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';

function Badge({ n }) {
  return n > 0 ? <span className="rounded-full bg-signal px-2 py-0.5 text-[10px] font-semibold text-white">{n}</span> : null;
}

export default function Dashboard() {
  useHeader('Dashboard', 'Estate overview and your quarter status');
  const { badges, canApply, hasRole, hasOwnPermission } = useAuth();
  const q = useApi('/dashboard');

  return (
    <Async q={q}>
      {(d) => {
        const s = d.stats;
        const review = (badges.applications_to_verify ?? 0) + (badges.applications_to_decide ?? 0);
        return (
          <div className="space-y-6">
            {d.is_staff && s && (
              <>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
                  <Stat label="Total Quarters" value={s.total_quarters} tone="rail" />
                  <Stat label="Occupied" value={s.occupied} tone="sky" />
                  <Stat label="Vacant" value={s.vacant} tone="emerald" />
                  <Stat label="Maintenance" value={s.maintenance} tone="amber" />
                  <Stat label="Pending Apps" value={s.pending_apps} tone="amber" />
                  <Stat label="On Waiting List" value={s.waitlist} tone="rail" />
                  <Stat label="Active Allotments" value={s.active_allotments} tone="sky" />
                  <Stat label="In Clearance" value={s.vacations_clearing} tone="amber" />
                  <Stat label="Retiring ≤60d" value={s.retiring_60d} tone="signal" />
                </div>

                <div className="grid gap-6 lg:grid-cols-3">
                  <Card title="Occupancy by quarter type" className="lg:col-span-2">
                    <div className="space-y-3">
                      {Object.entries(d.occupancy_by_type).length === 0 && <p className="text-sm text-slate-400">No quarters in the inventory yet.</p>}
                      {Object.entries(d.occupancy_by_type).map(([type, rows]) => {
                        const total = rows.reduce((a, r) => a + r.total, 0);
                        return (
                          <div key={type}>
                            <div className="mb-1 flex items-center justify-between text-xs">
                              <span className="font-semibold text-ink">{quarterTypeLabel(type)}</span>
                              <span className="text-slate-400">{total} quarter(s)</span>
                            </div>
                            <div className="flex h-3 overflow-hidden rounded-full bg-canvas">
                              {rows.map((r) => (
                                <div key={r.status} className={STATUS_TONES.quarter[r.status] ?? 'bg-slate-300'}
                                  style={{ width: `${total ? Math.round((r.total / total) * 100) : 0}%` }} title={`${r.status}: ${r.total}`} />
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                      {Object.entries(STATUS_TONES.quarter).map(([k, c]) => (
                        <span key={k} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${c}`} />{titleCase(k)}</span>
                      ))}
                    </div>
                  </Card>

                  <Card title="Quick actions">
                    <div className="space-y-2 text-sm">
                      <Link to="/applications" className="flex items-center justify-between rounded-lg border border-edge px-3 py-2.5 hover:bg-canvas">
                        <span>Awaiting approval</span><Badge n={review} />
                      </Link>
                      <Link to="/quarters" className="block rounded-lg border border-edge px-3 py-2.5 hover:bg-canvas">Quarter inventory</Link>
                      <Link to="/quarters?status=vacant" className="block rounded-lg border border-edge px-3 py-2.5 hover:bg-canvas">Vacant list</Link>
                      {hasOwnPermission('possession.review') && (
                        <Link to="/possession" className="flex items-center justify-between rounded-lg border border-edge px-3 py-2.5 hover:bg-canvas">
                          <span>Possession slips to approve / sign</span><Badge n={badges.possession_to_review ?? 0} />
                        </Link>
                      )}
                      {hasRole('sse_estate', 'sse_works', 'sse_power') && (
                        <Link to="/vacations?mine_to_action=1" className="flex items-center justify-between rounded-lg border border-edge px-3 py-2.5 hover:bg-canvas">
                          <span>Clearances for me</span><Badge n={badges.clearances_for_me ?? 0} />
                        </Link>
                      )}
                    </div>
                  </Card>
                </div>

                {d.possession_desk && (
                  <Card flush title="Possession slip requests" subtitle="The completed allotment forms: open one to see the whole form and the letter, approve it and sign"
                    actions={<Link to="/possession" className="btn-ghost btn-xs">All requests</Link>}>
                    {d.possession_desk.length === 0 ? <div className="p-5 text-sm text-slate-400">No possession slip request yet.</div> : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-slate-400">
                              <th className="th">Employee</th><th className="th">Quarter</th><th className="th">Allotment letter</th><th className="th">Possession from</th><th className="th">Status</th><th className="th" />
                            </tr>
                          </thead>
                          <tbody>
                            {d.possession_desk.map((r) => (
                              <tr key={r.id} className="border-b border-edge last:border-0">
                                <td className="td"><div className="font-medium text-ink">{r.employee_name}</div><div className="mono text-[11px] text-slate-400">{r.hrms_id ?? r.employee_id}{r.designation ? ` · ${r.designation}` : ''}</div></td>
                                <td className="td text-slate-600">{r.quarter_number ? `${r.quarter_number}${r.colony_name ? `, ${r.colony_name}` : ''}${r.quarter_type ? ` (${quarterTypeLabel(r.quarter_type)})` : ''}` : '—'}</td>
                                <td className="td text-slate-600">{r.source === 'letter' ? <>{r.letter_issuer_label}<div className="mono text-[11px] text-slate-400">{r.letter_no} · {fmtDate(r.letter_date)}</div></> : 'Allotted in the system'}</td>
                                <td className="td text-slate-600">{r.possession_from ? `${fmtDate(r.possession_from)} ${r.possession_session ?? ''}` : '—'}</td>
                                <td className="td"><Pill status={r.status} /></td>
                                <td className="td"><Link to={`/possession/${r.id}`} className="btn-ghost btn-xs">{r.status === 'signed' ? 'View' : r.status === 'approved' ? 'Sign' : 'Review'}</Link></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                )}

                {d.rejection_history && (
                  <Card flush title="Rejection history" subtitle="Applications rejected by the clerk or the Super Admin, with the reason (latest first)">
                    {d.rejection_history.length === 0 ? <div className="p-5 text-sm text-slate-400">No application has been rejected yet.</div> : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr><th className="th">Application / priority no.</th><th className="th">Applicant</th><th className="th">Type</th><th className="th">Rejected by</th><th className="th">On</th><th className="th">Reason</th></tr>
                          </thead>
                          <tbody>
                            {d.rejection_history.map((r) => (
                              <tr key={r.id} className="border-t border-edge align-top hover:bg-canvas">
                                <td className="td"><Link to={`/applications/${r.id}`} className="hover:underline"><AppNumbers app={r} /></Link></td>
                                <td className="td">{r.applicant_name ?? '—'}{r.applicant_kind === 'officer' && <span className="ml-1 text-[11px] text-slate-400">(gazetted)</span>}</td>
                                <td className="td">{quarterTypeLabel(r.preferred_quarter_type)}</td>
                                <td className="td">{r.rejected_by ?? '—'} <span className="text-[11px] text-slate-400">({r.stage === 'clerk' ? 'Clerk' : 'Admin'})</span></td>
                                <td className="td whitespace-nowrap">{fmtDate(r.decided_at, '')}</td>
                                <td className="td max-w-xs">{r.remarks ?? '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                )}
              </>
            )}

            {/* The latest application: its number and where it stands. */}
            {canApply && d.my_applications.length > 0 && (() => {
              const a = d.my_applications[0];
              const s = applicationStatus(a);
              return (
                <Link to={`/applications/${a.id}`} className={`block rounded-xl border px-5 py-4 ${STATUS_BOX[s.tone]}`}>
                  <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">Your application</p>
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                    <span className="mono text-sm font-semibold"><AppNumbers app={a} className="text-base" /></span>
                    <span className="text-base font-semibold">{s.text}</span>
                  </div>
                  {s.detail && <p className="mt-1 text-sm">{s.detail}</p>}
                </Link>
              );
            })()}

            {/* Everybody except the super admin can apply for a quarter. */}
            {canApply && (
              <div className="grid gap-6 lg:grid-cols-2">
                <Card title="My applications" actions={<Link to="/applications/new" className="rounded-md bg-rail px-3 py-1.5 text-xs font-semibold text-white hover:bg-ink">New application</Link>}>
                  {d.my_applications.length === 0 && <p className="text-sm text-slate-400">You have not submitted any applications yet.</p>}
                  {d.my_applications.map((a) => (
                    <Link key={a.id} to={`/applications/${a.id}`} className="-mx-2 flex items-center justify-between rounded-lg px-2 py-2.5 hover:bg-canvas">
                      <div>
                        <AppNumbers app={a} />
                        <p className="text-xs text-slate-500">Type-{a.preferred_quarter_type} · {a.station} · {fmtDate(a.applied_at, '')}</p>
                      </div>
                      <div className="text-right">
                        <Pill status={a.status} />
                        <p className="mt-1 text-[11px] text-slate-500">{applicationStatus(a).text}</p>
                        {a.rank && <p className="mt-1 text-[11px] text-slate-400">Rank #{a.rank} · {a.priority_score} pts</p>}
                      </div>
                    </Link>
                  ))}
                </Card>

                <Card title="My quarters">
                  {d.my_allotments.length === 0 && <p className="text-sm text-slate-400">No quarter is currently allotted to you.</p>}
                  {d.my_allotments.some((al) => al.status === 'accepted') && (
                    <div className="mb-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                      A quarter is allotted to you. <Link to="/possession" className="font-semibold underline">Apply for your possession slip</Link> to take possession.
                    </div>
                  )}
                  {d.my_allotments.map((al) => (
                    <Link key={al.id} to={`/allotments/${al.id}`} className="-mx-2 flex items-center justify-between rounded-lg px-2 py-2.5 hover:bg-canvas">
                      <div>
                        <span className="mono text-sm font-medium text-ink">{al.quarter_number}</span>
                        <p className="text-xs text-slate-500">{al.colony_name} · {al.allotment_order_no}</p>
                      </div>
                      <Pill status={al.status} />
                    </Link>
                  ))}
                  {canApply && d.has_profile && (
                    <Link to="/possession/new" className="mt-3 block rounded-lg border border-dashed border-edge px-3 py-2 text-xs text-slate-500 hover:bg-canvas">
                      Already allotted a quarter by a letter (Div / Med / HQ / RPF / DAHC)? <span className="font-semibold text-rail">Apply for the possession slip →</span>
                    </Link>
                  )}
                  {!d.has_profile && !hasRole('officer') && (
                    <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                      Complete your <Link to="/profile/edit" className="font-semibold underline">employee profile</Link> to apply for a quarter.
                    </div>
                  )}
                </Card>
              </div>
            )}
          </div>
        );
      }}
    </Async>
  );
}

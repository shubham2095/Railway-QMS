import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useHeader } from '../components/Layout.jsx';
import ApplicationProgress from '../components/ApplicationProgress.jsx';
import DocPreview from '../components/DocPreview.jsx';
import { Async, Card, Dl, ErrorBanner, Icon, Pill } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { OFFICER_ACCOMMODATION, REQUEST_CATEGORY_SHORT, SERVICE_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { useFlash } from '../lib/flash.jsx';
import { fmtDate, fmtDateTime, inr, kb, titleCase } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';

export default function ApplicationDetail() {
  const { id } = useParams();
  const q = useApi(`/applications/${id}`);
  const { hasPermission, hasRole, refresh } = useAuth();
  const [rejectRemarks, setRejectRemarks] = useState('');
  const [forwardRemarks, setForwardRemarks] = useState('');
  const flash = useFlash();
  const act = useAction();
  const [remarks, setRemarks] = useState('');
  const isStaffView = hasRole('quarter_clerk', 'sse_estate', 'super_admin'); // the employee does not see the Super Admin step
  useHeader(q.data ? `Application ${q.data.application.reference_no}` : 'Application', 'Module 3, 4 & 5 — priority and decision');

  const run = (fn, message) => async () => {
    const ok = await act.run(fn);
    if (ok) { flash.success(typeof message === 'function' ? message(ok) : message); q.reload(); refresh(); }
  };

  return (
    <Async q={q}>
      {({ application: a, officer, documents, allotment, category_certificate: certificate, service_certificate: service, payslip }) => {
        const canVerify = hasPermission('application.verify');
        const canDecide = hasPermission('application.decide');
        const rejectBlock = (
          <div className="mt-4 space-y-2 border-t border-edge pt-4">
            <textarea rows="2" className="input mt-0" placeholder="Reason, if you are rejecting this application (required)" value={rejectRemarks} onChange={(e) => setRejectRemarks(e.target.value)} />
            <button className="btn-signal w-full" disabled={act.busy || !rejectRemarks.trim()}
              onClick={run(() => api.post(`/applications/${id}/reject`, { remarks: rejectRemarks }), 'Application rejected.')}>Reject application</button>
          </div>
        );
        return (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <ErrorBanner error={act.error} />
              <Card title="Progress" subtitle="Where this application stands">
                <ApplicationProgress a={a} allotment={allotment} applicant={!!a.is_mine} />
              </Card>
              {officer && (
                <Card title="Gazetted employee application" subtitle="Application for Allotment of Residential Accommodation, Delhi Area (Gazetted Employees only)">
                  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                    <Dl label="1. Name">{String(officer.name ?? '').toUpperCase()}</Dl>
                    <Dl label="HRMS ID" mono>{officer.hrms_id}</Dl>
                    <Dl label="2. Designation">{officer.designation}</Dl>
                    <Dl label="3. Last pay drawn">{inr(officer.last_pay_drawn)}{officer.pay_level ? ` · ${officer.pay_level.replace('Level-', 'Level ')}, cell ${officer.pay_index}` : ''}</Dl>
                    <Dl label="4. P.F. account no." mono>{officer.pf_account_no}</Dl>
                    <Dl label="Phone">{officer.mobile}</Dl>
                    <Dl label="5. Officer / authority attached with">{officer.attached_with}</Dl>
                    <Dl label="CUG no.">{officer.tele_no}</Dl>
                    <Dl label="6. Date of reporting in Delhi Area">{fmtDate(officer.date_of_reporting)}</Dl>
                    <Dl label="7. Posting orders letter">{officer.posting_letter_no} · {fmtDate(officer.posting_letter_date)}</Dl>
                    <Dl label="8. Railway accommodation in occupation / outside Delhi" className="sm:col-span-2">{officer.accommodation_details}</Dl>
                    <Dl label="9. Reported in DLI Area within one year">{officer.reported_within_year ? `Yes — previous registration / house no. ${officer.previous_registration_no}` : 'No'}</Dl>
                    <Dl label="Current residence">{officer.residence === 'private' ? 'Private house' : officer.residence === 'govt_quarter' ? 'Government quarter' : '—'}</Dl>
                    <Dl label="Grade pay">{officer.grade_pay ? inr(officer.grade_pay) : '—'}</Dl>
                    <Dl label="10. Type of accommodation">{OFFICER_ACCOMMODATION[officer.accommodation_type] ?? officer.accommodation_type} · {quarterTypeLabel(officer.quarter_type)}</Dl>
                    <Dl label="Own house (self or family)" className="sm:col-span-2">
                      {officer.has_house ? `Yes — ${officer.house_locality}; plot ${officer.house_plot_size}; floor area ${officer.house_floor_area} sqm; monthly rental value ${inr(officer.house_monthly_rent)}` : 'No house'}
                    </Dl>
                  </dl>
                </Card>
              )}
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wide text-slate-400">Application number</p>
                    <p className="mono text-lg font-semibold text-ink">{a.reference_no}</p>
                    <p className="mt-1 text-[11px] uppercase tracking-wide text-slate-400">Priority number</p>
                    <p className="mono text-sm font-semibold text-ink">{a.priority_number ?? 'Generated when the clerk approves'}</p>
                    {a.legacy_request_no && <p className="mt-1 text-xs text-slate-500">Old request no. <span className="mono">{a.legacy_request_no}</span> (linked by PF number)</p>}
                    <p className="mt-1 text-sm text-slate-500">{quarterTypeLabel(a.preferred_quarter_type)}{a.request_category && a.request_category !== 'popular' ? ` · ${REQUEST_CATEGORY_SHORT[a.request_category]} request` : ''} · {a.station ?? '—'} · applied {fmtDate(a.applied_at)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <a href={`/api/applications/${a.id}/pdf`} target="_blank" rel="noreferrer" className="btn-ghost btn-xs" title="Open the whole application form as a PDF">PDF</a>
                    <Pill status={a.status} />
                  </div>
                </div>
                <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-edge pt-4 text-sm sm:grid-cols-3">
                  <Dl label="Applicant">{a.employee_name}</Dl>
                  <Dl label="Employee ID" mono>{a.employee_id}</Dl>
                  {!officer && <Dl label="Category">{a.category}</Dl>}
                  {!officer && <Dl label="Service">{SERVICE_TYPES[a.service_type]}</Dl>}
                </dl>
                {a.colony_preferences?.length > 0 && (
                  <div className="mt-4 border-t border-edge pt-4">
                    <p className="text-[11px] uppercase tracking-wide text-slate-400">Preferred colonies (in order of priority)</p>
                    <ol className="mt-2 space-y-1.5 text-sm">
                      {a.colony_preferences.map((p) => (
                        <li key={p.priority} className="flex items-center gap-2.5">
                          <span className={`flex h-6 w-6 items-center justify-center rounded-full font-display text-xs font-bold ring-1 ${p.priority === 1 ? 'bg-rail text-white ring-rail' : 'bg-canvas text-rail ring-edge'}`}>{p.priority}</span>
                          <span className="text-ink">{p.colony_name}</span>
                          {p.priority === 1 && <span className="text-[11px] text-slate-400">1st choice</span>}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                {a.special_grounds && (
                  <div className="mt-4 rounded-lg bg-canvas px-4 py-3 text-sm text-rail">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{a.request_category === 'change' ? 'Reason (condemnation / medical)' : a.request_category === 'alternate' ? 'Administrative grounds' : 'Special grounds'}</span>
                    <p className="mt-1">{a.special_grounds}</p>
                  </div>
                )}
                {a.remarks && (
                  <div className="mt-3 rounded-lg border border-edge px-4 py-3 text-sm text-rail">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Decision remarks</span>
                    <p className="mt-1">{a.remarks}</p>
                  </div>
                )}
              </Card>

              {service && (
                <Card title="Service certificate" subtitle="Signed by reporting Incharge — uploaded with the profile">
                  <div className="flex flex-wrap items-center gap-2"><DocPreview doc={service} label="View" /><span className="text-sm text-slate-600">{service.original_name}</span><a href={`/api/documents/${service.id}`} className="btn-ghost btn-xs">Download</a></div>
                </Card>
              )}
              {payslip && (
                <Card title="Payslip" subtitle="Uploaded with the profile">
                  <div className="flex flex-wrap items-center gap-2"><DocPreview doc={payslip} label="View" /><span className="text-sm text-slate-600">{payslip.original_name}</span><a href={`/api/documents/${payslip.id}`} className="btn-ghost btn-xs">Download</a></div>
                </Card>
              )}
              {certificate && (
                <Card title="Category certificate" subtitle={`${a.category ?? ''} — uploaded with the profile`}>
                  <div className="flex flex-wrap items-center gap-2"><DocPreview doc={certificate} label="View" /><span className="text-sm text-slate-600">{certificate.original_name}</span><a href={`/api/documents/${certificate.id}`} className="btn-ghost btn-xs">Download</a></div>
                </Card>
              )}
              <Card title="Documents" subtitle="Module 15">
                {documents.length === 0 ? <p className="text-sm text-slate-400">No documents uploaded.</p> : (
                  <div className="divide-y divide-edge">
                    {documents.map((doc) => (
                      <div key={doc.id} className="flex items-center justify-between py-2.5 text-sm">
                        <div className="flex items-center gap-3">
                          <Icon name="doc" className="h-4 w-4 text-slate-400" />
                          <div>
                            <p className="font-medium text-ink">{doc.title ?? doc.original_name}</p>
                            <p className="text-[11px] text-slate-400">{titleCase(doc.category)} · {kb(doc.size)}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2"><DocPreview doc={doc} /><a href={`/api/documents/${doc.id}`} className="btn-ghost btn-xs">Download</a></div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <div className="space-y-6">
              {!officer && (canVerify || canDecide || hasRole('super_admin')) && a.profile_id && (
                <Card title="Employee profile">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-slate-500">Details entered by the employee</span>
                    <Link to={`/employees/${a.profile_id}`} className="btn-ghost btn-xs">Open profile</Link>
                  </div>
                </Card>
              )}
              {canVerify && a.status === 'submitted' && (
                <Card title="Clerk check">
                  <p className="mb-3 text-sm text-slate-500">Check the employee&apos;s details and documents. When you approve, the application goes to the Super Admin <b>automatically</b>.</p>
                  <textarea rows="2" className="input mt-0" placeholder="Note for the Super Admin (optional)" value={forwardRemarks} onChange={(e) => setForwardRemarks(e.target.value)} />
                  <button className="btn-primary mt-3 w-full" disabled={act.busy}
                    onClick={run(() => api.post(`/applications/${id}/verify`, { remarks: forwardRemarks }), (res) => res.message)}>Approve &amp; forward to Super Admin</button>
                  {rejectBlock}
                </Card>
              )}
              {canVerify && a.status === 'waitlisted' && (
                <Card title="Forward to Super Admin">
                  <p className="mb-3 text-sm text-slate-500">This application has been verified but has not reached the Super Admin yet. Forward it for approval.</p>
                  <textarea rows="2" className="input mt-0" placeholder="Note for the Super Admin (optional)" value={forwardRemarks} onChange={(e) => setForwardRemarks(e.target.value)} />
                  <button className="btn-primary mt-3 w-full" disabled={act.busy}
                    onClick={run(() => api.post(`/applications/${id}/forward`, { remarks: forwardRemarks }), 'Forwarded to the Super Admin for approval.')}>Forward to Super Admin</button>
                </Card>
              )}
              {canDecide && a.is_mine && a.status === 'forwarded' && (
                <Card title="Super Admin approval">
                  <p className="text-sm text-slate-500">This is your own application, so another Super Admin or the super admin approves it.</p>
                </Card>
              )}
              {canDecide && !a.is_mine && a.status === 'forwarded' && (
                <Card title="Super Admin approval">
                  {a.forward_remarks && (
                    <div className="mb-3 rounded-lg bg-canvas px-3 py-2 text-sm text-rail">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Note from {a.forwarded_by_name ?? 'the clerk'}</span>
                      <p className="mt-0.5">{a.forward_remarks}</p>
                    </div>
                  )}
                  <p className="mb-3 text-xs text-slate-500">Approving allots a vacant quarter of the applicant&apos;s type at once: in their 1st choice colony if it has one, otherwise the 2nd, then the 3rd.</p>
                  <div className="space-y-3">
                    <textarea rows="3" placeholder="Remarks (optional)" className="input mt-0" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
                    <div className="flex gap-2">
                      <button className="btn-ok flex-1" disabled={act.busy} onClick={run(() => api.post(`/applications/${id}/decide`, { decision: 'approve', remarks }), 'Application approved.')}>Approve</button>
                      <button className="btn-signal flex-1" disabled={act.busy} onClick={run(() => api.post(`/applications/${id}/decide`, { decision: 'reject', remarks }), 'Application rejected.')}>Reject</button>
                    </div>
                  </div>
                </Card>
              )}
              {canDecide && !canVerify && ['submitted', 'verified', 'waitlisted'].includes(a.status) && (
                <Card title="Super Admin approval">
                  <p className="text-sm text-slate-500">Waiting for the clerk to verify this application and forward it to you.</p>
                </Card>
              )}
              {allotment && (
                <Card title="Allotment">
                  <Link to={`/allotments/${allotment.id}`} className="flex items-center justify-between rounded-lg border border-edge px-3 py-2.5 text-sm hover:bg-canvas">
                    <div>
                      <span className="mono font-medium text-ink">{allotment.allotment_order_no}</span>
                      <p className="text-xs text-slate-500">Quarter {allotment.quarter_number}</p>
                    </div>
                    <Pill status={allotment.status} />
                  </Link>
                  {a.is_mine && allotment.status === 'accepted' && (
                    <Link to={`/possession/new?allotment=${allotment.id}`} className="btn-primary mt-3 block text-center">Apply for Possession Slip</Link>
                  )}
                </Card>
              )}
              <Card title="Timeline">
                <ol className="space-y-3 text-sm">
                  <li className="flex gap-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-rail" /><div><p className="text-ink">Submitted by employee</p><p className="text-[11px] text-slate-400">{fmtDateTime(a.applied_at)}</p></div></li>
                  {a.verified_at && <li className="flex gap-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-rail" /><div><p className="text-ink">Verified by clerk{a.verified_by_name ? ` (${a.verified_by_name})` : ''}</p><p className="text-[11px] text-slate-400">{fmtDateTime(a.verified_at)}</p></div></li>}
                  {a.forwarded_at && isStaffView && <li className="flex gap-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-500" /><div><p className="text-ink">Forwarded to Super Admin{a.forwarded_by_name ? ` by ${a.forwarded_by_name}` : ''}</p><p className="text-[11px] text-slate-400">{fmtDateTime(a.forwarded_at)}</p></div></li>}
                  {a.decided_at && (
                    <li className="flex gap-3">
                      <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${a.status === 'rejected' ? 'bg-signal' : 'bg-emerald-500'}`} />
                      <div>
                        <p className="text-ink">{a.status === 'rejected' ? 'Rejected' : 'Approved'}{a.decided_by_name && isStaffView ? ` by ${a.decided_by_name}` : ''}</p>
                        <p className="text-[11px] text-slate-400">{fmtDateTime(a.decided_at)}</p>
                      </div>
                    </li>
                  )}
                </ol>
              </Card>
            </div>
          </div>
        );
      }}
    </Async>
  );
}

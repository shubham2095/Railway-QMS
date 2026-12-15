import { Link, useNavigate, useParams } from 'react-router-dom';
import AppNumbers from '../components/AppNumbers.jsx';
import { useHeader } from '../components/Layout.jsx';
import DocPreview from '../components/DocPreview.jsx';
import { Async, Card, Dl, ErrorBanner, Pill } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { CATEGORIES, SERVICE_TYPES, quarterTypeLabel } from '../lib/constants.js';
import { fmtDate, inr } from '../lib/format.js';
import { useAction, useApi } from '../lib/hooks.js';

export default function EmployeeDetail() {
  const { id } = useParams();
  const q = useApi(`/employees/${id}`);
  useHeader(q.data ? q.data.user.name : 'Employee', 'Employee profile');
  const { hasRole } = useAuth();
  const navigate = useNavigate();
  const act = useAction();

  const remove = async (user) => {
    if (!window.confirm(`Delete employee ${user.name} (${user.email}) permanently?\n\nTheir login, profile, applications and documents are removed. This cannot be undone.`)) return;
    const res = await act.run(() => api.del(`/admin/users/${user.id}`));
    if (res) navigate('/employees', { state: { flash: res.message } });
  };

  return (
    <Async q={q}>
      {({ profile: p, user, family_members: family, applications, category_certificate: certificate, service_certificate: service, payslip }) => {
        return (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <Card title="Personal details">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
                  <Dl label="Full name">{user.name}</Dl>
                  <Dl label="Email ID">{user.email}</Dl>
                  <Dl label="Phone number">{user.mobile}</Dl>
                  <Dl label="Father's name">{p.father_name}</Dl>
                  <Dl label="Date of birth">{fmtDate(p.date_of_birth)}</Dl>
                  <Dl label="Account">{user.is_active ? 'Active' : 'Inactive'}</Dl>
                  <Dl label="Current residence">{{ private: 'Private', govt_quarter: 'Govt. Quarter', govt_quarter_outside_delhi: 'Govt. Quarter Outside Delhi' }[p.address_type]}</Dl>
                  <Dl label="Current address" className="col-span-2 whitespace-pre-line sm:col-span-3">{p.current_address}</Dl>
                </dl>
              </Card>

              <Card title="Service details">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
                  <Dl label="Employee ID" mono>{p.employee_id}</Dl>
                  <Dl label="HRMS ID" mono>{p.hrms_id}</Dl>
                  <Dl label="Designation">{p.designation}</Dl>
                  <Dl label="Department">{p.department}</Dl>
                  <Dl label="Station">{p.station}</Dl>
                  <Dl label="Category">{CATEGORIES[p.category]}</Dl>
                  {p.category !== 'GENERAL' && (
                    <Dl label="Category certificate">
                      {certificate ? <span className="inline-flex flex-wrap items-center gap-2"><DocPreview doc={certificate} className="font-semibold text-rail underline" label={certificate.original_name} /><a className="text-xs text-slate-400 underline" href={`/api/documents/${certificate.id}`}>Download</a></span> : <span className="text-signal">Not uploaded</span>}
                    </Dl>
                  )}
                  <Dl label="Service type">{SERVICE_TYPES[p.service_type]}</Dl>
                  <Dl label="Grade pay">{p.grade_pay != null ? inr(p.grade_pay) : null}</Dl>
                  <Dl label="Pay level">{p.pay_level}</Dl>
                  <Dl label="Date of appointment">{fmtDate(p.date_of_appointment)}</Dl>
                  <Dl label="Date of joining in current pay">{fmtDate(p.date_of_joining)}</Dl>
                  <Dl label="Payslip">
                    {payslip ? <span className="inline-flex flex-wrap items-center gap-2"><DocPreview doc={payslip} className="font-semibold text-rail underline" label={payslip.original_name} /><a className="text-xs text-slate-400 underline" href={`/api/documents/${payslip.id}`}>Download</a></span> : <span className="text-signal">Not uploaded</span>}
                  </Dl>
                  <Dl label="Service certificate">
                    {service ? <span className="inline-flex flex-wrap items-center gap-2"><DocPreview doc={service} className="font-semibold text-rail underline" label={service.original_name} /><a className="text-xs text-slate-400 underline" href={`/api/documents/${service.id}`}>Download</a></span> : <span className="text-signal">Not uploaded</span>}
                  </Dl>
                  <Dl label="Retirement date">{fmtDate(p.retirement_date)}</Dl>
                  <Dl label="Service years">{`${p.service_years} yr`}</Dl>
                </dl>
              </Card>

              <Card title="Family details">
                {family.length === 0 ? <p className="text-sm text-slate-400">No family members recorded.</p> : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-400"><th className="pb-2 font-medium">Name</th><th className="pb-2 font-medium">Relation</th><th className="pb-2 font-medium">Date of birth</th><th className="pb-2 font-medium">Dependent</th></tr></thead>
                      <tbody>
                        {family.map((m) => (
                          <tr key={m.id} className="border-t border-edge">
                            <td className="py-2.5 font-medium text-ink">{m.name}</td><td className="py-2.5 text-slate-600">{m.relation}</td>
                            <td className="py-2.5 text-slate-600">{fmtDate(m.date_of_birth)}</td><td className="py-2.5 text-slate-600">{m.is_dependent ? 'Yes' : 'No'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>

            <div className="space-y-6">
              {hasRole('super_admin') && (
                <Card title="Delete employee">
                  <ErrorBanner error={act.error} />
                  <p className="mb-3 text-sm text-slate-500">Removes this employee&apos;s login, profile, applications and documents for good. Not possible while they hold a quarter.</p>
                  <button className="btn-signal w-full" disabled={act.busy} onClick={() => remove(user)}>Delete employee</button>
                </Card>
              )}

              <Card title="Applications">
                {applications.length === 0 ? <p className="text-sm text-slate-400">No applications yet.</p> : (
                  <div className="space-y-2">
                    {applications.map((a) => (
                      <Link key={a.id} to={`/applications/${a.id}`} className="flex items-center justify-between rounded-lg border border-edge px-3 py-2.5 text-sm hover:bg-canvas">
                        <div><AppNumbers app={a} /><p className="text-xs text-slate-500">{quarterTypeLabel(a.preferred_quarter_type)} · {fmtDate(a.applied_at)}</p></div>
                        <Pill status={a.status} />
                      </Link>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>
        );
      }}
    </Async>
  );
}

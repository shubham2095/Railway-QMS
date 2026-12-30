import { Link, useParams } from 'react-router-dom';
import AppNumbers from '../components/AppNumbers.jsx';
import CertificateList from '../components/CertificateList.jsx';
import { useHeader } from '../components/Layout.jsx';
import { Async, Card, Dl, Pill } from '../components/ui.jsx';
import { quarterTypeLabel } from '../lib/constants.js';
import { fmtDate } from '../lib/format.js';
import { useApi } from '../lib/hooks.js';
import { POSSESSION_STATUS_LABELS } from '../lib/possession.js';

export default function AllotmentDetail() {
  const { id } = useParams();
  const q = useApi(`/allotments/${id}`);
  useHeader(q.data ? `Allotment ${q.data.allotment.allotment_order_no}` : 'Allotment', q.data ? `Quarter ${q.data.quarter.quarter_number}` : '');

  return (
    <Async q={q}>
      {({ allotment: a, quarter, application, occupancy, certificates, vacation_request: vac, is_owner: isOwner, possession_request: possessionRequest }) => (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="mono text-lg font-semibold text-ink">{a.allotment_order_no}</p>
                  <p className="mt-1 text-sm text-slate-500">
                    Quarter <Link to={`/quarters/${quarter.id}`} className="mono text-rail hover:underline">{quarter.quarter_number}</Link>
                    {' '}· {quarterTypeLabel(quarter.quarter_type)} · {quarter.colony_name}
                  </p>
                </div>
                <Pill status={a.status} />
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-edge pt-4 text-sm sm:grid-cols-3">
                <Dl label="Allottee">{a.employee_name}</Dl>
                <Dl label="Employee ID" mono>{a.employee_id}</Dl>
                <Dl label="Station">{quarter.station}</Dl>
                <Dl label="Allotted on">{fmtDate(a.offered_at)}</Dl>
                <Dl label="Possession">{fmtDate(a.possession_date)}</Dl>
                {application && <Dl label="Application / priority no."><Link to={`/applications/${application.id}`} className="hover:underline"><AppNumbers app={application} /></Link></Dl>}
              </dl>
            </Card>

            {occupancy && (
              <Card title="Occupancy" subtitle="Module 7">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                  <Dl label="Start date">{fmtDate(occupancy.start_date)}</Dl>
                  <Dl label="End date">{fmtDate(occupancy.end_date)}</Dl>
                  <Dl label="Current">{occupancy.is_current ? <Pill status="active">Yes</Pill> : <span className="text-slate-400">No</span>}</Dl>
                </dl>
              </Card>
            )}

            <Card title="Certificates" subtitle="Module 11 — generated documents">
              {certificates.length === 0 ? <p className="text-sm text-slate-400">No certificates issued yet.</p> : <CertificateList certificates={certificates} />}
            </Card>
          </div>

          <div className="space-y-6">
            {['accepted', 'possession_taken'].includes(a.status) && (isOwner || possessionRequest) && (
              <Card title="Possession slip" subtitle="Taking possession of the quarter">
                {possessionRequest ? (
                  <Link to={`/possession/${possessionRequest.id}`} className="flex items-center justify-between rounded-lg border border-edge px-3 py-2.5 text-sm hover:bg-canvas">
                    <div><span className="font-medium text-ink">{possessionRequest.slip_no ?? `Request #${possessionRequest.id}`}</span><p className="text-xs text-slate-500">Possession slip</p></div>
                    <Pill status={possessionRequest.status}>{POSSESSION_STATUS_LABELS[possessionRequest.status]}</Pill>
                  </Link>
                ) : (
                  <>
                    <p className="mb-3 text-sm text-slate-500">This quarter is allotted to you. Apply for the possession slip; once the SSE/Estate signs it, possession is recorded.</p>
                    <Link to={`/possession/new?allotment=${id}`} className="btn-primary block text-center">Apply for Possession Slip</Link>
                  </>
                )}
              </Card>
            )}
            <Card title="Vacation">
              {vac ? (
                <Link to={`/vacations/${vac.id}`} className="flex items-center justify-between rounded-lg border border-edge px-3 py-2.5 text-sm hover:bg-canvas">
                  <div><span className="mono font-medium text-ink">{vac.reference_no}</span><p className="text-xs text-slate-500">Vacation request</p></div>
                  <Pill status={vac.status} />
                </Link>
              ) : isOwner && ['possession_taken', 'accepted'].includes(a.status) ? (
                <>
                  <p className="mb-3 text-sm text-slate-500">Vacating this quarter? Start the clearance workflow.</p>
                  <Link to="/vacations/new" className="btn-ghost block text-center">Apply for vacation</Link>
                </>
              ) : <p className="text-sm text-slate-400">No vacation request.</p>}
            </Card>
          </div>
        </div>
      )}
    </Async>
  );
}

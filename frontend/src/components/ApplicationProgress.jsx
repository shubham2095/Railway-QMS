import { Icon } from './ui.jsx';
import { fmtDate } from '../lib/format.js';

/**
 * Where an application stands: submitted -> clerk approval -> admin approval -> quarter.
 * Each step is done (green), current (amber, the thing it is waiting for), rejected (red) or still ahead (grey).
 */
export default function ApplicationProgress({ a, allotment, applicant = false }) {
  const rejected = a.status === 'rejected';
  const withdrawn = a.status === 'withdrawn';
  const clerkDone = ['verified', 'waitlisted', 'forwarded', 'approved', 'allotted'].includes(a.status) || (rejected && !!a.forwarded_at);
  const adminDone = ['approved', 'allotted'].includes(a.status);
  const rejectedByClerk = rejected && !a.forwarded_at;
  const rejectedByAdmin = rejected && !!a.forwarded_at;
  const by = (name) => (name ? ` (${name})` : '');

  const steps = [
    { title: 'Application submitted', state: 'done', note: `On ${fmtDate(a.applied_at)}` },
    {
      title: 'Clerk approval',
      state: rejectedByClerk ? 'rejected' : clerkDone ? 'done' : withdrawn ? 'idle' : 'current',
      note: rejectedByClerk ? `Rejected by clerk${by(a.decided_by_name)} on ${fmtDate(a.decided_at)}`
        : clerkDone ? `Approved by clerk${by(a.verified_by_name ?? a.forwarded_by_name)}${a.verified_at || a.forwarded_at ? ` on ${fmtDate(a.verified_at ?? a.forwarded_at)}` : ''}`
        : withdrawn ? 'Withdrawn' : 'Waiting for approval',
      remark: rejectedByClerk ? a.remarks : null,
    },
    {
      title: 'Super Admin approval',
      state: rejectedByAdmin ? 'rejected' : adminDone ? 'done' : clerkDone && !withdrawn ? 'current' : 'idle',
      note: rejectedByAdmin ? `Rejected by Super Admin${by(a.decided_by_name)} on ${fmtDate(a.decided_at)}`
        : adminDone ? `Approved by Super Admin${by(a.decided_by_name)} on ${fmtDate(a.decided_at)}`
        : clerkDone && !withdrawn ? 'Approved by clerk — waiting for Super Admin approval' : 'After the clerk approves',
      remark: rejectedByAdmin ? a.remarks : null,
    },
    {
      title: 'Quarter',
      state: allotment ? 'done' : adminDone ? 'current' : 'idle',
      note: allotment ? `Quarter ${allotment.quarter_number ?? ''} — ${String(allotment.status).replace(/_/g, ' ')}` : adminDone ? 'Approved — waiting for a quarter to be offered' : 'After the Super Admin approves',
    },
  ];

  // the applicant sees: submitted -> clerk approval (priority number) -> quarter; the Super Admin step is for staff only
  if (applicant) {
    steps.splice(2, 1);
    const clerk = steps[1];
    if (clerkDone && a.priority_number) clerk.note = `${clerk.note}. Your priority number: ${a.priority_number}`;
    if (rejectedByAdmin) { clerk.state = 'rejected'; clerk.note = `Rejected on ${fmtDate(a.decided_at)}`; clerk.remark = a.remarks; }
    const q = steps[2];
    q.note = allotment ? q.note : adminDone ? 'Approved — waiting for a quarter to be offered' : 'You will be told when a quarter is allotted';
  }

  const ring = { done: 'bg-emerald-500 text-white ring-emerald-500', current: 'bg-amber-100 text-amber-700 ring-amber-400', rejected: 'bg-rose-500 text-white ring-rose-500', idle: 'bg-canvas text-slate-300 ring-edge' };
  const text = { done: 'text-ink', current: 'text-amber-700', rejected: 'text-rose-700', idle: 'text-slate-400' };
  return (
    <ol className="space-y-0" aria-label="Application progress">
      {steps.map((s, i) => (
        <li key={s.title} className="relative flex gap-3 pb-5 last:pb-0">
          {i < steps.length - 1 && <span className={`absolute left-[13px] top-7 h-[calc(100%-1.75rem)] w-0.5 ${s.state === 'done' ? 'bg-emerald-300' : 'bg-edge'}`} aria-hidden />}
          <span className={`z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ring-2 ${ring[s.state]}`}>
            {s.state === 'done' ? <Icon name="check" className="h-3.5 w-3.5" strokeWidth={3} />
              : s.state === 'rejected' ? <Icon name="x" className="h-3.5 w-3.5" strokeWidth={3} />
              : <span className={`h-2 w-2 rounded-full ${s.state === 'current' ? 'animate-pulse bg-amber-500' : 'bg-slate-300'}`} />}
          </span>
          <div className="min-w-0 pt-0.5">
            <p className={`text-sm font-semibold ${text[s.state]}`}>{s.title}</p>
            <p className={`text-xs ${s.state === 'idle' ? 'text-slate-400' : 'text-slate-600'}`}>{s.note}</p>
            {s.remark && <p className="mt-1 rounded-md bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">Reason: {s.remark}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

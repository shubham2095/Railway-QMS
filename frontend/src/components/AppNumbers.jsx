/** The two numbers of an application, one under the other: the application number and the priority number (both made when the clerk approves). */
export default function AppNumbers({ app, className = '' }) {
  const ref = app.reference_no ?? '—';
  const pending = String(ref).startsWith('SUB-');
  return (
    <div className={`mono leading-tight ${className}`}>
      <div className="text-xs font-medium text-ink"><span className="mr-1 font-sans text-[10px] uppercase tracking-wide text-slate-400">Application</span>{pending ? <span className="font-sans text-slate-400">not yet (clerk pending)</span> : ref}</div>
      <div className="mt-0.5 text-[11px] text-slate-600"><span className="mr-1 font-sans text-[10px] uppercase tracking-wide text-slate-400">Priority</span>{app.priority_number ?? <span className="font-sans text-slate-400">not yet</span>}</div>
    </div>
  );
}

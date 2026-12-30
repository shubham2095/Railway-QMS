import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { quarterTypeLabel } from '../lib/constants.js';
import { fmtDate, fmtDateTime } from '../lib/format.js';

/** Public page: check that a signed possession slip is genuine with the verification number printed on it. */
export default function VerifySlip() {
  const { code: param } = useParams();
  const navigate = useNavigate();
  const [code, setCode] = useState(param ?? '');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!param) { setResult(null); return undefined; }
    let live = true;
    setBusy(true);
    fetch(`/api/verify/possession/${encodeURIComponent(param)}`).then((r) => r.json()).then((j) => { if (live) setResult(j); }).catch(() => { if (live) setResult({ valid: false, error: true }); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [param]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-md rounded-2xl border border-edge bg-white p-6 shadow-sm">
        <h1 className="font-display text-lg font-semibold text-ink">Verify a possession slip</h1>
        <p className="mt-1 text-sm text-slate-500">Enter the verification number printed at the bottom of the signed slip.</p>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) navigate(`/verify/${code.trim().toUpperCase()}`); }}>
          <input className="input flex-1 mono uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Verification no." maxLength={20} autoFocus />
          <button className="btn-primary" disabled={busy}>Check</button>
        </form>
        {result?.valid && (
          <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <p className="font-semibold">This slip is genuine.</p>
            <dl className="mt-2 space-y-1">
              <div><dt className="inline text-emerald-700">Slip no.: </dt><dd className="inline mono">{result.slip_no}</dd></div>
              <div><dt className="inline text-emerald-700">Dated: </dt><dd className="inline">{fmtDate(result.slip_date)}</dd></div>
              <div><dt className="inline text-emerald-700">Employee: </dt><dd className="inline">{result.employee_name}</dd></div>
              <div><dt className="inline text-emerald-700">Quarter: </dt><dd className="inline">{result.quarter?.quarter_number}, {result.quarter?.colony_name} ({quarterTypeLabel(result.quarter?.quarter_type)})</dd></div>
              <div><dt className="inline text-emerald-700">Signed by: </dt><dd className="inline">{result.signed_by}, {result.signed_designation} · {fmtDateTime(result.signed_at)}</dd></div>
            </dl>
          </div>
        )}
        {result && !result.valid && <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{result.error ? 'The server could not be reached. Try again.' : 'No signed slip has this number. Check the number and try again.'}</div>}
        <Link to="/login" className="mt-5 block text-center text-xs text-slate-400 hover:underline">RQMS · Delhi Division</Link>
      </div>
    </div>
  );
}

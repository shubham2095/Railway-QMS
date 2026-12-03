import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import AuthShell, { EyeToggle, LockIcon, MailIcon, fieldBox, iconBox, inputCls } from '../components/AuthShell.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { EMAIL_MESSAGE, isValidEmail } from '../lib/validators.js';

// Module level on purpose (see Signup.jsx): a component declared inside the page would lose focus on every keystroke.
function Field({ id, label, icon, error, children }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-ink">{label}</label>
      <div className={`${fieldBox} ${error ? 'border-rose-400' : ''}`}>
        {icon ? <span className={iconBox}>{icon}</span> : null}
        {children}
      </div>
      {error && <p className="mt-1 text-xs text-rose-600" role="alert">{error}</p>}
    </div>
  );
}

export default function ForgotPassword() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState(1); // 1: e-mail ID -> 2: code + new password
  const [f, setF] = useState({ email: '', code: '', password: '', password_confirmation: '' });
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const err = (k) => errors[k]?.[0];

  if (user) return <Navigate to="/change-password" replace />;

  const sendCode = async (e) => {
    e?.preventDefault();
    setErrors({}); setMessage(''); setInfo('');
    if (!isValidEmail(f.email)) { setErrors({ email: [EMAIL_MESSAGE] }); return; }
    setBusy(true);
    try {
      const r = await api.post('/auth/forgot-password', { email: f.email.trim() });
      setInfo(r.message);
      setStep(2);
    } catch (e2) {
      setErrors(e2.errors || {});
      setMessage(e2.errors ? '' : e2.message);
    } finally {
      setBusy(false);
    }
  };

  const reset = async (e) => {
    e.preventDefault();
    setErrors({}); setMessage('');
    const local = {};
    if (!/^[0-9]{6}$/.test(f.code)) local.code = ['Enter the 6-digit code sent to your email.'];
    if (f.password.length < 8) local.password = ['The password must be at least 8 characters.'];
    if (f.password !== f.password_confirmation) local.password_confirmation = ['The two passwords do not match.'];
    if (Object.keys(local).length) { setErrors(local); return; }
    setBusy(true);
    try {
      const r = await api.post('/auth/reset-password', { ...f, email: f.email.trim() });
      navigate('/login', { replace: true, state: { flash: r.message, email: f.email.trim() } });
    } catch (e2) {
      setErrors(e2.errors || {});
      setMessage(e2.errors ? '' : e2.message);
      setBusy(false);
    }
  };

  const btn = 'flex w-full items-center justify-center rounded-lg bg-rail px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-ink disabled:opacity-60';

  return (
    <AuthShell>
      <h2 className="font-display text-2xl font-bold text-ink">Forgot password</h2>
      <p className="mt-1 text-sm text-slate-500">
        {step === 1 ? 'Enter your email ID. We will email you a 6-digit code.' : 'Enter the code from your email and choose a new password.'}
      </p>
      {message && <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{message}</div>}
      {step === 2 && info && <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{info}</div>}

      {step === 1 ? (
        <form onSubmit={sendCode} className="mt-6 space-y-4" noValidate>
          <Field id="email" label="Email ID" icon={<MailIcon />} error={err('email')}>
            <input id="email" type="email" required autoFocus autoComplete="email" maxLength={254} value={f.email} onChange={set('email')} className={inputCls} />
          </Field>
          <button type="submit" disabled={busy} className={btn}>{busy ? '…' : 'Send code'}</button>
        </form>
      ) : (
        <form onSubmit={reset} className="mt-6 space-y-4" noValidate>
          <Field id="email" label="Email ID" icon={<MailIcon />}>
            <input id="email" type="email" readOnly value={f.email} className={`${inputCls} bg-canvas text-slate-500`} />
          </Field>
          <Field id="code" label="6-digit code" error={err('code')}>
            <input id="code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} placeholder="______" value={f.code}
              onChange={(e) => setF((s) => ({ ...s, code: e.target.value.replace(/\D/g, '').slice(0, 6) }))} className={`${inputCls} mono tracking-[0.4em]`} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="password" label="New password" icon={<LockIcon />} error={err('password')}>
              <input id="password" required minLength={8} maxLength={72} autoComplete="new-password" type={show ? 'text' : 'password'} value={f.password} onChange={set('password')} className={inputCls} />
              <EyeToggle shown={show} onClick={() => setShow(!show)} label={show ? 'Hide password' : 'Show password'} />
            </Field>
            <Field id="password_confirmation" label="Confirm password" icon={<LockIcon />} error={err('password_confirmation')}>
              <input id="password_confirmation" required maxLength={72} autoComplete="new-password" type={show ? 'text' : 'password'} value={f.password_confirmation} onChange={set('password_confirmation')} className={inputCls} />
            </Field>
          </div>
          <p className="-mt-2 text-xs text-slate-400">At least 8 characters. The code works for 10 minutes.</p>
          <button type="submit" disabled={busy} className={btn}>{busy ? '…' : 'Reset password'}</button>
          <div className="flex items-center justify-between text-xs">
            <button type="button" className="font-semibold text-rail underline-offset-2 hover:underline" disabled={busy} onClick={sendCode}>Send a new code</button>
            <button type="button" className="text-slate-500 underline-offset-2 hover:underline" onClick={() => { setStep(1); setInfo(''); setErrors({}); setMessage(''); }}>Change email ID</button>
          </div>
        </form>
      )}
      <div className="mt-5 border-t border-edge pt-4 text-center text-sm">
        <Link to="/login" className="font-semibold text-rail underline-offset-2 hover:underline">Back to sign in</Link>
      </div>
    </AuthShell>
  );
}

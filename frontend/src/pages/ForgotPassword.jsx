import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import AuthShell, { EyeToggle, LockIcon, MailIcon, fieldBox, iconBox, inputCls } from '../components/AuthShell.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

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
  const [f, setF] = useState({ email: '', hrms_id: '', mobile: '', date_of_birth: '', password: '', password_confirmation: '' });
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const err = (k) => errors[k]?.[0];

  if (user) return <Navigate to="/change-password" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setErrors({}); setMessage('');
    if (f.password !== f.password_confirmation) { setErrors({ password_confirmation: ['The two passwords do not match.'] }); return; }
    setBusy(true);
    try {
      const r = await api.post('/auth/reset-password', f);
      navigate('/login', { replace: true, state: { flash: r.message, email: f.email.trim() } });
    } catch (e2) {
      setErrors(e2.errors || {});
      setMessage(e2.errors ? '' : e2.message);
      setBusy(false);
    }
  };

  return (
    <AuthShell>
      <h2 className="font-display text-2xl font-bold text-ink">Forgot password</h2>
      <p className="mt-1 text-sm text-slate-500">Confirm your details from your profile, then choose a new password.</p>
      {message && <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{message}</div>}

      <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
        <Field id="email" label="Email ID" icon={<MailIcon />} error={err('email')}>
          <input id="email" type="email" required autoFocus autoComplete="email" value={f.email} onChange={set('email')} className={inputCls} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="hrms_id" label="HRMS ID" error={err('hrms_id')}>
            <input id="hrms_id" required maxLength={6} value={f.hrms_id} onChange={(e) => setF((s) => ({ ...s, hrms_id: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() }))} className={inputCls} />
          </Field>
          <Field id="date_of_birth" label="Date of birth" error={err('date_of_birth')}>
            <input id="date_of_birth" type="date" required value={f.date_of_birth} onChange={set('date_of_birth')} className={inputCls} />
          </Field>
        </div>
        <Field id="mobile" label="Phone number" error={err('mobile')}>
          <input id="mobile" type="tel" required autoComplete="tel" maxLength={25} value={f.mobile} onChange={set('mobile')} className={inputCls} />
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
        <p className="-mt-2 text-xs text-slate-400">At least 8 characters. Staff accounts without an employee profile: ask the Estate Office to reset the password.</p>
        <button type="submit" disabled={busy}
          className="flex w-full items-center justify-center rounded-lg bg-rail px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-ink disabled:opacity-60">
          {busy ? '…' : 'Reset password'}
        </button>
      </form>
      <div className="mt-5 border-t border-edge pt-4 text-center text-sm">
        <Link to="/login" className="font-semibold text-rail underline-offset-2 hover:underline">Back to sign in</Link>
      </div>
    </AuthShell>
  );
}

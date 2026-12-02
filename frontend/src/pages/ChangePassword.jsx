import { useState } from 'react';
import { useHeader } from '../components/Layout.jsx';
import { Card, ErrorBanner, Required } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useFlash } from '../lib/flash.jsx';
import { useAction } from '../lib/hooks.js';

const EMPTY = { current_password: '', password: '', password_confirmation: '' };

export default function ChangePassword() {
  useHeader('Change Password', 'Use a password you do not use anywhere else');
  const flash = useFlash();
  const save = useAction();
  const [f, setF] = useState(EMPTY);
  const [show, setShow] = useState(false);
  const [mismatch, setMismatch] = useState('');
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const fieldErr = (k) => save.error?.errors?.[k]?.[0];

  const submit = async (e) => {
    e.preventDefault();
    if (f.password !== f.password_confirmation) { setMismatch('The two new passwords do not match.'); return; }
    setMismatch('');
    const ok = await save.run(() => api.post('/auth/change-password', f));
    if (ok) { setF(EMPTY); flash.success('Your password has been changed.'); }
  };

  const Field = ({ id, label, autoComplete, error, hint }) => (
    <div>
      <label className="lbl" htmlFor={id}>{label}<Required /></label>
      <input id={id} name={id} required maxLength={72} autoComplete={autoComplete} type={show ? 'text' : 'password'} className="input"
        value={f[id]} onChange={set(id)} minLength={id === 'password' ? 8 : undefined} />
      {hint && <p className="mt-1 text-[11px] text-slate-400">{hint}</p>}
      {error && <p className="mt-1 text-xs text-rose-600" role="alert">{error}</p>}
    </div>
  );

  return (
    <div className="mx-auto max-w-lg">
      <Card title="Change password" subtitle="You stay signed in on this device">
        {save.error && !save.error.errors && <ErrorBanner error={save.error} />}
        <form onSubmit={submit} className="space-y-4">
          {Field({ id: 'current_password', label: 'Current password', autoComplete: 'current-password', error: fieldErr('current_password') })}
          {Field({ id: 'password', label: 'New password', autoComplete: 'new-password', hint: 'At least 8 characters.', error: fieldErr('password') })}
          {Field({ id: 'password_confirmation', label: 'Confirm new password', autoComplete: 'new-password', error: mismatch || fieldErr('password_confirmation') })}
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show passwords
          </label>
          <button className="btn-primary" disabled={save.busy}>{save.busy ? 'Saving…' : 'Change password'}</button>
        </form>
      </Card>
    </div>
  );
}

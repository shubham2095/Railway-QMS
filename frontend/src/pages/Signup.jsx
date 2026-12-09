import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import AuthShell, { EyeToggle, LangToggle, LockIcon, MailIcon, PhoneIcon, UserIcon, fieldBox, iconBox, inputCls, useAuthConfig, useLang } from '../components/AuthShell.jsx';
import { useAuth } from '../lib/auth.jsx';
import { EMAIL_MESSAGE, HRMS_MESSAGE, MOBILE_MESSAGE, isValidEmail, isValidHrms, normalizeMobile } from '../lib/validators.js';

const T = {
  title: { en: 'Create your account', hi: 'अपना खाता बनाएँ' },
  sub: { en: 'For railway employees applying for quarters', hi: 'क्वार्टर हेतु आवेदन करने वाले रेल कर्मचारियों के लिए' },
  name: { en: 'Full name', hi: 'पूरा नाम' },
  email: { en: 'Email ID', hi: 'ईमेल आईडी' },
  mobile: { en: 'Phone number', hi: 'फ़ोन नंबर' },
  hrms: { en: 'HRMS ID', hi: 'HRMS आईडी' },
  hrmsHint: { en: 'Exactly 6 letters or digits. It cannot be changed later.', hi: 'ठीक 6 अक्षर या अंक। इसे बाद में बदला नहीं जा सकता।' },
  badPhone: { en: MOBILE_MESSAGE, hi: 'सही 10 अंकों का मोबाइल नंबर दर्ज करें (6, 7, 8 या 9 से शुरू)।' },
  badEmail: { en: EMAIL_MESSAGE, hi: 'सही ईमेल आईडी दर्ज करें (जैसे name@example.com)।' },
  pw: { en: 'Password', hi: 'पासवर्ड' },
  pwHint: { en: 'At least 8 characters', hi: 'कम से कम 8 अक्षर' },
  confirm: { en: 'Confirm password', hi: 'पासवर्ड की पुष्टि करें' },
  submit: { en: 'Create account', hi: 'खाता बनाएँ' },
  have: { en: 'Already have an account?', hi: 'पहले से खाता है?' },
  login: { en: 'Sign in', hi: 'लॉगिन करें' },
  nextOfficer: { en: 'After creating your account, sign in and fill the gazetted employee application form for a quarter.', hi: 'खाता बनाने के बाद लॉगिन करें और क्वार्टर हेतु राजपत्रित कर्मचारी आवेदन फ़ॉर्म भरें।' },
  next: { en: 'After creating your account, sign in and complete your employee profile before applying for a quarter.', hi: 'खाता बनाने के बाद लॉगिन करें और क्वार्टर हेतु आवेदन से पहले अपनी कर्मचारी प्रोफ़ाइल पूरी करें।' },
  created: { en: 'Account created successfully. Please sign in to continue.', hi: 'खाता सफलतापूर्वक बन गया। आगे बढ़ने के लिए लॉगिन करें।' },
  off: { en: 'Self-registration is currently switched off.', hi: 'स्वयं पंजीकरण फ़िलहाल बंद है।' },
  offHint: { en: 'Please contact the Estate Office to get an account.', hi: 'खाते के लिए कृपया संपदा कार्यालय से संपर्क करें।' },
  iAm: { en: 'I am an', hi: 'मैं हूँ' },
  employee: { en: 'Employee', hi: 'कर्मचारी' },
  officer: { en: 'Gazetted Employee', hi: 'राजपत्रित कर्मचारी' },
  mismatch: { en: 'The two passwords do not match.', hi: 'दोनों पासवर्ड मेल नहीं खाते।' },
};

// Defined at module level on purpose: a component declared inside Signup() would get a new identity on every
// render, remounting the inputs and dropping focus after each keystroke.
function Field({ id, label, icon, error, children }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-ink">{label}</label>
      <div className={`${fieldBox} ${error ? 'border-rose-400' : ''}`}>
        <span className={iconBox}>{icon}</span>
        {children}
      </div>
      {error && <p className="mt-1 text-xs text-rose-600" role="alert">{error}</p>}
    </div>
  );
}

export default function Signup() {
  const { register, user } = useAuth();
  const navigate = useNavigate();
  const cfg = useAuthConfig();
  const [lang, setLang] = useLang();
  const t = (k) => T[k][lang];

  const [f, setF] = useState({ account_type: 'employee', name: '', email: '', mobile: '', hrms_id: '', password: '', password_confirmation: '' });
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  if (user) return <Navigate to="/dashboard" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setErrors({});
    setMessage('');
    const local = {};
    if (!normalizeMobile(f.mobile)) local.mobile = [t('badPhone')];
    if (!isValidEmail(f.email)) local.email = [t('badEmail')];
    if (!isValidHrms(f.hrms_id)) local.hrms_id = [HRMS_MESSAGE];
    if (f.password !== f.password_confirmation) local.password_confirmation = [t('mismatch')];
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }
    setBusy(true);
    try {
      await register(f);
      // Signup does not sign in: send them to the login page (email pre-filled) to sign in.
      navigate('/login', { replace: true, state: { flash: t('created'), email: f.email.trim() } });
    } catch (err) {
      setErrors(err.errors || {});
      setMessage(err.errors ? '' : err.message);
      setBusy(false);
    }
  };

  const err = (k) => errors[k]?.[0];

  return (
    <AuthShell>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-2xl font-bold text-ink">{t('title')}</h2>
          <p className="mt-1 text-sm text-slate-500">{t('sub')}</p>
        </div>
        <LangToggle lang={lang} setLang={setLang} />
      </div>

      {cfg.loaded && !cfg.signup ? (
        <div className="mt-8 rounded-lg border border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-800">
          <p className="font-semibold">{t('off')}</p>
          <p className="mt-1">{t('offHint')}</p>
          <Link to="/login" className="mt-3 inline-block font-semibold underline">{t('login')}</Link>
        </div>
      ) : (
        <>
          {message && (
            <div className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{message}</div>
          )}

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            <fieldset>
              <legend className="mb-1.5 block text-sm font-semibold text-ink">{t('iAm')}</legend>
              <div className="grid grid-cols-2 gap-2">
                {['employee', 'officer'].map((k) => (
                  <label key={k} className={`flex cursor-pointer items-center justify-center rounded-lg border px-3 py-2.5 text-sm font-semibold transition ${f.account_type === k ? 'border-rail bg-rail text-white' : 'border-edge bg-white text-rail hover:bg-canvas'}`}>
                    <input type="radio" name="account_type" value={k} checked={f.account_type === k} onChange={set('account_type')} className="sr-only" />
                    {t(k)}
                  </label>
                ))}
              </div>
            </fieldset>
            <Field id="name" label={t('name')} icon={<UserIcon />} error={err('name')}>
              <input id="name" name="name" required autoFocus autoComplete="name" maxLength={120} value={f.name} onChange={set('name')} className={inputCls} />
            </Field>
            <Field id="email" label={t('email')} icon={<MailIcon />} error={err('email')}>
              <input id="email" name="email" type="email" required autoComplete="email" value={f.email} onChange={set('email')} placeholder="name@example.com" className={inputCls} />
            </Field>
            <Field id="mobile" label={t('mobile')} icon={<PhoneIcon />} error={err('mobile')}>
              <input id="mobile" name="mobile" type="tel" required autoComplete="tel" maxLength={20} value={f.mobile} onChange={set('mobile')} placeholder="98765 43210" className={inputCls} />
            </Field>
            <Field id="hrms_id" label={t('hrms')} icon={<UserIcon />} error={err('hrms_id')}>
              <input id="hrms_id" name="hrms_id" required autoComplete="off" maxLength={6} value={f.hrms_id} placeholder="6 letters / digits"
                onChange={(e) => setF((s) => ({ ...s, hrms_id: e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() }))} className={`${inputCls} mono`} />
            </Field>
            <p className="-mt-2 text-xs text-slate-400">{t('hrmsHint')}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="password" label={t('pw')} icon={<LockIcon />} error={err('password')}>
                <input id="password" name="password" required minLength={8} maxLength={72} autoComplete="new-password" type={show ? 'text' : 'password'}
                  value={f.password} onChange={set('password')} placeholder="••••••••" className={inputCls} />
                <EyeToggle shown={show} onClick={() => setShow(!show)} label={show ? 'Hide password' : 'Show password'} />
              </Field>
              <Field id="password_confirmation" label={t('confirm')} icon={<LockIcon />} error={err('password_confirmation')}>
                <input id="password_confirmation" name="password_confirmation" required maxLength={72} autoComplete="new-password" type={show ? 'text' : 'password'}
                  value={f.password_confirmation} onChange={set('password_confirmation')} placeholder="••••••••" className={inputCls} />
              </Field>
            </div>
            <p className="-mt-2 text-xs text-slate-400">{t('pwHint')}</p>

            <button type="submit" disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-rail px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-ink focus:outline-none focus:ring-2 focus:ring-rail/40 focus:ring-offset-2 disabled:opacity-60">
              {busy ? '…' : t('submit')}
            </button>
          </form>

          <p className="mt-4 rounded-lg bg-canvas px-3 py-2.5 text-xs text-rail">{t(f.account_type === 'officer' ? 'nextOfficer' : 'next')}</p>

          <div className="mt-5 border-t border-edge pt-4 text-center text-sm text-slate-500">
            {t('have')}{' '}
            <Link to="/login" className="font-semibold text-rail underline-offset-2 hover:underline">{t('login')}</Link>
          </div>
        </>
      )}
    </AuthShell>
  );
}

// Strict contact / identity validation. Keep in sync with backend/src/utils/http.js (the server checks everything again).

/** Indian mobile number as 10 digits (6-9 first), or null. Spaces, dashes, brackets and a +91 / 91 / 0 prefix are accepted. */
export const normalizeMobile = (v) => {
  let d = String(v ?? '').replace(/[\s\-()]/g, '');
  if (!/^\+?[0-9]+$/.test(d)) return null;
  d = d.replace(/^\+/, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9][0-9]{9}$/.test(d) && !/^(\d)\1{9}$/.test(d) ? d : null;
};
export const MOBILE_MESSAGE = 'Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9.';

const EMAIL_RE = /^[A-Za-z0-9]+(?:[._%+-][A-Za-z0-9]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
export const isValidEmail = (v) => {
  const s = String(v ?? '').trim();
  return s.length <= 254 && s.split('@')[0].length <= 64 && EMAIL_RE.test(s);
};
export const EMAIL_MESSAGE = 'Enter a valid email address (for example name@example.com).';

export const isValidHrms = (v) => /^[A-Z0-9]{6}$/.test(String(v ?? '').toUpperCase()) && !/^(.)\1{5}$/.test(String(v ?? '').toUpperCase());
export const HRMS_MESSAGE = 'The HRMS ID must be exactly 6 letters or digits (not one character repeated).';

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

// Aadhaar: 12 digits (spaces allowed), the first 2-9, a valid Verhoeff check digit, not one digit repeated.
const V_D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const V_P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export const isValidAadhaar = (v) => {
  const n = String(v ?? '').replace(/\s/g, '');
  if (!/^[2-9][0-9]{11}$/.test(n) || /^(\d)\1{11}$/.test(n)) return false;
  let c = 0;
  [...n].reverse().forEach((ch, i) => { c = V_D[c][V_P[i % 8][Number(ch)]]; });
  return c === 0;
};
export const AADHAAR_MESSAGE = 'This Aadhaar number is not valid. Check all 12 digits: it cannot start with 0 or 1, and made-up numbers such as 1234 5678 9012 are refused.';

/** Types / pastes of an Aadhaar number come out as "2345 6789 0124": digits only, at most 12, in groups of four. */
export const formatAadhaar = (v) => String(v ?? '').replace(/\D/g, '').slice(0, 12).replace(/(\d{4})(?=\d)/g, '$1 ');

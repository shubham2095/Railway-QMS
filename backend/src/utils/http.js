import { z } from 'zod';

export class HttpError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

/** Business-rule violation -> HTTP 422 with the message attached to a field. */
export class DomainError extends HttpError {
  constructor(message, field = 'general') {
    super(422, message, { [field]: [message] });
  }
}

export const abort = (status, message) => {
  throw new HttpError(status, message);
};
export const abortUnless = (cond, status = 403, message = 'This action is unauthorized.') => {
  if (!cond) throw new HttpError(status, message);
};

/** Validate with a zod schema; throws a 422 with Laravel-style `errors` on failure. */
export function validate(schema, data) {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  const errors = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || 'general';
    (errors[key] ??= []).push(issue.message);
  }
  const first = Object.values(errors)[0][0];
  throw new HttpError(422, first, errors);
}

// ---------- zod building blocks ----------
const blankToUndef = (v) => (v === '' || v === null ? undefined : v);

export const reqStr = (label, max = 255) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim() : v),
    z
      .string({ error: `The ${label} field is required.` })
      .min(1, `The ${label} field is required.`)
      .max(max, `The ${label} must not be greater than ${max} characters.`),
  );

/**
 * Strict contact / identity validators. Keep in sync with frontend/src/lib/validators.js.
 */

/** Indian mobile number: 10 digits starting 6-9; spaces, dashes and brackets and a +91 / 91 / 0 prefix are accepted and dropped. */
export const normalizeMobile = (v) => {
  let d = String(v ?? '').replace(/[\s\-()]/g, '');
  if (!/^\+?[0-9]+$/.test(d)) return null;
  d = d.replace(/^\+/, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9][0-9]{9}$/.test(d) && !/^(\d)\1{9}$/.test(d) ? d : null;
};
export const MOBILE_MESSAGE = 'Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9.';
export const phoneField = (label = 'phone number') =>
  reqStr(label, 25).transform((v, ctx) => {
    const m = normalizeMobile(v);
    if (!m) ctx.addIssue({ code: 'custom', message: MOBILE_MESSAGE });
    return m ?? v;
  });
/** Optional mobile (blank allowed), strict when given. */
export const optPhoneField = () =>
  z.preprocess(
    (v) => (typeof v === 'string' ? blankToUndef(v.trim()) : blankToUndef(v)),
    z.string().max(25).transform((v, ctx) => {
      const m = normalizeMobile(v);
      if (!m) ctx.addIssue({ code: 'custom', message: MOBILE_MESSAGE });
      return m ?? v;
    }).optional(),
  );

/** E-mail: a real address - letters / digits with single . _ % + - separators in the name, a dotted domain, a letters-only ending (2+). Stored in lower case. */
const EMAIL_RE = /^[A-Za-z0-9]+(?:[._%+-][A-Za-z0-9]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
export const isValidEmail = (v) => typeof v === 'string' && v.length <= 254 && v.split('@')[0].length <= 64 && EMAIL_RE.test(v);
export const EMAIL_MESSAGE = 'Enter a valid email address (for example name@example.com).';
export const emailField = () =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
    z.string({ error: 'The email field is required.' }).min(1, 'The email field is required.').refine(isValidEmail, EMAIL_MESSAGE),
  );

/** Aadhaar number: 12 digits (spaces allowed), the first 2-9, a valid Verhoeff check digit, not one digit repeated. Keep in sync with the frontend. */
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
export const aadhaarField = () =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.replace(/\s/g, '') : v),
    z.string({ error: 'The Aadhaar number field is required.' }).min(1, 'The Aadhaar number field is required.').refine(isValidAadhaar, AADHAAR_MESSAGE),
  );

/** HRMS ID: exactly 6 letters / digits (stored in capitals), not one character repeated. */
export const HRMS_MESSAGE = 'The HRMS ID must be exactly 6 letters or digits (no spaces or symbols).';
export const isValidHrms = (v) => typeof v === 'string' && /^[A-Z0-9]{6}$/.test(v) && !/^(.)\1{5}$/.test(v);
export const hrmsIdField = () =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
    z.string({ error: 'The HRMS ID field is required.' }).min(1, 'The HRMS ID field is required.').refine(isValidHrms, HRMS_MESSAGE),
  );

export const optStr = (label, max = 255) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? blankToUndef(v.trim()) : blankToUndef(v)),
    z.string({ error: `The ${label} must be a string.` }).max(max, `The ${label} must not be greater than ${max} characters.`).optional(),
  );

export const optInt = (label, { min, max } = {}) =>
  z.preprocess(
    blankToUndef,
    z.coerce
      .number({ error: `The ${label} must be an integer.` })
      .int(`The ${label} must be an integer.`)
      .min(min ?? -Infinity, `The ${label} must be at least ${min}.`)
      .max(max ?? Infinity, `The ${label} must not be greater than ${max}.`)
      .optional(),
  );

export const optNum = (label, { min } = {}) =>
  z.preprocess(
    blankToUndef,
    z.coerce.number({ error: `The ${label} must be a number.` }).min(min ?? -Infinity, `The ${label} must be at least ${min}.`).optional(),
  );

const isRealDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const optDate = (label) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? blankToUndef(v.trim().slice(0, 10)) : blankToUndef(v)),
    z.string().refine(isRealDate, `The ${label} is not a valid date.`).optional(),
  );
export const reqDate = (label) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().slice(0, 10) : v),
    z.string({ error: `The ${label} field is required.` }).refine(isRealDate, `The ${label} is not a valid date.`),
  );

/** checkbox-ish boolean: true / 'true' / '1' / 1 / 'on'; missing => false */
export const bool = z.preprocess(
  (v) => v === true || v === 'true' || v === '1' || v === 1 || v === 'on',
  z.boolean(),
);

export const reqEnum = (label, values) =>
  z.enum(values, { error: `The selected ${label} is invalid.` });

export const idParam = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'Not found.');
  return n;
};

// ---------- pagination ----------
export function pageParams(req, perPage) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  return { page, perPage, offset: (page - 1) * perPage };
}

export const pageMeta = (page, perPage, total) => ({
  page,
  per_page: perPage,
  total,
  last_page: Math.max(1, Math.ceil(total / perPage)),
});

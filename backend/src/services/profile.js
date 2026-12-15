/**
 * What makes an employee profile "complete".
 *
 * This is the single place that decides it. It drives:
 *   - the first-login gate (employees must finish their profile before using the app),
 *   - the "can apply for a quarter" check, and
 *   - the eligibility engine's profile_complete check.
 * To add or remove a required profile field, change REQUIRED_PROFILE_FIELDS (and the matching
 * validation in routes/profile.js + the form in frontend/src/pages/ProfileEdit.jsx).
 */
export const REQUIRED_PROFILE_FIELDS = {
  hrms_id: 'HRMS ID',
  father_name: "Father's name",
  date_of_birth: 'Date of birth',
  address_type: 'Current residence',
  current_address: 'Current address',
  designation: 'Designation',
  department: 'Department',
  station: 'Station',
  category: 'Category',
  service_type: 'Service type',
  grade_pay: 'Grade pay',
  pay_level: 'Pay level',
  date_of_appointment: 'Date of appointment',
  date_of_joining: 'Date of joining in current pay',
};

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== '';

/** Labels of the required fields that are still empty (all of them when there is no profile yet). */
export const missingProfileFields = (profile) => {
  const missing = Object.entries(REQUIRED_PROFILE_FIELDS)
    .filter(([key]) => !profile || !filled(profile[key]))
    .map(([, label]) => label);
  // SC/ST and Handicap / Divyangjan employees must upload their category certificate (General needs none); everyone uploads a service certificate
  if (profile && filled(profile.category) && profile.category !== 'GENERAL' && !filled(profile.category_certificate_id)) missing.push('Category certificate');
  if (!profile || !filled(profile.service_certificate_id)) missing.push('Service certificate');
  if (!profile || !filled(profile.payslip_id)) missing.push('Payslip');
  return missing;
};

/** SQL condition: every required field of the profile aliased `alias` is filled in (used by the clerk's queue). */
export const completeProfileSql = (alias = 'p') =>
  Object.keys(REQUIRED_PROFILE_FIELDS)
    .map((k) => `(${alias}.${k} IS NOT NULL AND TRIM(CAST(${alias}.${k} AS CHAR)) <> '')`)
    .concat(`(${alias}.category = 'GENERAL' OR ${alias}.category_certificate_id IS NOT NULL)`, `${alias}.service_certificate_id IS NOT NULL`, `${alias}.payslip_id IS NOT NULL`)
    .join(' AND ');

/**
 * Living in a private house: an owner cannot apply for a government quarter, a tenant (rented) can.
 * Returns the reason when the person may not apply, else null.
 */
export const OWN_HOUSE_MESSAGE = 'You live in a house you own, so you cannot apply for a government quarter. Only employees living in rented private accommodation (or a government quarter) can apply.';
export const privateOwnershipBlock = (residence, ownership) => {
  if (residence !== 'private') return null;
  if (ownership === 'own') return OWN_HOUSE_MESSAGE;
  if (ownership !== 'rented') return 'Please update your profile: say whether the private house you live in is your own or rented.';
  return null;
};

export const VERIFICATION_STATUSES = ['pending', 'verified', 'changes_requested'];

export const isProfileComplete = (profile) => missingProfileFields(profile).length === 0;

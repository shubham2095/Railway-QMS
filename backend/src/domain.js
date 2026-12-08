// Domain enums (ported from Laravel app/Enums/*).
import { titleCase } from './utils/helpers.js';

export const QUARTER_TYPES = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
export const quarterTypeLabel = (t) => `Type-${t}`;

/**
 * Entitlement by grade pay (Railway Board Master Circular No. 49, RBE 135/2019, para 2.1; staff, not gazetted officers):
 *   grade pay up to 1800 -> Type I, above 1800 up to 2400 -> Type II, above 2400 up to 4200 -> Type III, above 4200 -> Type IV.
 * An employee may apply for the entitled type or any lower one, never a higher one. Keep in sync with frontend/src/lib/constants.js.
 */
export const maxQuarterTypeForGradePay = (gradePay) => {
  const gp = Number(gradePay);
  if (gp <= 1800) return 'I';
  if (gp <= 2400) return 'II';
  if (gp <= 4200) return 'III';
  return 'IV';
};
export const entitledQuarterTypes = (gradePay) => QUARTER_TYPES.slice(0, QUARTER_TYPES.indexOf(maxQuarterTypeForGradePay(gradePay)) + 1);

export const QUARTER_STATUSES = [
  'vacant', 'occupied', 'reserved', 'under_maintenance', 'allotted', 'vacation_pending', 'retired_occupancy',
];

export const APPLICATION_STATUSES = [
  'submitted', 'verified', 'waitlisted', 'forwarded', 'approved', 'rejected', 'allotted', 'withdrawn',
];

// Three categories: SC/ST and Handicap / Divyangjan (disability) both need a category certificate.
export const CATEGORIES = { GENERAL: 'General', SC_ST: 'SC/ST', VIKLANG: 'Handicap / Divyangjan' };
// ---- drop-down lists of the employee profile ----
// Department -> designation -> grade pay / pay level / safety come from the Delhi Division designation master
// (database/data/designations.json, see services/designations.js). The stations and residence types are fixed here.
export const STATIONS = [
  'New Delhi (NDLS)', 'Old Delhi (DLI)', 'Delhi Sarai Rohilla (DEE)', 'Delhi Kishanganj (DKZ)', 'Delhi Cantt (DEC)',
  'Hazrat Nizamuddin (NZM)', 'Anand Vihar Terminal (ANVT)', 'Tilak Bridge (TKJ)', 'Sabzi Mandi (SZM)', 'Shakurbasti (SSB)',
  'Delhi Shahdara (DSA)', 'Ghaziabad (GZB)', 'Faridabad (FDB)', 'Palwal (PWL)', 'Sonipat (SNP)', 'Panipat (PNP)',
];
// Where the employee lives now. Govt. Quarter asks for colony, quarter number and type; the others for a typed address.
export const ADDRESS_TYPES = { private: 'Private', govt_quarter: 'Govt. Quarter', govt_quarter_outside_delhi: 'Govt. Quarter Outside Delhi' };
export const SERVICE_TYPES = { essential: 'Essential Service', non_essential: 'Non-Essential Service' };

export const ALLOTMENT_STATUSES = ['offered', 'accepted', 'rejected', 'possession_taken', 'vacated'];
export const VACATION_TRIGGERS = ['transfer', 'retirement', 'resignation', 'death', 'voluntary'];

export const CLEARANCE_STEPS = {
  clerk_inspection: { label: 'Quarter Inspection', role: 'super_admin' },
  electrical: { label: 'Electrical Clearance', role: 'electrical_dept' },
  water: { label: 'Water Clearance', role: 'water_dept' },
  accounts: { label: 'Accounts Clearance', role: 'accounts_dept' },
  estate_officer: { label: 'Estate Officer Approval', role: 'estate_officer' },
};
export const stepLabel = (s) => CLEARANCE_STEPS[s]?.label ?? titleCase(s);

export const CERTIFICATE_TYPES = {
  allotment_order: 'AO',
  possession_letter: 'PL',
  occupancy_certificate: 'OC',
  vacation_noc: 'NOC',
  no_due_certificate: 'NDC',
  electrical_clearance: 'ELC',
  water_clearance: 'WTC',
  handover_certificate: 'HOC',
};
export const certificateLabel = (t) => titleCase(t);

export const RETENTION_STATUSES = ['notice', 'retained', 'expiring', 'overstaying', 'cleared'];

// Roles
export const STAFF_ROLES = ['quarter_clerk', 'estate_officer', 'admin', 'super_admin'];
export const DEPT_ROLES = ['electrical_dept', 'water_dept', 'accounts_dept'];
export const ALL_STAFF_ROLES = [...STAFF_ROLES, ...DEPT_ROLES];

// role -> clearance step owned by that department
export const STEP_FOR_ROLE = {
  super_admin: 'clerk_inspection', // the inspection step is no longer the clerk's
  electrical_dept: 'electrical',
  water_dept: 'water',
  accounts_dept: 'accounts',
  estate_officer: 'estate_officer',
};

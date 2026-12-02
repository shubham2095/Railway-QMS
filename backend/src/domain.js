// Domain enums (ported from Laravel app/Enums/*).
import { titleCase } from './utils/helpers.js';

export const QUARTER_TYPES = ['I', 'II', 'III', 'IV', 'V', 'VI'];
export const quarterTypeLabel = (t) => `Type-${t}`;

export const QUARTER_STATUSES = [
  'vacant', 'occupied', 'reserved', 'under_maintenance', 'allotted', 'vacation_pending', 'retired_occupancy',
];

export const APPLICATION_STATUSES = [
  'submitted', 'verified', 'eligible', 'ineligible', 'waitlisted', 'forwarded', 'approved', 'rejected', 'allotted', 'withdrawn',
];

// Three categories: SC/ST and Viklang (disability) both need a category certificate.
export const CATEGORIES = { GENERAL: 'General', SC_ST: 'SC/ST', VIKLANG: 'Viklang' };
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
  clerk_inspection: { label: 'Quarter Clerk Inspection', role: 'quarter_clerk' },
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
  quarter_clerk: 'clerk_inspection',
  electrical_dept: 'electrical',
  water_dept: 'water',
  accounts_dept: 'accounts',
  estate_officer: 'estate_officer',
};

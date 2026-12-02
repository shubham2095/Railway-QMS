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

export const CATEGORIES = { SC: 'Scheduled Caste', ST: 'Scheduled Tribe', OBC: 'Other Backward Class', GENERAL: 'General' };
// 7th CPC pay levels 1-18 (the profile's pay level is chosen from this list)
export const PAY_LEVELS = Array.from({ length: 18 }, (_, i) => `Level-${i + 1}`);
// ---- drop-down lists of the employee profile (edit here to change what employees can choose) ----
// `essential` decides the service type: it is set from the designation, the employee never picks it.
export const DESIGNATIONS = [
  { name: 'Station Master', essential: true },
  { name: 'Assistant Station Master', essential: true },
  { name: 'Pointsman', essential: true },
  { name: 'Loco Pilot', essential: true },
  { name: 'Assistant Loco Pilot', essential: true },
  { name: 'Shunter', essential: true },
  { name: 'Guard', essential: true },
  { name: 'Ticket Collector', essential: true },
  { name: 'Head Ticket Collector', essential: true },
  { name: 'Commercial Booking Clerk', essential: true },
  { name: 'Trackman / Gangman', essential: true },
  { name: 'Track Maintainer', essential: true },
  { name: 'Keyman', essential: true },
  { name: 'Signal Maintainer', essential: true },
  { name: 'Signal Inspector', essential: true },
  { name: 'Technician (Fitter)', essential: true },
  { name: 'Technician (Electrician)', essential: true },
  { name: 'Wireman', essential: true },
  { name: 'Electrical Chargeman', essential: true },
  { name: 'Electrical Foreman', essential: true },
  { name: 'Switch Board Attendant', essential: true },
  { name: 'Carriage & Wagon Inspector', essential: true },
  { name: 'Train Examiner', essential: true },
  { name: 'Khalasi / Helper (Technical)', essential: true },
  { name: 'Cleaner / Sweeper', essential: true },
  { name: 'Junior Engineer', essential: false },
  { name: 'Senior Section Engineer', essential: false },
  { name: 'Office Superintendent', essential: false },
  { name: 'Senior Clerk', essential: false },
  { name: 'Junior Clerk', essential: false },
  { name: 'Accounts Clerk', essential: false },
  { name: 'Stenographer', essential: false },
  { name: 'Store Keeper', essential: false },
  { name: 'Welfare Inspector', essential: false },
  { name: 'Staff Nurse', essential: false },
  { name: 'Pharmacist', essential: false },
  { name: 'Office Peon', essential: false },
];
export const DEPARTMENTS = [
  'Operating', 'Commercial', 'Mechanical', 'Electrical', 'Engineering', 'Signal & Telecommunication', 'Stores',
  'Accounts', 'Personnel', 'Medical', 'RPF / Security', 'Safety', 'Vigilance', 'General Administration',
];
export const STATIONS = [
  'New Delhi (NDLS)', 'Old Delhi (DLI)', 'Delhi Sarai Rohilla (DEE)', 'Delhi Kishanganj (DKZ)', 'Delhi Cantt (DEC)',
  'Hazrat Nizamuddin (NZM)', 'Anand Vihar Terminal (ANVT)', 'Tilak Bridge (TKJ)', 'Sabzi Mandi (SZM)', 'Shakurbasti (SSB)',
  'Delhi Shahdara (DSA)', 'Ghaziabad (GZB)', 'Faridabad (FDB)', 'Palwal (PWL)', 'Sonipat (SNP)', 'Panipat (PNP)',
];
export const GRADE_PAYS = [1800, 1900, 2000, 2400, 2800, 4200, 4600, 4800, 5400, 5700, 6600, 7600, 8700, 8900, 10000];
// Where the employee lives now. Govt. Quarter asks for colony, quarter number and type; the others for a typed address.
export const ADDRESS_TYPES = { private: 'Private', govt_quarter: 'Govt. Quarter', govt_quarter_outside_delhi: 'Govt. Quarter Outside Delhi' };
/** essential / non_essential for a designation (null when it is not one of DESIGNATIONS). */
export const serviceTypeFor = (designation) => {
  const d = DESIGNATIONS.find((x) => x.name === designation);
  return d ? (d.essential ? 'essential' : 'non_essential') : null;
};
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

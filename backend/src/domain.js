// Domain enums (ported from Laravel app/Enums/*).
import { titleCase } from './utils/helpers.js';

// 'IV-S' is Type-IV Special
export const QUARTER_TYPES = ['I', 'II', 'III', 'IV', 'IV-S', 'V', 'VI', 'VII'];
export const typeName = (t) => (t === 'IV-S' ? 'IV Special' : t);
export const quarterTypeLabel = (t) => `Type-${typeName(t)}`;

/**
 * Entitlement by grade pay (Railway Board Master Circular No. 49, RBE 135/2019, para 2.1; staff, not gazetted officers):
 *   grade pay up to 1800 -> Type I, above 1800 up to 2400 -> Type II, above 2400 up to 4200 -> Type III, above 4200 -> Type IV.
 * An employee may apply for the entitled type or any lower one, never a higher one. Keep in sync with frontend/src/lib/constants.js.
 */
export const maxQuarterTypeForGradePay = (gradePay) => {
  const gp = Number(gradePay);
  if (gp <= 2400) return 'II';
  if (gp <= 4200) return 'III';
  return 'IV';
};
export const entitledQuarterTypes = (gradePay) => {
  const max = maxQuarterTypeForGradePay(gradePay);
  const types = QUARTER_TYPES.slice(0, QUARTER_TYPES.indexOf(max) + 1);
  return max === 'IV' ? [...types, 'IV-S'] : types; // above grade pay 4200: Type-IV or Type-IV Special
};

/**
 * Moving between quarter types: someone living in a government quarter of one type may apply only for the type just below
 * or just above it (a Type-II resident: Type-I or Type-III), never for the type they already live in. Not living in a
 * government quarter = no restriction here (the grade-pay entitlement still applies). Keep in sync with frontend/src/lib/constants.js.
 */
export const allowedFromCurrentType = (current) => {
  const i = QUARTER_TYPES.indexOf(current);
  return i < 0 ? null : [QUARTER_TYPES[i - 1], QUARTER_TYPES[i + 1]].filter(Boolean);
};
export const quarterMoveMessage = (current, wanted, entitled = null) => {
  const allowed = allowedFromCurrentType(current);
  if (!allowed || allowed.includes(wanted)) return null;
  // only the types the applicant may apply for at all (grade pay / entitlement) are named
  const offered = entitled ? allowed.filter((t) => entitled.includes(t)) : allowed;
  if (offered.length === 0) return `You live in a ${quarterTypeLabel(current)} quarter and there is no other quarter type you can move to with your entitlement.`;
  const names = offered.map(quarterTypeLabel).join(' or ');
  return wanted === current
    ? `You already live in a ${quarterTypeLabel(current)} quarter, so you cannot apply for the same type. You can apply only for ${names}.`
    : `You live in a ${quarterTypeLabel(current)} quarter, so you can apply only for ${names}; ${quarterTypeLabel(wanted)} is not allowed.`;
};

/**
 * Gazetted officers (Master Circular 49, para 2.1): grade pay below 6600 -> Type-IV, 6600 -> Type-IV Special, above 6600 -> Type-V.
 * An officer may apply for the entitled type or a lower one. Keep in sync with frontend/src/lib/constants.js.
 */
export const maxOfficerQuarterType = (gradePay) => { const gp = Number(gradePay); return gp > 6600 ? 'V' : gp === 6600 ? 'IV-S' : 'IV'; };
export const officerEntitledTypes = (gradePay) => QUARTER_TYPES.slice(0, QUARTER_TYPES.indexOf(maxOfficerQuarterType(gradePay)) + 1);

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
  'Delhi Shahdara (DSA)',
];
// Where the employee lives now. Govt. Quarter asks for colony, quarter number and type; the others for a typed address.
export const ADDRESS_TYPES = { private: 'Private', govt_quarter: 'Govt. Quarter', govt_quarter_outside_delhi: 'Govt. Quarter Outside Delhi' };
export const SERVICE_TYPES = { essential: 'Essential Service', non_essential: 'Non-Essential Service' };

// 'accepted' means allotted (the quarter is given directly, nobody has to accept it) and waiting for possession; 'offered' / 'rejected' only exist on old records
// The Possession Slip: who issued the allotment letter, and where the request stands
// who handed the keys of the quarter to the employee (recorded by the SSE/Estate before the possession slip is signed)
export const KEY_SOURCES = { quarter_section: 'Handed over from the quarter section', iow_office: 'Handed over from the IOW office' };
export const LETTER_ISSUERS = { dahc: 'DAHC (Delhi Area Allotment Committee)', div: 'Divisional office', med: 'Medical', hq: 'HQ office', rpf: 'RPF' };
export const POSSESSION_STATUSES = ['submitted', 'approved', 'rejected', 'signed'];
export const POSSESSION_STATUS_LABELS = { submitted: 'Awaiting SSE/Estate', approved: 'Approved - to be signed', rejected: 'Rejected', signed: 'Signed' };

export const ALLOTMENT_STATUSES = ['accepted', 'possession_taken', 'vacated', 'offered', 'rejected'];
// The officer form (Application for Allotment of Residential Accommodation, Delhi Area - OFFICERS ONLY), item 10.
export const OFFICER_ACCOMMODATION = {
  transit: 'Transit (Sr./Jr. Scale officers)',
  regular: 'Regular',
  type_iv: 'Type IV',
  type_iv_spl: 'Type IV Special',
  type_v_above: 'Type V, Type VI and above',
};
/** Quarter type an officer registers for: fixed for Type IV / IV Special, otherwise the entitlement the officer writes in (this list). */
export const OFFICER_ENTITLED_TYPES = { transit: ['III', 'IV', 'IV-S', 'V', 'VI', 'VII'], regular: ['III', 'IV', 'IV-S', 'V', 'VI', 'VII'], type_v_above: ['V', 'VI', 'VII'] };
export const officerQuarterType = (accommodationType, entitledType) =>
  accommodationType === 'type_iv' ? 'IV' : accommodationType === 'type_iv_spl' ? 'IV-S' : (OFFICER_ENTITLED_TYPES[accommodationType]?.includes(entitledType) ? entitledType : null);

// Colonies that stay in the quarter master (people live there) but are not offered as a choice on the application form.
export const NOT_OFFERED_COLONIES = ['Sewa Nagar', 'Pragati Maidan', 'Mayur Vihar', 'Baroda House Compound'];
export const isOfferedColony = (name) => !NOT_OFFERED_COLONIES.some((n) => n.toLowerCase() === String(name ?? '').trim().toLowerCase());

// The reasons on the Quarter Vacation Form; "resignation" and "voluntary" only exist on older requests.
export const VACATION_TRIGGERS = ['retirement', 'transfer', 'death', 'eviction'];
export const LEGACY_VACATION_TRIGGERS = ['resignation', 'voluntary'];
export const VACATION_TRIGGER_LABELS = { retirement: 'Retirement', transfer: 'Transfer', death: 'Death', eviction: 'Eviction / Court case', resignation: 'Resignation', voluntary: 'Voluntary' };

// The Inventory Form (list of fittings and fixtures) filled in when the quarter is inspected, in the order of the printed form.
export const INVENTORY_ITEMS = [
  'FAN', 'REGULATOR', 'SHADE', 'HOLDER', 'BULBS', 'SWITCHES', 'TUBELIGHT', 'MS BOARD', '3 PIN SOCKET', 'CALL BELLS', 'PUSH BUTTON',
  'GEYSER', 'EXHAUST FAN', 'WATER TAP', 'WASH BASIN', 'LOOKING MIRROR', 'SOAP', 'ALUMINIUM HANGER', 'TOWEL ROD', 'TIE HANGER',
  '3 PAGED HANGER', 'SHOWER', 'FLUSH', 'INDIAN', 'EUROPEAN', 'WOODEN', 'TOWEL', 'SYNTAX WATER TANK', 'SINK', 'CFL', 'OTHERS',
];
export const INVENTORY_CONDITIONS = ['good', 'damaged', 'missing'];

// The vacation procedure: the employee submits the form -> SSE/Works (inspection + Inventory Form) -> SSE/Power (final meter reading + bill)
// -> the employee hands the keys in at the Quarter Section -> SSE/Estate (super admin level) signs the form and receives the keys.
export const CLEARANCE_STEPS = {
  works: { label: 'SSE/Works - Quarter Inspection', role: 'sse_works' },
  power: { label: 'SSE/Power - Meter Reading & Bill', role: 'sse_power' },
  estate: { label: 'SSE/Estate - Sign Form & Receive Keys', role: 'sse_estate' },
};
// labels of the steps of the older, five-level chain (kept for requests that were already cleared that way)
const OLD_STEP_LABELS = { clerk_inspection: 'Quarter Inspection', electrical: 'Electrical Clearance', water: 'Water Clearance', accounts: 'Accounts Clearance', estate_officer: 'Estate Officer Approval' };
export const stepLabel = (s) => CLEARANCE_STEPS[s]?.label ?? OLD_STEP_LABELS[s] ?? titleCase(s);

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
export const STAFF_ROLES = ['quarter_clerk', 'sse_estate', 'super_admin'];
export const DEPT_ROLES = ['sse_works', 'sse_power'];
export const ALL_STAFF_ROLES = [...STAFF_ROLES, ...DEPT_ROLES];

// role -> clearance step owned by that department
export const STEP_FOR_ROLE = {
  sse_works: 'works',
  sse_power: 'power',
  sse_estate: 'estate',
};

/**
 * The four kinds of request of the Multi-level Allotment Module (an employee picks one before the location).
 * Option 1 is counted in the Popular request line automatically. Keep in sync with frontend/src/lib/constants.js.
 */
export const REQUEST_CATEGORIES = ['popular', 'unpopular', 'change', 'alternate'];
export const REQUEST_CATEGORY_LABELS = { popular: 'Popular', unpopular: 'Unpopular', change: 'Change (same type)', alternate: 'Alternate accommodation' };

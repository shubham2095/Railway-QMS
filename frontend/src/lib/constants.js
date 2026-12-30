// Domain enums shared with the backend (src/domain.js).
// 'IV-S' is Type-IV Special
export const QUARTER_TYPES = ['I', 'II', 'III', 'IV', 'IV-S', 'V', 'VI', 'VII'];
export const quarterTypeLabel = (t) => `Type-${t === 'IV-S' ? 'IV Special' : t}`;
// Living in a government quarter: only the type just below or above it (never the same). Keep in sync with backend/src/domain.js.
export const allowedFromCurrentType = (current) => {
  const i = QUARTER_TYPES.indexOf(current);
  return i < 0 ? null : [QUARTER_TYPES[i - 1], QUARTER_TYPES[i + 1]].filter(Boolean);
};
// Pay matrix: the pay levels that go with a grade pay. Keep in sync with backend/src/services/payMatrix.js.
export const GRADE_PAY_LEVELS = { 1800: ['Level-1'], 1900: ['Level-2'], 2000: ['Level-3'], 2400: ['Level-4'], 2800: ['Level-5'], 4200: ['Level-6'], 4600: ['Level-7'], 4800: ['Level-8'], 5400: ['Level-9', 'Level-10'], 6600: ['Level-11'], 7600: ['Level-12'], 8700: ['Level-13'], 8900: ['Level-13A'], 10000: ['Level-14'] };
// Gazetted officers: below 6600 Type-IV, 6600 Type-IV Special, above 6600 Type-V (or a lower type). Keep in sync with backend/src/domain.js.
export const maxOfficerQuarterType = (gp) => (Number(gp) > 6600 ? 'V' : Number(gp) === 6600 ? 'IV-S' : 'IV');
export const officerEntitledTypes = (gp) => QUARTER_TYPES.slice(0, QUARTER_TYPES.indexOf(maxOfficerQuarterType(gp)) + 1);
// Entitlement by grade pay (Railway Board Master Circular 49, para 2.1): the entitled type or any lower one. Keep in sync with backend/src/domain.js.
export const entitledQuarterTypes = (gradePay) => {
  const gp = Number(gradePay);
  const max = gp <= 2400 ? 'II' : gp <= 4200 ? 'III' : 'IV';
  const types = QUARTER_TYPES.slice(0, QUARTER_TYPES.indexOf(max) + 1);
  return max === 'IV' ? [...types, 'IV-S'] : types; // above grade pay 4200: Type-IV or Type-IV Special
};

export const QUARTER_STATUSES = ['vacant', 'occupied', 'reserved', 'under_maintenance', 'allotted', 'vacation_pending', 'retired_occupancy'];

// The officer form (Application for Allotment of Residential Accommodation, Delhi Area - officers only), item 10
export const OFFICER_ACCOMMODATION = { transit: 'Transit (Sr./Jr. Scale officers)', regular: 'Regular', type_iv: 'Type IV', type_iv_spl: 'Type IV Special', type_v_above: 'Type V, Type VI and above' };

export const CATEGORIES = { GENERAL: 'General', SC_ST: 'SC/ST', VIKLANG: 'Handicap / Divyangjan' };
export const SERVICE_TYPES = { essential: 'Essential Service', non_essential: 'Non-Essential Service' };

export const ALLOTMENT_STATUSES = ['accepted', 'possession_taken', 'vacated', 'offered', 'rejected'];
// The reasons on the Quarter Vacation Form (older requests may also say resignation / voluntary)
export const VACATION_TRIGGERS = ['retirement', 'transfer', 'death', 'eviction'];
export const VACATION_TRIGGER_LABELS = { retirement: 'Retirement', transfer: 'Transfer', death: 'Death', eviction: 'Eviction / Court case', resignation: 'Resignation', voluntary: 'Voluntary' };
// The Inventory Form: fittings and fixtures, in the order of the printed form
export const INVENTORY_ITEMS = [
  'FAN', 'REGULATOR', 'SHADE', 'HOLDER', 'BULBS', 'SWITCHES', 'TUBELIGHT', 'MS BOARD', '3 PIN SOCKET', 'CALL BELLS', 'PUSH BUTTON',
  'GEYSER', 'EXHAUST FAN', 'WATER TAP', 'WASH BASIN', 'LOOKING MIRROR', 'SOAP', 'ALUMINIUM HANGER', 'TOWEL ROD', 'TIE HANGER',
  '3 PAGED HANGER', 'SHOWER', 'FLUSH', 'INDIAN', 'EUROPEAN', 'WOODEN', 'TOWEL', 'SYNTAX WATER TANK', 'SINK', 'CFL', 'OTHERS',
];
export const INVENTORY_CONDITIONS = { good: 'Good', damaged: 'Damaged', missing: 'Missing' };

export const CERTIFICATE_LABELS = {
  allotment_order: 'Allotment Order',
  possession_letter: 'Possession Letter',
  occupancy_certificate: 'Occupancy Certificate',
  vacation_noc: 'Vacation NOC',
  no_due_certificate: 'No Due Certificate',
  electrical_clearance: 'Electrical Clearance',
  water_clearance: 'Water Clearance',
  handover_certificate: 'Handover Certificate',
};

export const DOC_CATEGORIES = {
  service_certificate: 'Service Certificate',
  identity_card: 'Identity Card',
  category_certificate: 'Category Certificate',
  medical_certificate: 'Medical Certificate',
  supporting_document: 'Other Supporting Document',
};

export const STATUS_TONES = {
  quarter: {
    vacant: 'bg-emerald-500', occupied: 'bg-sky-500', allotted: 'bg-indigo-400', reserved: 'bg-amber-400',
    under_maintenance: 'bg-slate-400', vacation_pending: 'bg-orange-400', retired_occupancy: 'bg-rose-400',
  },
};

export const STAFF_ROLES = ['quarter_clerk', 'sse_estate', 'super_admin'];

// the names of the roles as people say them
export const ROLE_LABELS = { employee: 'Employee', officer: 'Gazetted Employee', quarter_clerk: 'Quarter Clerk', sse_estate: 'SSE/Estate', sse_works: 'SSE/Works', sse_power: 'SSE/Power', super_admin: 'Super Admin (Sr. DEN/Estate)' };

// The four kinds of request of the Multi-level Allotment Module (keep in sync with backend/src/domain.js)
export const REQUEST_CATEGORIES = {
  popular: 'Apply for Type-I, II, III, IV (counted in Popular Request)',
  unpopular: 'Apply for Unpopular Type-I, II, III, IV',
  change: 'Apply for Change in same type (only in case of Condemnation / Medical reasons)',
  alternate: 'Apply for Alternate accommodation on administrative grounds',
};
export const REQUEST_CATEGORY_SHORT = { popular: 'Popular', unpopular: 'Unpopular', change: 'Change (same type)', alternate: 'Alternate accommodation' };

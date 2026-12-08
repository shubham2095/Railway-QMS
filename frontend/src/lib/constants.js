// Domain enums shared with the backend (src/domain.js).
export const QUARTER_TYPES = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
export const quarterTypeLabel = (t) => `Type-${t}`;
// Entitlement by grade pay (Railway Board Master Circular 49, para 2.1): the entitled type or any lower one. Keep in sync with backend/src/domain.js.
export const entitledQuarterTypes = (gradePay) => {
  const gp = Number(gradePay);
  const max = gp <= 1800 ? 'I' : gp <= 2400 ? 'II' : gp <= 4200 ? 'III' : 'IV';
  return QUARTER_TYPES.slice(0, QUARTER_TYPES.indexOf(max) + 1);
};

export const QUARTER_STATUSES = ['vacant', 'occupied', 'reserved', 'under_maintenance', 'allotted', 'vacation_pending', 'retired_occupancy'];

export const CATEGORIES = { GENERAL: 'General', SC_ST: 'SC/ST', VIKLANG: 'Handicap / Divyangjan' };
export const SERVICE_TYPES = { essential: 'Essential Service', non_essential: 'Non-Essential Service' };

export const ALLOTMENT_STATUSES = ['offered', 'accepted', 'rejected', 'possession_taken', 'vacated'];
export const VACATION_TRIGGERS = ['transfer', 'retirement', 'resignation', 'death', 'voluntary'];

export const CERTIFICATE_LABELS = {
  allotment_order: 'Allotment Order',
  possession_letter: 'Possession Letter',
  occupancy_certificate: 'Occupancy Certificate',
  vacation_noc: 'Vacation Noc',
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

export const STAFF_ROLES = ['quarter_clerk', 'estate_officer', 'admin', 'super_admin'];

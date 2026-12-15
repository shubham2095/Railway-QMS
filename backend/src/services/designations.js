import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';

/**
 * Delhi Division designation master (converted from Designation.xlsx by database/data/convert_designations.py).
 * One row per department + designation + grade pay: { department, designation, safety: 'S' | 'NS', grade_pay, pay_level }.
 *   - the form shows plain drop-downs: department, designation, grade pay, pay level, station
 *   - only the service type is automatic: S (safety category) = essential, NS = non-essential
 */
const file = path.join(config.rqms.masterData.dir, 'designations.json');
const ALL_ROWS = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];

// Departments that are not offered on the profile form. Their rows go, and with them every designation that exists only
// in those departments (a designation that is also in another department stays).
export const EXCLUDED_DEPARTMENTS = ['ACCOUNTS - ACCOUNTS', 'ACCOUNTS - TIME OFFICE', 'SECURITY - RPF', 'MEDICAL'];
const ROWS = ALL_ROWS.filter((r) => !EXCLUDED_DEPARTMENTS.includes(r.department));

export const DEPARTMENTS = [...new Set(ROWS.map((r) => r.department))].sort();

/** Every designation once: [{ name, essential }] (safety S = essential; a designation has the same safety in every department). */
export const DESIGNATIONS = [...new Map(ROWS.map((r) => [r.designation, { name: r.designation, essential: r.safety === 'S' }])).values()]
  .sort((a, b) => a.name.localeCompare(b.name));

// The full grade pay scale (Railway Board Master Circular 49): staff and gazetted officers, from 1800 up to 10000.
const SCALE = [1800, 1900, 2000, 2400, 2800, 4200, 4600, 4800, 5400, 6600, 7600, 8700, 8900, 10000];
export const GRADE_PAYS = [...new Set([...SCALE, ...ALL_ROWS.map((r) => r.grade_pay)])].sort((a, b) => a - b); // the pay scale list does not shrink with the departments
export const PAY_LEVELS = [...Array.from({ length: 13 }, (_, i) => `Level-${i + 1}`), 'Level-13A', ...Array.from({ length: 5 }, (_, i) => `Level-${i + 14}`)];

/** Service type from the designation: safety category = essential, otherwise non-essential (null for an unknown designation). */
export const serviceTypeOf = (designation) => {
  const d = DESIGNATIONS.find((x) => x.name === designation);
  return d ? (d.essential ? 'essential' : 'non_essential') : null;
};

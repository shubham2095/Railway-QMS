import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';

/**
 * Delhi Division designation master (converted from Designation.xlsx by database/data/convert_designations.py).
 * One row per department + designation + grade pay: { department, designation, safety: 'S' | 'NS', grade_pay, pay_level }.
 *   - the service type is set from safety: S (safety category) = essential, NS = non-essential
 *   - the pay level follows from the grade pay (7th CPC pay matrix of that row)
 */
const file = path.join(config.rqms.masterData.dir, 'designations.json');
const ROWS = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];

export const DEPARTMENTS = [...new Set(ROWS.map((r) => r.department))].sort();

/** [{ name, safety, essential, options: [{ grade_pay, pay_level }] }] for one department. */
export function designationsOf(department) {
  const by = new Map();
  for (const r of ROWS.filter((x) => x.department === department)) {
    if (!by.has(r.designation)) by.set(r.designation, { name: r.designation, safety: r.safety, essential: r.safety === 'S', options: [] });
    by.get(r.designation).options.push({ grade_pay: r.grade_pay, pay_level: r.pay_level });
  }
  return [...by.values()].map((d) => ({ ...d, options: d.options.sort((a, b) => a.grade_pay - b.grade_pay) }));
}

/** The master row for department + designation + grade pay (null when that combination does not exist). */
export const lookup = (department, designation, gradePay) =>
  ROWS.find((r) => r.department === department && r.designation === designation && r.grade_pay === Number(gradePay)) ?? null;

/** Everything the profile form needs: departments with their designations and grade pay options. */
export const catalog = () => DEPARTMENTS.map((name) => ({ name, designations: designationsOf(name) }));

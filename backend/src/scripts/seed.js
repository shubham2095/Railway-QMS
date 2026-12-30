import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/index.js';
import { first, insert, pool, query, transaction, update } from '../db.js';
import { fmtDate, nowStr } from '../utils/dates.js';
import { forwardApplication, runEngine, submitApplication } from '../services/applications.js';

/** insert-or-update by a "where" object (Laravel updateOrCreate). Returns the row id. */
async function upsert(table, where, data) {
  const keys = Object.keys(where);
  const existing = await first(`SELECT id FROM \`${table}\` WHERE ${keys.map((k) => `\`${k}\` <=> ?`).join(' AND ')}`, keys.map((k) => where[k]));
  if (existing) {
    await update(table, existing.id, data);
    return existing.id;
  }
  return insert(table, { ...where, ...data });
}

const ROLES = {
  employee: 'Employee',
  officer: 'Gazetted Employee',
  quarter_clerk: 'Quarter Clerk',
  sse_estate: 'SSE/Estate',
  sse_works: 'SSE/Works',
  sse_power: 'SSE/Power',
  super_admin: 'Super Administrator (Sr. DEN/Estate)',
};

// group => { slug: name }
const PERMISSIONS = {
  application: {
    'application.verify': 'Verify applications',
    'application.decide': 'Approve/reject applications',
  },
  quarter: { 'quarter.manage': 'Manage quarter master data' },
  possession: {
    'possession.review': 'Approve/reject possession slip requests, fill the charges and sign the slip',
  },
  vacation: {
    'vacation.works': 'Act on the SSE/Works step (quarter inspection and Inventory Form)',
    'vacation.power': 'Act on the SSE/Power step (final meter reading and bill)',
    'vacation.estate': 'Act on the SSE/Estate step (sign the form, receive the keys)',
  },
  reports: { 'reports.view': 'View dashboards & MIS reports' },
  admin: {
    'users.manage': 'Manage users',
    'master.manage': 'Manage master data',
    'settings.manage': 'Manage system settings',
  },
};

const ROLE_PERMISSIONS = {
  employee: [],
  officer: [], // officers apply with their own form; they decide nothing
  // The clerk checks applications; quarter master changes, retirements, possession slips and the vacation steps are not the clerk's.
  quarter_clerk: ['application.verify'],
  // SSE/Estate (the Admin of the Estate section): approves the possession slip requests and signs the slip, and signs the vacation form / receives the keys
  sse_estate: ['possession.review', 'vacation.estate', 'reports.view'],
  // SSE/Works and SSE/Power do for the vacation what the clerk does for an allotment: they check their part of it
  sse_works: ['vacation.works'],
  sse_power: ['vacation.power'],
  // The Super Admin (Sr. DEN/Estate) decides who gets a quarter (approving an application allots a quarter; there is no separate offer)
  // and also holds users & roles, quarter master changes, reports and the audit trail. The SSE/Estate's own work (possession slips,
  // the last vacation step) is not done by the Super Admin: those permissions are held by the SSE/Estate role only.
  super_admin: Object.values(PERMISSIONS).flatMap((g) => Object.keys(g)).filter((p) => !['possession.review', 'vacation.estate'].includes(p)),
};

export async function seedRolesAndPermissions() {
  const roleIds = {};
  for (const [slug, name] of Object.entries(ROLES)) roleIds[slug] = await upsert('roles', { slug }, { name });

  const permIds = {};
  for (const [group, items] of Object.entries(PERMISSIONS)) {
    for (const [slug, name] of Object.entries(items)) permIds[slug] = await upsert('permissions', { slug }, { name, group });
  }

  // One transaction: other app instances never see a half-written permission matrix while this runs.
  await transaction(async () => {
    for (const [roleSlug, permSlugs] of Object.entries(ROLE_PERMISSIONS)) {
      await query('DELETE FROM permission_role WHERE role_id = ?', [roleIds[roleSlug]]);
      for (const p of permSlugs) await query('INSERT INTO permission_role (permission_id, role_id) VALUES (?, ?)', [permIds[p], roleIds[roleSlug]]);
    }
  });
  // Permissions that no longer exist in the catalogue (e.g. profile.verify) are removed.
  await query('DELETE FROM permissions WHERE slug NOT IN (?)', [Object.keys(permIds)]);
  return roleIds;
}

const yearsAgo = (n) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - n);
  return fmtDate(d);
};
const yearsAhead = (n) => yearsAgo(-n);

export async function seedDemo(roleIds) {
  const passwordHash = await bcrypt.hash('password', 10);

  const accounts = [
    ['employee', 'Ravi Kumar', 'emp@rqms.test', 'EMP1001'],
    ['quarter_clerk', 'Sunita Devi', 'clerk@rqms.test', 'CLK2001'],
    ['sse_estate', 'A. K. Sharma', 'estate@rqms.test', 'EST3001'],
    ['sse_works', 'SSE Works Desk', 'works@rqms.test', 'WRK4001'],
    ['sse_power', 'SSE Power Desk', 'power@rqms.test', 'PWR5001'],
    ['super_admin', 'Super Admin', 'super@rqms.test', 'SUP8001'],
  ];

  const assignRole = async (userId, roleId) =>
    query('INSERT IGNORE INTO role_user (role_id, user_id) VALUES (?, ?)', [roleId, userId]);

  let employee = null; // { user, profile }
  for (const [roleSlug, name, email, empId] of accounts) {
    const userId = await upsert('users', { email }, { name, mobile: `90000${empId.replace(/\D/g, '').padStart(5, '0')}`, password: passwordHash, is_active: 1 });
    await assignRole(userId, roleIds[roleSlug]);

    const profileId = await upsert('employee_profiles', { employee_id: empId }, {
      user_id: userId,
      hrms_id: `HR${empId.replace(/\D/g, '').padStart(4, '0')}`,
      verification_status: 'verified',
      verified_at: nowStr(),
      father_name: 'Ram Prasad',
      date_of_birth: yearsAgo(32),
      address_type: 'private', private_ownership: 'rented',
      current_address: 'Railway Colony, New Delhi - 110001',
      // real rows of the designation master: S&T assistant (safety = essential) for the employee, Jr. Clerk (non-safety) for the rest
      designation: roleSlug === 'employee' ? 'Assistant - SIgnal and Telecom' : 'Jr. Clerk',
      department: roleSlug === 'employee' ? 'SIGNAL & TELECOM' : 'PERSONNEL',
      station: 'New Delhi (NDLS)',
      category: roleSlug === 'employee' ? 'SC_ST' : 'GENERAL',
      service_type: roleSlug === 'employee' ? 'essential' : 'non_essential',
      grade_pay: 4200, // entitled up to Type-III
      pay_level: 'Level-6',
      date_of_appointment: yearsAgo(10),
      date_of_joining: yearsAgo(10),
      retirement_date: yearsAhead(20),
    });
    if (roleSlug === 'employee') employee = { userId, profileId };
  }

  // A second eligible employee to make the waiting list non-trivial.
  const user2 = await upsert('users', { email: 'emp2@rqms.test' }, { name: 'Meena Iyer', mobile: '9000099999', password: passwordHash, is_active: 1 });
  await assignRole(user2, roleIds.employee);
  const profile2 = await upsert('employee_profiles', { employee_id: 'EMP1002' }, {
    user_id: user2,
    hrms_id: 'HR1002',
    verification_status: 'verified',
    verified_at: nowStr(),
    father_name: 'Suresh Iyer',
    date_of_birth: yearsAgo(42),
    address_type: 'private', private_ownership: 'rented',
    current_address: 'Railway Colony A, New Delhi - 110001',
    designation: 'Jr. Clerk',
    department: 'PERSONNEL',
    station: 'New Delhi (NDLS)',
    category: 'SC_ST',
    service_type: 'non_essential',
    grade_pay: 4200,
    pay_level: 'Level-6',
    date_of_appointment: yearsAgo(18),
    date_of_joining: yearsAgo(18),
    retirement_date: yearsAhead(12),
  });

  // Everyone carries a service certificate and SC/ST / Handicap-Divyangjan employees a category certificate: give the demo ones placeholders.
  const placeholder = async (profileId, userId, kind, title, column) => {
    const profile = await first(`SELECT ${column} AS ptr FROM employee_profiles WHERE id = ?`, [profileId]);
    if (profile.ptr) return;
    const dir = path.join(config.storageDir, 'application_documents');
    fs.mkdirSync(dir, { recursive: true });
    const name = `demo-${kind}-${profileId}.pdf`;
    fs.writeFileSync(path.join(dir, name), `%PDF-1.1\n% demo ${kind}\n`);
    const docId = await insert('documents', {
      documentable_type: 'profile', documentable_id: profileId, category: kind, title,
      original_name: `${kind.replace('_', '-')}.pdf`, path: `application_documents/${name}`, disk: 'local', mime: 'application/pdf', size: 30, hash: 'demo', uploaded_by: userId,
    });
    await update('employee_profiles', profileId, { [column]: docId });
  };
  // the HRMS ID is asked at sign-up and kept on the account too
  await query('UPDATE users u JOIN employee_profiles p ON p.user_id = u.id SET u.hrms_id = p.hrms_id WHERE u.hrms_id IS NULL');
  const profilesWithUsers = await query('SELECT id, user_id, category FROM employee_profiles');
  for (const p of profilesWithUsers) {
    await placeholder(p.id, p.user_id, 'service_certificate', 'Service certificate', 'service_certificate_id');
    await placeholder(p.id, p.user_id, 'payslip', 'Payslip', 'payslip_id');
    if (p.category !== 'GENERAL') await placeholder(p.id, p.user_id, 'category_certificate', 'Category certificate', 'category_certificate_id');
  }

  // Quarter inventory - a spread of types, mostly vacant.
  const quarters = [
    ['Q-101', 'III', 'Railway Colony A', 'vacant'],
    ['Q-102', 'III', 'Railway Colony A', 'vacant'],
    ['Q-201', 'IV', 'Railway Colony B', 'vacant'],
    ['Q-202', 'IV', 'Railway Colony B', 'under_maintenance'],
    ['Q-301', 'II', 'Railway Colony C', 'vacant'],
    ['Q-401', 'V', 'Officers Enclave', 'reserved'],
  ];
  for (const [number, type, colony, status] of quarters) {
    await upsert('quarters', { station: 'NDLS', colony_name: colony, quarter_number: number }, {
      quarter_type: type,
      address: `${colony}, New Delhi`,
      railway_zone: 'Northern Railway',
      division: 'Delhi',
      block: 'A',
      floor: 'Ground',
      status,
    });
  }

  // Route two applications through the real engine.
  const applyFor = async (userId, profileId, data) => {
    const existing = await first('SELECT COUNT(*) AS c FROM quarter_applications WHERE employee_profile_id = ?', [profileId]);
    if (existing.c > 0) return;
    const user = await first('SELECT id, name, email, mobile FROM users WHERE id = ?', [userId]);
    const profile = await first('SELECT * FROM employee_profiles WHERE id = ?', [profileId]);
    const app = await submitApplication(profile, user, { preferred_quarter_type: 'III', ...data });
    const checked = await runEngine(app.id);
    // As if the clerk had approved it: the application is with the admin, in the line for approval.
    const clerk = await first("SELECT id FROM users WHERE email = 'clerk@rqms.test'");
    if (checked.status === 'waitlisted' && clerk) await forwardApplication(checked, clerk, null);
  };
  await applyFor(employee.userId, employee.profileId, { colonies: ['Railway Colony A', 'Railway Colony B'] });
  await applyFor(user2, profile2, { colonies: ['Railway Colony B', 'Railway Colony A'] });
}

/** Create (or reset the password of) a super_admin account - used for the first login on a real deployment. */
export async function createSuperAdmin({ email, password, name = 'Administrator' }) {
  const roleIds = await seedRolesAndPermissions();
  const userId = await upsert('users', { email }, {
    name,
    password: await bcrypt.hash(password, 10),
    is_active: 1,
  });
  await query('INSERT IGNORE INTO role_user (role_id, user_id) VALUES (?, ?)', [roleIds.super_admin, userId]);
  return userId;
}

export async function seedAll() {
  const roleIds = await seedRolesAndPermissions();
  await seedDemo(roleIds);
}

// `npm run db:seed`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await seedAll();
    console.log('[seed] Roles, permissions, demo accounts, quarters and applications are in place.');
    console.log('[seed] All demo accounts use the password: password');
  } catch (err) {
    console.error('[seed] failed:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

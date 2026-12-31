// Integration test: walks the whole RQMS lifecycle through the HTTP API against a
// throw-away MySQL database (rqms_test). Requires a running MySQL/MariaDB (XAMPP is fine).
//
//   npm test
//
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.DB_DATABASE = process.env.TEST_DB_DATABASE || 'rqms_test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';

// --- fresh schema ---
const { ensureDatabaseExists, applySchema } = await import('../src/scripts/schema.js');
await ensureDatabaseExists();
await applySchema();

const { config } = await import('../src/config/index.js');
const { createApp } = await import('../src/app.js');
const { outbox } = await import('../src/services/mailer.js');
const { INVENTORY_ITEMS } = await import('../src/domain.js');
const { seedAll } = await import('../src/scripts/seed.js');
const { pool } = await import('../src/db.js');
await seedAll();

const withdrawOpen = () => pool.query("UPDATE quarter_applications SET status = 'withdrawn' WHERE status IN ('submitted','verified','eligible','waitlisted','forwarded','approved')");
let server;
let base;

/** Tiny cookie-aware API client. */
function client() {
  let cookie = '';
  const call = async (method, url, body, extraHeaders = {}) => {
    const isForm = body instanceof FormData;
    const res = await fetch(base + url, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body && !isForm ? { 'content-type': 'application/json' } : {}), ...extraHeaders },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) cookie = c.startsWith('rqms_token=;') || /Expires=Thu, 01 Jan 1970/.test(c) ? '' : c.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  return {
    get: (u) => call('GET', u),
    post: (u, b = {}) => call('POST', u, b),
    manualService: false, // true: the test uploads (or withholds) the service certificate itself
    async put(u, b = {}) {
      const r = await call('PUT', u, b);
      // a saved, full profile gets the mandatory service certificate unless the test handles it
      if (u === '/api/profile' && r.status === 200 && !this.manualService) {
        for (const [url, name] of [['/api/profile/service-certificate', 'service-certificate.pdf'], ['/api/profile/payslip', 'payslip.pdf']]) {
          const fd = new FormData(); fd.append('certificate', new Blob(['%PDF-1.1 doc'], { type: 'application/pdf' }), name);
          await call('POST', url, fd);
        }
      }
      return r;
    },
    del: (u) => call('DELETE', u),
    form: (u, fd) => call('POST', u, fd),
    raw: (u) => fetch(base + u, { headers: cookie ? { cookie } : {} }), // the untouched response (file downloads)
    async login(email, password = 'password') {
      const r = await call('POST', '/api/auth/login', { email, password });
      assert.equal(r.status, 200, `login ${email}: ${r.text}`);
      return r.json;
    },
  };
}

const isoYears = (n) => { const d = new Date(); d.setFullYear(d.getFullYear() + n); return d.toISOString().slice(0, 10); };
/** A complete, valid profile payload (every service field is required). */
const fullProfile = (over = {}) => ({
  name: 'Test Employee', mobile: '9876543210',
  employee_id: 'EMP5555', hrms_id: 'PF5555', father_name: 'Mohan Lal', date_of_birth: isoYears(-30),
  address_type: 'private', private_ownership: 'rented', current_address: '12 Railway Colony, New Delhi 110001', designation: 'Jr. Clerk', department: 'PERSONNEL',
  station: 'New Delhi (NDLS)', category: 'GENERAL',
  grade_pay: 4200, pay_level: 'Level-6', date_of_appointment: isoYears(-6), date_of_joining: isoYears(-5), retirement_date: isoYears(25), ...over,
});

/** the service certificate every employee must upload to complete the profile */
const svcCert = async (c) => {
  const up = (url, name) => { const fd = new FormData(); fd.append('certificate', new Blob(['%PDF-1.1 doc'], { type: 'application/pdf' }), name); return c.form(url, fd); };
  const pay = await up('/api/profile/payslip', 'payslip.pdf');
  assert.equal(pay.status, 201, pay.text);
  return up('/api/profile/service-certificate', 'service-certificate.pdf');
};

/** a complete, valid Quarter Vacation Form (the Aadhaar number has a valid check digit) */
const vacationForm = (over = {}) => ({
  trigger: 'transfer', requested_vacation_date: '2030-01-01', reason: 'Transferred',
  allotted_on_account_of: 'Regular allotment', no_unauthorized_construction: true, transfer_status: 'never',
  office_address: 'DRM Office, State Entry Road, New Delhi', bill_unit_no: 'BU-101', bill_preparing_authority: 'SSE/Pers/NDLS',
  pf_account_no: 'PF1234567', aadhaar_no: '234567890124', igl_noc: 'IGL/NOC/2030/77', postal_address: '12 Railway Colony, New Delhi 110001', ...over,
});
/** the Inventory Form of the inspection: every fitting in good condition */
const inventoryOk = () => ({ items: INVENTORY_ITEMS.map((name) => ({ name, quantity: 1, condition: 'good' })), all_complete: true, damage_charges: 0 });

const as = {};

/** id of an employee's profile as the clerk sees it in the Employees directory */
const profileIdOf = async (employeeId) => {
  const r = await as.clerk.get(`/api/employees?q=${employeeId}`);
  assert.equal(r.status, 200, r.text);
  const row = r.json.data.find((p) => p.employee_id === employeeId);
  assert.ok(row, `profile ${employeeId} is in the directory`);
  return row.id;
};

// ---- the possession slip: the employee asks, SSE/Estate approves, fills the charges and signs ----
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const slipBody = (over = {}) => ({
  father_name: 'Ram Prasad', possession_from: '2029-11-01', no_other_quarter: true, no_own_house: true, working_since: '2015-04-01', office_address: 'DRM Office, New Delhi',
  bill_preparing_authority: 'SSE/Elect/NDLS', bill_unit_no: 'BU-77', pf_no: 'PF778899', aadhaar_no: '234567890124', undertaking_accepted: true, ...over,
});
const toForm = (obj, file) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null) f.append(k, String(v));
  if (file) f.append('letter', new Blob(['%PDF-1.1 allotment letter'], { type: 'application/pdf' }), file);
  return f;
};
const CHARGES = { wef: '2029-11-01', rent: 1250, water: 80, lawn: 40, change_from: 'Q-55, Railway Colony B', sse_ps: 'Delhi', keys_from: 'quarter_section', keys_on: new Date().toISOString().slice(0, 10) };
/** the whole way to a signed slip for a quarter that the system allotted: ask -> approve -> sign. Returns the request id. */
async function possessionViaSlip(who, allotmentId, over = {}) {
  const asked = await who.form('/api/possession-requests', toForm({ allotment_id: allotmentId, ...slipBody(over) }));
  assert.equal(asked.status, 201, asked.text);
  const id = asked.json.id;
  assert.equal((await as.estate.put('/api/signature', { image: PNG_1PX })).status, 200);
  assert.equal((await as.estate.post(`/api/possession-requests/${id}/approve`, {})).status, 200);
  const signed = await as.estate.post(`/api/possession-requests/${id}/sign`, CHARGES);
  assert.equal(signed.status, 200, signed.text);
  return id;
}
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const [key, email] of Object.entries({
    employee: 'emp@rqms.test', employee2: 'emp2@rqms.test', clerk: 'clerk@rqms.test', estate: 'estate@rqms.test',
    works: 'works@rqms.test', power: 'power@rqms.test', admin: 'super@rqms.test', super: 'super@rqms.test',
  })) {
    as[key] = client();
    await as[key].login(email);
  }
});
after(async () => {
  server?.close();
  await pool.end();
});

describe('authentication & RBAC', () => {
  test('rejects wrong password and unauthenticated access', async () => {
    const c = client();
    const bad = await c.post('/api/auth/login', { email: 'emp@rqms.test', password: 'nope' });
    assert.equal(bad.status, 422);
    assert.match(bad.json.errors.email[0], /do not match/);
    assert.equal((await c.get('/api/dashboard')).status, 401);
    const me = await c.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.json.user, null);
  });

  test('login by employee ID works and /me exposes roles & permissions', async () => {
    const c = client();
    const me = await c.login('CLK2001');
    assert.equal(me.user.email, 'clerk@rqms.test');
    assert.deepEqual(me.user.roles, ['quarter_clerk']);
    assert.ok(me.user.permissions.includes('application.verify'));
  });

  test('employee is blocked from staff/admin endpoints', async () => {
    for (const url of ['/api/quarters', '/api/approval-queue', '/api/retirements', '/api/reports', '/api/audit', '/api/admin/users']) {
      assert.equal((await as.employee.get(url)).status, 403, url);
    }
  });

  test('clerk cannot view reports / admin; only the admin side approves applications', async () => {
    assert.equal((await as.clerk.get('/api/reports')).status, 403);
    assert.equal((await as.clerk.get('/api/admin/users')).status, 403);
    assert.equal((await as.clerk.post('/api/applications/1/decide', { decision: 'approve' })).status, 403, 'the clerk verifies and forwards, the admin approves');
    assert.equal((await as.employee.post('/api/applications/1/decide', { decision: 'approve' })).status, 403);
  });

  test('there is no admin role: the super admin approves (= allots a quarter) and also holds users, quarter master, reports and audit', async () => {
    assert.equal((await pool.query("SELECT COUNT(*) AS n FROM roles WHERE slug = 'admin'"))[0][0].n, 0, 'the admin role is gone');
    // the SSE/Estate approves possession slips and signs the vacation form, but does not decide applications and has no user management / quarter master edits / audit trail
    const estateMe = (await as.estate.get('/api/auth/me')).json.user.permissions;
    assert.ok(estateMe.includes('possession.review') && estateMe.includes('vacation.estate'));
    assert.ok(!estateMe.includes('application.decide'));
    const superMe = (await as.super.get('/api/auth/me')).json.user.permissions;
    assert.ok(superMe.includes('application.decide'));
    assert.ok(!superMe.includes('possession.review') && !superMe.includes('vacation.estate'), 'the SSE/Estate\'s work is not the super admin\'s');
    assert.equal((await as.estate.get('/api/admin/users')).status, 403);
    assert.equal((await as.estate.get('/api/audit')).status, 403);
    assert.equal((await as.super.get('/api/approval-queue')).status, 200, 'the super admin has the approval queue');
    const body = { quarter_number: 'ADM-1', quarter_type: 'III', colony_name: 'Colony A', station: 'NDLS', status: 'vacant' };
    assert.equal((await as.estate.post('/api/quarters', body)).status, 403, 'only the super admin changes the quarter master');
    // the super admin never applies (everybody else may; see the tests below)
    {
      const fd = () => { const f = new FormData(); f.append('preferred_quarter_type', 'II'); f.append('colony_1', 'Railway Colony C'); return f; };
      assert.equal((await as.super.form('/api/applications', fd())).status, 403, 'the super admin does not apply for a quarter');
      assert.equal((await as.super.put('/api/profile', {})).status, 403);
    }
    // the clerk no longer offers quarters; the super admin can do everything
    // nobody can offer / allot a quarter directly: quarters are allotted only by approving in the approval queue
    for (const who of ['clerk', 'super', 'estate']) {
      assert.equal((await as[who].post('/api/quarters/1/offer', { waiting_list_entry_id: 1 })).status, 404, `${who}: there is no direct offer`);
    }
    assert.equal((await as.super.get('/api/admin/users')).status, 200);
    assert.equal((await as.super.get('/api/reports')).status, 200);
    assert.equal((await as.super.get('/api/audit')).status, 200);
    assert.equal((await as.super.post('/api/quarters', { ...body, quarter_type: 'IX' })).status, 422, 'allowed to try (validation answers), not forbidden');
  });
});

describe('one open application per employee', () => {
  test('an employee cannot apply again while an application is in progress', async () => {
    // Ravi (demo employee) already has an application in the admin line
    const fd = new FormData(); fd.append('preferred_quarter_type', 'III'); fd.append('colony_1', 'Railway Colony A');
    const r = await as.employee.form('/api/applications', fd);
    assert.equal(r.status, 422);
    assert.match(r.json.message, /already have an application in progress/);
    const mine = (await as.employee.get('/api/applications')).json.data;
    assert.equal(mine.length, 1);
    assert.match(mine[0].reference_no, /^SUB-\d{8}-[A-Z0-9]{5}$/, 'only a provisional reference until the clerk approves');
    assert.equal(mine[0].priority_number, null, 'no priority number before the clerk approves');
  });
});

describe('seeded data & priority engine', () => {
  test('demo applications are in the admin approval line with the expected score and ranking', async () => {
    assert.equal((await as.clerk.get('/api/approval-queue')).status, 403, 'only the admin sees the approval queue');
    assert.equal((await as.employee.get('/api/approval-queue')).status, 403);
    const wl = await as.admin.get('/api/approval-queue?type=III');
    assert.equal(wl.status, 200);
    assert.equal(wl.json.vacant_quarters, 2);
    assert.equal(wl.json.entries.length, 2);
    const [first, second] = wl.json.entries;
    // Ravi: essential 50 + SC/ST 20 + seniority 10 = 80 ; Meena: SC/ST 20 + seniority 15 (cap) = 35
    assert.equal(first.application.employee_name, 'Ravi Kumar');
    assert.equal(first.priority_score, 80);
    assert.equal(first.rank, 1);
    assert.equal(second.application.employee_name, 'Meena Iyer');
    assert.equal(second.priority_score, 35);
    assert.equal(second.rank, 2);
  });

  test('colony preferences: shown on the approval queue and matched against the quarter being offered', async () => {
    // Ravi chose [Colony A, Colony B]; Meena chose [Colony B, Colony A]
    const wl = (await as.admin.get('/api/approval-queue?type=III')).json.entries;
    const prefs = (name) => wl.find((e) => e.application.employee_name === name).application.colony_preferences;
    assert.deepEqual(prefs('Ravi Kumar'), [{ priority: 1, colony_name: 'Railway Colony A' }, { priority: 2, colony_name: 'Railway Colony B' }]);
    assert.deepEqual(prefs('Meena Iyer').map((p) => p.colony_name), ['Railway Colony B', 'Railway Colony A']);

    // Nobody is approved yet, so there is nobody to offer a quarter to.
    const q101 = (await as.clerk.get('/api/quarters?q=Q-101')).json.data[0];   // a Type-III quarter in Colony A
    assert.equal((await as.clerk.get(`/api/quarters/${q101.id}`)).json.suggestions, undefined, 'a quarter page no longer suggests applicants to offer it to');
  });

  test('application detail exposes the priority breakdown; an application cannot be edited once submitted', async () => {
    const list = await as.employee.get('/api/applications');
    assert.equal(list.json.data.length, 1);
    const detail = await as.employee.get(`/api/applications/${list.json.data[0].id}`);
    const a = detail.json.application;
    assert.equal(a.status, 'forwarded');
    assert.equal(a.eligibility_result, undefined, 'there is no eligibility step any more');
    // once submitted, the employee cannot change the application (there is no edit endpoint)
    assert.equal((await as.employee.put(`/api/applications/${a.id}`, { preferred_quarter_type: 'I' })).status, 404, 'no edit endpoint');
    assert.equal((await as.employee.get(`/api/applications/${a.id}`)).json.application.preferred_quarter_type, 'III');
    assert.deepEqual(a.priority_breakdown, { essential_service: 50, category: 20, seniority: 10, application_age: 0 });
    // other employee cannot read it
    assert.equal((await as.employee2.get(`/api/applications/${a.id}`)).status, 403);
  });

  test('approval queue: filters (service, social category) and the Excel export of exactly the filtered rows', async () => {
    const names = (r) => r.json.entries.map((e) => e.application.employee_name).sort();
    const all = await as.admin.get('/api/approval-queue?type=III');
    assert.deepEqual(names(all), ['Meena Iyer', 'Ravi Kumar']);
    assert.equal(all.json.total_in_line, 2);
    // Ravi is essential service (demo), Meena is not; both are SC/ST
    assert.deepEqual(names(await as.admin.get('/api/approval-queue?type=III&service_type=essential')), ['Ravi Kumar']);
    assert.deepEqual(names(await as.admin.get('/api/approval-queue?type=III&service_type=non_essential')), ['Meena Iyer']);
    assert.deepEqual(names(await as.admin.get('/api/approval-queue?type=III&category=SC_ST')), ['Meena Iyer', 'Ravi Kumar']);
    assert.deepEqual(names(await as.admin.get('/api/approval-queue?type=III&category=GENERAL')), []);
    const both = await as.admin.get('/api/approval-queue?type=III&service_type=essential&category=VIKLANG');
    assert.deepEqual(both.json.entries, [], 'both filters must match');
    assert.equal(both.json.total_in_line, 2, 'the line itself is unchanged');
    assert.deepEqual(names(await as.admin.get('/api/approval-queue?type=III&service_type=bogus&category=nonsense')), ['Meena Iyer', 'Ravi Kumar'], 'unknown filter values are ignored');
    const ranked = (await as.admin.get('/api/approval-queue?type=III&service_type=non_essential')).json.entries[0];
    assert.equal(ranked.rank, 2, 'the rank stays the one in the full line');

    // Excel export: only for those who may decide; the file holds exactly the filtered rows
    assert.equal((await as.employee.get('/api/approval-queue/export?type=III')).status, 403);
    const ExcelJS = (await import('exceljs')).default;
    const read = async (url) => {
      const r = await as.admin.raw(url);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type'), /spreadsheetml/);
      assert.match(r.headers.get('content-disposition'), /approval-queue-type-III\.xlsx/);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
      const ws = wb.worksheets[0];
      const rows = []; ws.eachRow((row, n) => { if (n > 4) rows.push(row.values.slice(1)); });
      return { rows, filtersLine: ws.getRow(2).getCell(1).value };
    };
    const full = await read('/api/approval-queue/export?type=III');
    assert.equal(full.rows.length, 2);
    const one = await read('/api/approval-queue/export?type=III&service_type=essential');
    assert.equal(one.rows.length, 1);
    assert.equal(one.rows[0][0], 1, 'rank');
    assert.equal(one.rows[0][1], 'Ravi Kumar');
    assert.equal(one.rows[0][7], 'SC/ST');
    assert.equal(one.rows[0][8], 'Essential service');
    assert.match(one.filtersLine, /Filters: Popular request, Essential service/);
    assert.equal((await read('/api/approval-queue/export?type=III&category=GENERAL')).rows.length, 0);
    // the "Approved Applicants" list is gone: approval = allotment, nobody waits approved
    for (const url of ['/api/waiting-list', '/api/waiting-list/export?type=III']) assert.equal((await as.admin.get(url)).status, 404, url);
  });

  test('dashboard stats for staff, snapshot for employee', async () => {
    const d = await as.estate.get('/api/dashboard');
    assert.equal(d.json.stats.total_quarters, 6);
    assert.equal(d.json.stats.vacant, 4);
    assert.equal(d.json.stats.waitlist, 2);
    const e = await as.employee.get('/api/dashboard');
    assert.equal(e.json.stats, null);
    assert.equal(e.json.my_applications.length, 1);
  });
});

describe('super admin deletes an employee', () => {
  test('only employee accounts, only the super admin, never while a quarter is held; everything of theirs goes', async () => {
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const employeeRole = roles.find((r) => r.slug === 'employee');
    const made = await as.super.post('/api/admin/users', { name: 'Delete Me', email: 'deleteme@rqms.test', mobile: '9000011111', password: 'secret123', is_active: true, roles: [employeeRole.id] });
    assert.equal(made.status, 201, made.text);
    const uid = made.json.id;

    const dm = client();
    await dm.login('deleteme@rqms.test', 'secret123');
    assert.equal((await dm.put('/api/profile', fullProfile({ name: 'Delete Me', mobile: '9000011111', employee_id: 'EMPDEL1', hrms_id: 'PFDEL1' }))).status, 200);
    assert.equal((await svcCert(dm)).status, 201);
    const fd = new FormData(); fd.append('preferred_quarter_type', 'II'); fd.append('colony_1', 'Railway Colony C');
    const app = await dm.form('/api/applications', fd);
    assert.equal(app.status, 201, app.text);
    const [[{ pid }]] = await pool.query("SELECT id AS pid FROM employee_profiles WHERE employee_id = 'EMPDEL1'");

    // guards
    assert.equal((await as.estate.del(`/api/admin/users/${uid}`)).status, 403, 'only the super admin deletes');
    assert.equal((await as.clerk.del(`/api/admin/users/${uid}`)).status, 403);
    assert.equal((await dm.del(`/api/admin/users/${uid}`)).status, 403);
    const staffId = (await as.super.get('/api/admin/users?q=clerk@rqms')).json.data[0].id;
    assert.equal((await as.super.del(`/api/admin/users/${staffId}`)).status, 422, 'staff accounts are deactivated, not deleted');
    const meId = (await as.super.get('/api/admin/users?q=super@rqms')).json.data[0].id;
    assert.equal((await as.super.del(`/api/admin/users/${meId}`)).status, 422, 'not your own account');
    assert.equal((await as.super.del('/api/admin/users/999999')).status, 404);

    // holding a quarter blocks it
    await pool.query("INSERT INTO allotments (allotment_order_no, quarter_id, employee_profile_id, status) SELECT 'AO-DEL-TEST', id, ?, 'possession_taken' FROM quarters LIMIT 1", [pid]);
    const blocked = await as.super.del(`/api/admin/users/${uid}`);
    assert.equal(blocked.status, 422);
    assert.match(blocked.json.message, /quarter allotted/);
    await pool.query("DELETE FROM allotments WHERE allotment_order_no = 'AO-DEL-TEST'");

    // now it goes, with everything attached to it
    const del = await as.super.del(`/api/admin/users/${uid}`);
    assert.equal(del.status, 200, del.text);
    for (const [sql, args] of [
      ['SELECT COUNT(*) AS n FROM users WHERE id = ?', [uid]],
      ['SELECT COUNT(*) AS n FROM employee_profiles WHERE id = ?', [pid]],
      ['SELECT COUNT(*) AS n FROM quarter_applications WHERE employee_profile_id = ?', [pid]],
      ['SELECT COUNT(*) AS n FROM waiting_list_entries WHERE quarter_application_id = ?', [app.json.id]],
    ]) assert.equal((await pool.query(sql, args))[0][0].n, 0, sql);
    const login = await client().login('deleteme@rqms.test', 'secret123').then(() => 'ok', () => 'failed');
    assert.equal((await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'deleteme@rqms.test', password: 'secret123' }) })).status >= 400, true, `deleted employee cannot log in (${login})`);
    const entry = (await as.super.get('/api/audit?action=user.delete')).json.data.find((a) => /Delete Me/.test(a.description ?? ''));
    assert.ok(entry, 'the deletion is in the audit trail');
  });
});

describe('everybody but the super admin can apply for a quarter, but nobody decides on their own application', () => {
  test('profile first, then the same clerk check and the same line; another approver / the super admin approves', async () => {
    const mkFd = () => { const fd = new FormData(); fd.append('preferred_quarter_type', 'III'); fd.append('colony_1', 'Railway Colony A'); return fd; };
    // the demo estate officer has a complete profile (an admin without one would be sent to complete it first)
    const [[{ pid }]] = await pool.query("SELECT id AS pid FROM employee_profiles WHERE employee_id = 'EST3001'");
    const app = await as.estate.form('/api/applications', mkFd());
    assert.equal(app.status, 201, app.text);
    assert.equal((await as.clerk.post(`/api/applications/${app.json.id}/verify`)).status, 200, 'the clerk checks it like any other');
    const line = (await as.super.get('/api/approval-queue?type=III')).json.entries;
    const mine = line.find((e) => e.application.id === app.json.id);
    assert.ok(mine, 'it stands in the line with everyone else');
    assert.equal(mine.application.owner_user_id, (await as.estate.get('/api/auth/me')).json.user.id);

    // the applicant cannot decide on it (single or bulk): only the super admin decides
    assert.equal((await as.estate.post(`/api/applications/${app.json.id}/decide`, { decision: 'approve' })).status, 403);
    const bulk = await as.estate.post('/api/approval-queue/approve', { application_ids: [app.json.id] });
    assert.equal(bulk.status, 403);
    assert.equal((await as.estate.get(`/api/applications/${app.json.id}`)).json.application.is_mine, true);
    const approved = await as.super.post(`/api/applications/${app.json.id}/decide`, { decision: 'approve' });
    assert.equal(approved.status, 200, approved.text);
    assert.match(approved.json.message, /allotted/, 'approval = allotment');
    const [[own]] = await pool.query('SELECT id, quarter_id FROM allotments WHERE quarter_application_id = ?', [app.json.id]);
    assert.ok(own, 'the admin\'s application was allotted a quarter by somebody else');
    // give the quarter back: the shared state stays as it was
    await pool.query("UPDATE quarters SET status = 'vacant' WHERE id = ?", [own.quarter_id]);
    await pool.query("DELETE FROM certificates WHERE certifiable_type = 'allotment' AND certifiable_id = ?", [own.id]);
    await pool.query('DELETE FROM allotments WHERE id = ?', [own.id]);

    // leave the shared state as it was
    await pool.query('DELETE FROM quarter_applications WHERE employee_profile_id = ?', [pid]);
    const { reRank } = await import('../src/services/waitingList.js');
    await reRank('III');
  });
});

describe('the clerk may apply too, but cannot check their own application', () => {
  test('own application: no verify / forward / reject by the applicant; another checker (the super admin) can', async () => {
    const fd = new FormData(); fd.append('preferred_quarter_type', 'III'); fd.append('colony_1', 'Railway Colony A');
    const [[{ pid }]] = await pool.query("SELECT id AS pid FROM employee_profiles WHERE employee_id = 'CLK2001'");
    const app = await as.clerk.form('/api/applications', fd);
    assert.equal(app.status, 201, app.text);
    const own = await as.clerk.post(`/api/applications/${app.json.id}/verify`);
    assert.equal(own.status, 422);
    assert.match(own.json.message, /your own application/);
    assert.equal((await as.clerk.post(`/api/applications/${app.json.id}/reject`, { remarks: 'x' })).status, 422);
    assert.equal((await as.super.post(`/api/applications/${app.json.id}/verify`)).status, 200, 'somebody else checks it');
    assert.ok((await as.super.get('/api/approval-queue?type=III')).json.entries.some((e) => e.application.id === app.json.id), 'and it is in the line');
    await pool.query('DELETE FROM quarter_applications WHERE employee_profile_id = ?', [pid]);
    const { reRank } = await import('../src/services/waitingList.js');
    await reRank('III');
  });
});

describe('pending requests (old list): filter by request-number type', () => {
  test('unit filter splits DRM/HP from DRM/BTHP and lists the units that exist', async () => {
    await pool.query("INSERT INTO legacy_waiting_list (request_no, quarter_type, list_name, staff_kind, unit, category) VALUES ('DRM/HP/JAN-20-000001', 'II', 'Type-II', 'staff', 'HP', 'essential'), ('DRM/BTHP/JAN-20-000001', 'II', 'Type-II', 'staff', 'BTHP', 'essential'), ('DRM/BTHP/JAN-20-000002', 'II', 'Type-II', 'staff', 'BTHP', 'non_essential')");
    const all = (await as.clerk.get('/api/legacy-waiting-list?list=Type-II')).json;
    assert.deepEqual(all.units.map((u) => [u.unit, Number(u.total)]), [['BTHP', 2], ['HP', 1]]);
    const hp = (await as.clerk.get('/api/legacy-waiting-list?unit=HP')).json;
    assert.ok(hp.data.length === 1 && hp.data.every((r) => r.request_no.startsWith('DRM/HP/')));
    const bthp = (await as.clerk.get('/api/legacy-waiting-list?unit=BTHP&category=essential')).json;
    assert.deepEqual(bthp.data.map((r) => r.request_no), ['DRM/BTHP/JAN-20-000001'], 'unit and category filters combine');
    assert.equal((await as.employee.get('/api/legacy-waiting-list')).status, 403);
    await pool.query("DELETE FROM legacy_waiting_list WHERE request_no LIKE 'DRM/%/JAN-20-00000%'");
  });
});

describe('profile: employee id and retirement date are optional, pay level is a list', () => {
  test('a profile without them is complete; pay levels 1-18 only; employee id still unique when given', async () => {
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const made = await as.super.post('/api/admin/users', { name: 'No Ids', email: 'noids@rqms.test', mobile: '9000022222', password: 'secret123', is_active: true, roles: [roles.find((r) => r.slug === 'employee').id] });
    assert.equal(made.status, 201, made.text);
    const c = client(); await c.login('noids@rqms.test', 'secret123');
    const base = fullProfile({ name: 'No Ids', mobile: '9000022222', hrms_id: 'PFNID1', employee_id: '', retirement_date: '' });
    const ok = await c.put('/api/profile', { ...base });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await svcCert(c)).status, 201);
    const me = (await c.get('/api/auth/me')).json.user;
    assert.equal(me.profile_complete, true, 'complete without employee id and retirement date');
    assert.equal(me.profile.employee_id, null);
    assert.equal(me.profile.retirement_date, null);
    assert.equal(me.profile.pay_level, 'Level-6', 'the pay level chosen on the form is stored');
    // an employee id, once given, is still unique
    assert.equal((await c.put('/api/profile', { ...base, employee_id: 'EMP1001' })).status, 422);
    assert.equal((await c.put('/api/profile', { ...base, employee_id: 'EMPNOID9', retirement_date: isoYears(20) })).status, 200);
    // two employees may both leave the id empty
    const made2 = await as.super.post('/api/admin/users', { name: 'No Ids Two', email: 'noids2@rqms.test', mobile: '9000033333', password: 'secret123', is_active: true, roles: [roles.find((r) => r.slug === 'employee').id] });
    const c2 = client(); await c2.login('noids2@rqms.test', 'secret123');
    assert.equal((await c2.put('/api/profile', fullProfile({ name: 'No Ids Two', mobile: '9000033333', hrms_id: 'PFNID2', employee_id: '', retirement_date: '' }))).status, 200);
    assert.equal((await svcCert(c2)).status, 201);
    await as.super.del(`/api/admin/users/${made.json.id}`); await as.super.del(`/api/admin/users/${made2.json.id}`);
  });
});

describe('profile: service certificate for all, category certificate for SC/ST and Handicap / Divyangjan', () => {
  test('General needs none; other categories are incomplete until the certificate is uploaded; a new category needs a new one', async () => {
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const made = await as.super.post('/api/admin/users', { name: 'Cert Test', email: 'cert@rqms.test', mobile: '9000044444', password: 'secret123', is_active: true, roles: [roles.find((r) => r.slug === 'employee').id] });
    assert.equal(made.status, 201, made.text);
    const c = client(); await c.login('cert@rqms.test', 'secret123');
    c.manualService = true;
    const base = { name: 'Cert Test', mobile: '9000044444', hrms_id: 'PFCRT1' };
    const file = (name = 'certificate.pdf', body = '%PDF-1.1 test') => { const fd = new FormData(); fd.append('certificate', new Blob([body], { type: 'application/pdf' }), name); return fd; };

    // General: complete straight away, no certificate wanted
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, category: 'GENERAL' }))).status, 200);
    // the service certificate is mandatory for everybody
    let me = (await c.get('/api/auth/me')).json.user;
    assert.equal(me.profile_complete, false);
    assert.deepEqual(me.missing_profile_fields, ['Service certificate', 'Payslip']);
    assert.equal((await c.form('/api/profile/service-certificate', new FormData())).status, 422, 'a file must be sent');
    assert.equal((await c.form('/api/profile/payslip', new FormData())).status, 422, 'a payslip file must be sent');
    assert.equal((await svcCert(c)).status, 201);
    assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, true);
    assert.equal((await c.get('/api/profile')).json.service_certificate.original_name, 'service-certificate.pdf');
    assert.equal((await c.get('/api/profile')).json.payslip.original_name, 'payslip.pdf');
    assert.equal((await c.form('/api/profile/category-certificate', file())).status, 422, 'General has no certificate to upload');
    const sample = await c.get('/api/profile/service-certificate-sample');
    assert.equal(sample.status, 200, 'the sample certificate can be downloaded');

    // SC/ST: the profile saves but is incomplete until the certificate is on file
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, category: 'SC_ST' }))).status, 200);
    me = (await c.get('/api/auth/me')).json.user;
    assert.equal(me.profile_complete, false);
    assert.deepEqual(me.missing_profile_fields, ['Category certificate']);
    const fdApply = new FormData(); fdApply.append('preferred_quarter_type', 'III'); fdApply.append('colony_1', 'Railway Colony A');
    assert.equal((await c.form('/api/applications', fdApply)).status, 422, 'cannot apply without the certificate');

    // upload rules: a pdf / jpg / png, and a file must be sent
    assert.equal((await c.form('/api/profile/category-certificate', new FormData())).status, 422);
    const bad = new FormData(); bad.append('certificate', new Blob(['x'], { type: 'text/plain' }), 'cert.txt');
    assert.equal((await c.form('/api/profile/category-certificate', bad)).status, 422);
    assert.equal((await as.employee.form('/api/profile/category-certificate', file())).status, 201, 'the demo SC/ST employee may replace theirs');

    const up = await c.form('/api/profile/category-certificate', file('sc-certificate.pdf'));
    assert.equal(up.status, 201, up.text);
    me = (await c.get('/api/auth/me')).json.user;
    assert.equal(me.profile_complete, true);
    const prof = (await c.get('/api/profile')).json;
    assert.equal(prof.category_certificate.original_name, 'sc-certificate.pdf');

    // who can open it: the owner and the staff, nobody else
    const docId = prof.category_certificate.id;
    assert.equal((await c.get(`/api/documents/${docId}`)).status, 200);
    assert.equal((await as.clerk.get(`/api/documents/${docId}`)).status, 200);
    // the clerk can open it for viewing (inline, in the preview window) as well as download it
    const view = await as.clerk.get(`/api/documents/${docId}?inline=1`);
    assert.equal(view.status, 200);
    assert.match(view.headers.get('content-disposition'), /^inline/);
    assert.match(view.headers.get('content-type'), /application\/pdf/);
    assert.match((await as.clerk.get(`/api/documents/${docId}`)).headers.get('content-disposition'), /^attachment/, 'plain link still downloads');
    assert.equal((await as.employee2.get(`/api/documents/${docId}?inline=1`)).status, 403, 'the preview is as private as the download');
    // the file gone from disk (host wiped the folder): a clear message, not a crash
    {
      const [[row]] = await pool.query('SELECT path FROM documents WHERE id = ?', [docId]);
      const { config: cfg } = await import('../src/config/index.js');
      const fsm = await import('node:fs');
      const file = (await import('node:path')).resolve(cfg.storageDir, row.path);
      fsm.renameSync(file, `${file}.moved`);
      try {
        for (const q of ['', '?inline=1']) {
          const gone = await as.clerk.get(`/api/documents/${docId}${q}`);
          assert.equal(gone.status, 404);
          assert.match(gone.json.message, /no longer on the server/);
        }
      } finally { fsm.renameSync(`${file}.moved`, file); }
    }
    assert.equal((await as.employee2.get(`/api/documents/${docId}`)).status, 403);
    const pid = (await pool.query("SELECT id FROM employee_profiles WHERE hrms_id = 'PFCRT1'"))[0][0].id;
    assert.equal((await as.clerk.get(`/api/employees/${pid}`)).json.category_certificate.id, docId, 'the clerk sees it on the employee page');

    // saving again with the same category keeps it; another category needs a new certificate
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, category: 'SC_ST' }))).status, 200);
    assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, true);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, category: 'VIKLANG' }))).status, 200);
    assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, false, 'Handicap / Divyangjan needs its own certificate');
    assert.equal((await pool.query('SELECT COUNT(*) AS n FROM documents WHERE id = ?', [docId]))[0][0].n, 0, 'the old certificate was removed');
    assert.equal((await c.form('/api/profile/category-certificate', file('viklang.pdf'))).status, 201);
    assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, true);
    // back to General: the certificate is dropped, nothing is needed
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, category: 'GENERAL' }))).status, 200);
    assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, true);
    assert.equal((await c.get('/api/profile')).json.category_certificate, null);

    await as.super.del(`/api/admin/users/${made.json.id}`);
  });
});

describe('profile: HRMS ID, residence type, drop-down lists, service type from designation', () => {
  test('rules of the new profile form', async () => {
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const made = await as.super.post('/api/admin/users', { name: 'Form Rules', email: 'rules@rqms.test', mobile: '9000055555', password: 'secret123', is_active: true, roles: [roles.find((r) => r.slug === 'employee').id] });
    assert.equal(made.status, 201, made.text);
    const c = client(); await c.login('rules@rqms.test', 'secret123');
    const base = { name: 'Form Rules', mobile: '9000055555', employee_id: '', retirement_date: '' };
    const put = (over) => c.put('/api/profile', fullProfile({ ...base, hrms_id: 'FR0001', ...over }));

    // the plain drop-down lists the form shows
    const opt = (await c.get('/api/profile/options')).json;
    assert.equal(opt.departments.length, 15, 'the departments of the designation master, without Accounts, Accounts Time Office, RPF and Medical');
    for (const gone of ['ACCOUNTS - ACCOUNTS', 'ACCOUNTS - TIME OFFICE', 'SECURITY - RPF', 'MEDICAL']) assert.ok(!opt.departments.includes(gone), `${gone} is not offered`);
    for (const gone of ['Accounts Clerk', 'Pharmacist', 'Constable', 'Hospital Assistant']) assert.ok(!opt.designations.some((d) => d.name === gone), `${gone} went with its department`);
    assert.ok(opt.designations.some((d) => d.name === 'Station Master') && opt.designations.some((d) => d.name === 'Jr. Clerk'), 'the others stay');
    for (const gone of ['Ghaziabad (GZB)', 'Palwal (PWL)', 'Sonipat (SNP)', 'Faridabad (FDB)', 'Panipat (PNP)']) assert.ok(!opt.stations.includes(gone), `${gone} is not offered`);
    assert.equal(opt.stations.length, 11);
    assert.equal(opt.designations.find((d) => d.name === 'Station Master').essential, true);
    assert.equal(opt.designations.find((d) => d.name === 'Jr. Clerk').essential, false);
    assert.deepEqual(opt.grade_pays, [1800, 1900, 2000, 2400, 2800, 4200, 4600, 4800, 5400, 6600, 7600, 8700, 8900, 10000]);
    assert.equal(opt.pay_levels.length, 19);
    assert.ok(opt.stations.includes('New Delhi (NDLS)'));

    // HRMS ID: exactly 6 letters / digits, stored in capitals, unique
    for (const bad of ['AB12', 'AB12345', 'AB 123', 'AB-123', 'AB12#4', '', 'AAAAAA', '000000', 'ab12cd!']) {
      const r = await put({ hrms_id: bad });
      assert.equal(r.status, 422, `"${bad}" is not a valid HRMS ID`);
      assert.ok(r.json.errors.hrms_id, bad);
    }
    assert.equal((await put({ hrms_id: 'HR1001' })).status, 422, 'HR1001 belongs to the demo employee');
    const ok = await put({ hrms_id: 'ab12cd' });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await c.get('/api/profile')).json.profile.hrms_id, 'AB12CD');
    assert.deepEqual((await as.clerk.get('/api/employees?q=ab12cd')).json.data.map((p) => p.hrms_id), ['AB12CD'], 'searchable by HRMS ID');

    // drop-downs: department, designation, grade pay, pay level, station - only from the lists, independent of each other
    assert.ok((await put({ hrms_id: 'AB12CD', department: 'COOKING' })).json.errors.department);
    assert.ok((await put({ hrms_id: 'AB12CD', department: 'MEDICAL' })).json.errors.department, 'a removed department is refused');
    assert.ok((await put({ hrms_id: 'AB12CD', designation: 'Pharmacist' })).json.errors.designation, 'so is its designation');
    assert.ok((await put({ hrms_id: 'AB12CD', station: 'Ghaziabad (GZB)' })).json.errors.station, 'and a removed station');
    assert.ok((await put({ hrms_id: 'AB12CD', designation: 'Maharaja' })).json.errors.designation);
    assert.ok((await put({ hrms_id: 'AB12CD', grade_pay: 4501 })).json.errors.grade_pay);
    assert.ok((await put({ hrms_id: 'AB12CD', pay_level: 'Level-19' })).json.errors.pay_level);
    assert.ok((await put({ hrms_id: 'AB12CD', station: 'Mumbai' })).json.errors.station);
    assert.equal((await put({ hrms_id: 'AB12CD', division: 'x', railway_zone: 'y' })).status, 200, 'old fields are simply ignored');

    // only the service type is automatic: safety designation = essential; what the client sends for it is ignored
    const sm = await put({ hrms_id: 'AB12CD', department: 'OPERATING', designation: 'Station Master', grade_pay: 4200, pay_level: 'Level-6', service_type: 'non_essential' });
    assert.equal(sm.status, 200, sm.text);
    let prof = (await c.get('/api/profile')).json.profile;
    assert.deepEqual([prof.service_type, prof.grade_pay, prof.pay_level], ['essential', 4200, 'Level-6']);
    assert.equal((await put({ hrms_id: 'AB12CD', designation: 'Jr. Clerk', service_type: 'essential' })).status, 200);
    prof = (await c.get('/api/profile')).json.profile;
    assert.deepEqual([prof.service_type, prof.pay_level], ['non_essential', 'Level-6']);

    // residence: Private needs a typed address
    assert.ok((await put({ hrms_id: 'AB12CD', address_type: 'bogus' })).json.errors.address_type);
    assert.ok((await put({ hrms_id: 'AB12CD', address_type: 'private', private_ownership: 'rented', current_address: '' })).json.errors.current_address, 'private needs an address');
    assert.ok((await put({ hrms_id: 'AB12CD', address_type: 'private', private_ownership: '', current_address: 'Flat 4, Meerut' })).json.errors.private_ownership, 'a private house must say own or rented');
    assert.ok((await put({ hrms_id: 'AB12CD', address_type: 'private', private_ownership: 'bogus', current_address: 'Flat 4, Meerut' })).json.errors.private_ownership);
    assert.equal((await put({ hrms_id: 'AB12CD', address_type: 'private', private_ownership: 'rented', current_address: 'Flat 4, Meerut' })).status, 200);
    let pr = (await c.get('/api/profile')).json.profile;
    assert.equal(pr.address_type, 'private'); assert.equal(pr.current_address, 'Flat 4, Meerut'); assert.equal(pr.quarter_number, null);

    // Govt. Quarter Outside Delhi: quarter type (list) + colony and quarter number (typed)
    const out = (over = {}) => put({ hrms_id: 'AB12CD', address_type: 'govt_quarter_outside_delhi', current_address: '', quarter_type: 'II', quarter_colony: 'Civil Lines Colony, Meerut', quarter_number: 'B-12/3', ...over });
    for (const miss of ['quarter_type', 'quarter_colony', 'quarter_number']) {
      assert.ok((await out({ [miss]: '' })).json.errors[miss], `${miss} is required outside Delhi`);
    }
    assert.ok((await out({ quarter_type: 'IX' })).json.errors.quarter_type, 'type from the list only');
    assert.ok((await out({ quarter_number: '#12!' })).json.errors.quarter_number, 'tidy quarter number');
    assert.equal((await out({})).status, 200);
    pr = (await c.get('/api/profile')).json.profile;
    assert.deepEqual([pr.address_type, pr.quarter_type, pr.quarter_colony, pr.quarter_number], ['govt_quarter_outside_delhi', 'II', 'Civil Lines Colony, Meerut', 'B-12/3']);
    assert.equal(pr.current_address, 'Quarter B-12/3, Civil Lines Colony, Meerut (Type II) - Govt. Quarter (Outside Delhi)');

    // Govt. Quarter: type, colony (from the quarter list) and quarter number; the address is composed from them
    const gq = (over = {}) => put({ hrms_id: 'AB12CD', address_type: 'govt_quarter', current_address: '', quarter_type: 'III', quarter_colony: 'Railway Colony A', quarter_number: 'Q-101', ...over });
    for (const miss of ['quarter_type', 'quarter_colony', 'quarter_number']) {
      assert.ok((await gq({ [miss]: '' })).json.errors[miss], `${miss} is required for a Govt. Quarter`);
    }
    assert.ok((await gq({ quarter_colony: 'Nowhere Colony' })).json.errors.quarter_colony, 'colony must be one with quarters of that type');
    assert.ok((await gq({ quarter_colony: 'Railway Colony C' })).json.errors.quarter_colony, 'Colony C has no Type III quarters');
    assert.ok((await gq({ quarter_number: 'Q-999' })).json.errors.quarter_number, 'the quarter number must be one of the colony');
    // the quarter-number drop-down of the form: numbers of one colony and type
    const nums = (await c.get('/api/colonies/quarters?type=III&colony=Railway%20Colony%20A')).json.data;
    assert.ok(nums.includes('Q-101') && !nums.includes('Q-999'));
    assert.deepEqual((await c.get('/api/colonies/quarters?type=III')).json.data, [], 'colony needed');
    const done = await gq({ quarter_colony: 'railway colony a', quarter_number: 'q-101' });
    assert.equal(done.status, 200, done.text);
    const p = (await c.get('/api/profile')).json.profile;
    assert.deepEqual([p.address_type, p.quarter_type, p.quarter_colony, p.quarter_number], ['govt_quarter', 'III', 'Railway Colony A', 'Q-101']);
    assert.equal(p.current_address, 'Quarter Q-101, Railway Colony A (Type III) - Govt. Quarter');
    assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, true);

    await as.super.del(`/api/admin/users/${made.json.id}`);
  });
});

describe('application lifecycle (new employee, upload, verify, forward)', () => {
  let newUser;
  before(async () => {
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const employeeRole = roles.find((r) => r.slug === 'employee');
    const created = await as.super.post('/api/admin/users', {
      name: 'Test Employee', email: 'new@rqms.test', password: 'secret123', is_active: true, roles: [employeeRole.id],
    });
    assert.equal(created.status, 201, created.text);
    newUser = client();
    await newUser.login('new@rqms.test', 'secret123');
  });

  test('admin user management validates input', async () => {
    const dup = await as.super.post('/api/admin/users', { name: 'X', email: 'new@rqms.test', password: 'secret123', roles: [] });
    assert.equal(dup.status, 422);
    assert.ok(dup.json.errors.email);
    const weak = await as.super.post('/api/admin/users', { name: 'X', email: 'x@rqms.test', password: 'short', roles: [] });
    assert.equal(weak.status, 422);
    const list = await as.super.get('/api/admin/users?q=new@rqms');
    assert.equal(list.json.data[0].email, 'new@rqms.test');
    assert.equal(list.json.data[0].roles[0].slug, 'employee');
  });

  test('cannot apply before the profile exists; profile validation + save', async () => {
    const early = await newUser.form('/api/applications', Object.assign(new FormData(), {}));
    assert.equal(early.status, 422);

    const bad = await newUser.put('/api/profile', { employee_id: '', category: 'X', service_type: 'essential', grade_pay: 1900 });
    assert.equal(bad.status, 422);
    assert.ok(bad.json.errors.category);
    assert.ok(!bad.json.errors.employee_id && !bad.json.errors.retirement_date, 'employee id and retirement date are optional');

    const clash = await newUser.put('/api/profile', fullProfile({ employee_id: 'EMP1001' }));
    assert.equal(clash.status, 422, 'employee id must be unique');
    assert.ok(clash.json.errors.employee_id);
    const pfClash = await newUser.put('/api/profile', fullProfile({ hrms_id: 'HR1001' }));
    assert.equal(pfClash.status, 422, 'PF number must be unique');
    assert.ok(pfClash.json.errors.hrms_id);

    const ok = await newUser.put('/api/profile', fullProfile({ grade_pay: 4600, pay_level: 'Level-7' })); // grade pay above 4200: entitled to Type-IV
    assert.equal(ok.status, 200, ok.text);
    const p = await newUser.get('/api/profile');
    assert.equal(p.json.profile.service_years, 5);
    assert.equal(p.json.profile.hrms_id, 'PF5555');
    assert.equal(p.json.profile.father_name, 'Mohan Lal');
    assert.equal(p.json.profile.current_address, '12 Railway Colony, New Delhi 110001');
    assert.equal(p.json.profile.date_of_birth, isoYears(-30));
    assert.equal(p.json.user.mobile, '9876543210');

    const fam = await newUser.post('/api/profile/family', { name: 'Asha', relation: 'Spouse', is_dependent: true });
    assert.equal(fam.status, 201);
    const again = await newUser.get('/api/profile');
    assert.equal(again.json.family_members.length, 1);
    assert.equal((await as.employee.del(`/api/profile/family/${fam.json.id}`)).status, 403);
    assert.equal((await newUser.del(`/api/profile/family/${fam.json.id}`)).status, 200);
  });

  let appId;
  test('submit a Type-IV application with documents, clerk approves it straight into the admin line', async () => {
    const fd = new FormData();
    fd.append('preferred_quarter_type', 'IV'); fd.append('colony_1', 'Railway Colony B');
    fd.append('family_size', '3');
    fd.append('document_categories', 'service_certificate');
    fd.append('documents', new Blob([Buffer.from('%PDF-1.4 fake')], { type: 'application/pdf' }), 'cert.pdf');
    const created = await newUser.form('/api/applications', fd);
    assert.equal(created.status, 201, created.text);
    appId = created.json.id;

    // disallowed file type is rejected
    const bad = new FormData();
    bad.append('preferred_quarter_type', 'III'); bad.append('colony_1', 'Railway Colony A');
    bad.append('documents', new Blob(['MZ'], { type: 'application/x-msdownload' }), 'virus.exe');
    assert.equal((await newUser.form('/api/applications', bad)).status, 422);

    const detail = await newUser.get(`/api/applications/${appId}`);
    assert.equal(detail.json.application.status, 'submitted');
    assert.equal(detail.json.documents.length, 1);
    const doc = await newUser.get(`/api/documents/${detail.json.documents[0].id}`);
    assert.equal(doc.status, 200);
    assert.equal((await as.employee.get(`/api/documents/${detail.json.documents[0].id}`)).status, 403);

    assert.equal((await newUser.post(`/api/applications/${appId}/verify`)).status, 403, 'employee cannot verify');
    const badges = (await as.clerk.get('/api/auth/me')).json.badges;
    assert.equal(badges.applications_to_verify, 1);


    assert.equal((await as.clerk.post(`/api/applications/${appId}/verify`)).status, 200);
    assert.equal((await as.clerk.post(`/api/applications/${appId}/verify`)).status, 422, 'cannot verify twice');
    const after = (await newUser.get(`/api/applications/${appId}`)).json.application;
    assert.equal(after.status, 'forwarded', 'no eligibility step: approved by the clerk -> forwarded to the admin');
    assert.equal(after.eligibility_result, undefined);
  });

  test('list filters for staff', async () => {
    const r = await as.clerk.get('/api/applications?status=forwarded&type=IV');
    assert.equal(r.json.data.length, 1);
    assert.equal(r.json.data[0].preferred_quarter_type, 'IV');
    assert.equal((await as.admin.post(`/api/applications/${r.json.data[0].id}/decide`, { decision: 'reject', remarks: 'Test cleanup' })).status, 200);
    assert.equal((await as.clerk.get('/api/applications?type=III')).json.data.length, 2);
  });
});

describe('quarter master', () => {
  test('create / update / duplicate / filter', async () => {
    const body = { quarter_number: 'Q-501', quarter_type: 'IV', colony_name: 'Colony Z', station: 'NDLS', status: 'vacant' };
    assert.equal((await as.clerk.post('/api/quarters', body)).status, 403, 'the clerk no longer adds quarters');
    const created = await as.super.post('/api/quarters', body);
    assert.equal(created.status, 201, created.text);
    assert.equal((await as.super.post('/api/quarters', body)).status, 422, 'duplicate quarter');
    assert.equal((await as.super.post('/api/quarters', { ...body, quarter_number: 'Q-502', quarter_type: 'IX' })).status, 422);
    assert.equal((await as.estate.post('/api/quarters', { ...body, quarter_number: 'Q-503' })).status, 403, 'estate officer lacks quarter.manage');

    assert.equal((await as.super.put(`/api/quarters/${created.json.id}`, { ...body, status: 'under_maintenance' })).status, 200);
    const filtered = await as.clerk.get('/api/quarters?status=under_maintenance&q=501');
    assert.equal(filtered.json.data.length, 1);
    assert.equal(filtered.json.meta.total, 1);
  });
});

describe('allotment -> occupancy -> vacation -> clearance (the full chain)', () => {
  let quarterId, allotmentId, vacationId, ravi;

  test('admin approves the top of the line in bulk: approval = allotment, a quarter at once (their colony choice first); the line moves up', async () => {
    const line = (await as.admin.get('/api/approval-queue?type=III')).json;
    assert.equal(line.entries.length, 2);
    ravi = { id: line.entries[0].application.id };
    const meena = line.entries[1].application.id;

    // guards: only the admin approves; nothing outside the line; nothing empty
    assert.equal((await as.clerk.post('/api/approval-queue/approve', { application_ids: [ravi.id] })).status, 403);
    assert.equal((await as.admin.post('/api/approval-queue/approve', { application_ids: [] })).status, 422);
    assert.equal((await as.admin.post('/api/approval-queue/approve', { application_ids: [ravi.id, 999999] })).status, 422);
    assert.equal((await as.employee.get(`/api/applications/${ravi.id}`)).json.application.status, 'forwarded', 'a failed batch changes nothing');

    const quarters = await as.clerk.get('/api/quarters?type=III&status=vacant');
    assert.ok(quarters.json.data.some((q) => q.quarter_number === 'Q-101'), 'Q-101 is vacant before the approval');

    // top 1 of 2 approved: Ravi is allotted a quarter at once (his 1st colony choice), Meena moves to rank 1
    const done = await as.admin.post('/api/approval-queue/approve', { application_ids: [ravi.id], remarks: 'top of the line' });
    assert.equal(done.status, 200, done.text);
    assert.equal(done.json.approved, 1);
    assert.equal(done.json.skipped, 0);
    assert.match(done.json.message, /approved and allotted a quarter/);
    const got = done.json.allotments[0];
    assert.deepEqual([got.employee_name, got.quarter_number, got.colony_name, got.choice_no], ['Ravi Kumar', 'Q-101', 'Railway Colony A', 1], "Colony A is Ravi's 1st choice");
    quarterId = got.quarter_id;
    allotmentId = got.allotment_id;
    const rApp = (await as.employee.get(`/api/applications/${ravi.id}`)).json.application;
    assert.equal(rApp.status, 'allotted');
    assert.equal(rApp.decided_by_name, 'Super Admin');
    assert.equal(rApp.remarks, 'top of the line');
    const after = (await as.admin.get('/api/approval-queue?type=III')).json;
    assert.equal(after.entries.length, 1);
    assert.equal(after.entries[0].rank, 1, 'the line moved up');
    assert.equal(after.entries[0].application.id, meena);
    assert.equal(after.approved_waiting, undefined, 'nobody is left approved-and-waiting: approval is the allotment');
    assert.equal((await as.admin.post('/api/approval-queue/approve', { application_ids: [ravi.id] })).status, 422, 'already approved');
  });

  test('the allotment made by the approval: order, statuses, queue', async () => {
    // there is no manual allotment: the only way is the approval
    for (const who of ['admin', 'super']) assert.equal((await as[who].post(`/api/quarters/${quarterId}/offer`, { waiting_list_entry_id: 1 })).status, 404);

    assert.equal((await as.clerk.get(`/api/quarters/${quarterId}`)).json.quarter.status, 'allotted');
    // Ravi leaves the queue; Meena is now rank 1
    const wl = await as.admin.get('/api/approval-queue?type=III');
    assert.equal(wl.json.entries.length, 1);
    assert.equal(wl.json.entries[0].rank, 1);
    assert.equal((await as.employee.get(`/api/applications/${ravi.id}`)).json.application.status, 'allotted');

    const detail = await as.employee.get(`/api/allotments/${allotmentId}`);
    assert.equal(detail.json.allotment.status, 'accepted', 'allotted directly: nothing for the employee to accept or reject');
    assert.ok(detail.json.allotment.responded_at, 'no pending response');
    assert.equal(detail.json.certificates.length, 1);
    assert.equal(detail.json.certificates[0].type, 'allotment_order');
    assert.match(detail.json.certificates[0].number, /^AO\/\d{4}\/\d{5}$/);

    // the order HTML is rendered with the quarter details, and is access controlled
    const html = await as.employee.get(`/api/certificates/${detail.json.certificates[0].id}/view`);
    assert.equal(html.status, 200);
    assert.match(html.text, /Allotment Order/);
    assert.match(html.text, /Q-101/);
    assert.equal((await as.employee2.get(`/api/certificates/${detail.json.certificates[0].id}/view`)).status, 403);
    assert.equal((await as.employee2.get(`/api/allotments/${allotmentId}`)).status, 403);
  });

  test('no accept / reject step: the quarter is allotted directly; possession comes only with the signed possession slip', async () => {
    for (const decision of ['accept', 'reject']) {
      assert.equal((await as.employee.post(`/api/allotments/${allotmentId}/respond`, { decision })).status, 404, 'the employee has no response to give');
    }
    assert.equal((await as.clerk.get(`/api/quarters/${quarterId}`)).json.quarter.status, 'allotted');
    // the clerk no longer records possession: there is no such button any more
    assert.equal((await as.clerk.post(`/api/allotments/${allotmentId}/possession`)).status, 404);

    // 1. the employee asks for the possession slip (the forms); the forms are checked
    const url = '/api/possession-requests';
    const opts = (await as.employee.get(`${url}/options`)).json;
    assert.equal(opts.allotments.length, 1);
    assert.equal(opts.allotments[0].id, allotmentId);
    for (const [over, field] of [[{ no_own_house: false }, 'no_own_house'], [{ undertaking_accepted: false }, 'undertaking_accepted'], [{ aadhaar_no: '123' }, 'aadhaar_no'], [{ pf_no: '' }, 'pf_no'],
      [{ hra_status: 'in_quarter' }, 'held_quarter_type'], [{ garage_no: 'G-5' }, 'garage_at'], [{ father_name: '' }, 'father_name']]) {
      const r = await as.employee.form(url, toForm({ allotment_id: allotmentId, ...slipBody(over) }));
      assert.equal(r.status, 422, field);
      assert.ok(r.json.errors[field], field);
    }
    assert.equal((await as.employee2.form(url, toForm({ allotment_id: allotmentId, ...slipBody() }))).status, 404, 'only the allottee asks');
    assert.equal((await as.super.form(url, toForm({ allotment_id: allotmentId, ...slipBody() }))).status, 403);
    const asked = await as.employee.form(url, toForm({ allotment_id: allotmentId, ...slipBody() }));
    assert.equal(asked.status, 201, asked.text);
    const id = asked.json.id;
    assert.equal((await as.employee.form(url, toForm({ allotment_id: allotmentId, ...slipBody() }))).status, 422, 'one request per quarter');
    assert.equal((await as.clerk.get(`/api/allotments/${allotmentId}`)).json.possession_request.status, 'submitted');
    assert.equal((await as.employee2.get(`${url}/${id}`)).status, 403);
    const queue = (await as.estate.get(`${url}?status=submitted`)).json;
    assert.ok(queue.data.some((r) => r.id === id), 'it waits on the SSE/Estate dashboard');
    assert.equal(queue.counts.submitted >= 1, true);
    assert.equal((await as.employee.get(url)).json.data.length, 1, 'the employee sees only their own');

    // 2. only the SSE/Estate reviews (not the clerk, not the super admin); a rejection needs a reason; the employee corrects and asks again
    for (const who of ['employee', 'clerk', 'super']) {
      assert.equal((await as[who].post(`${url}/${id}/approve`, {})).status, 403, `${who} cannot approve`);
      assert.equal((await as[who].post(`${url}/${id}/sign`, CHARGES)).status, 403, `${who} cannot sign`);
    }
    assert.equal((await as.estate.post(`${url}/${id}/reject`, {})).status, 422, 'a reason is needed');
    assert.equal((await as.estate.post(`${url}/${id}/reject`, { remarks: 'PF number does not match the pay slip' })).status, 200);
    let d = (await as.employee.get(`${url}/${id}`)).json;
    assert.equal(d.request.status, 'rejected');
    assert.match(d.request.reject_reason, /PF number/);
    assert.equal(d.can_edit, true);
    assert.equal((await as.employee.form(`${url}/${id}/resubmit`, toForm({ ...slipBody({ pf_no: 'PF778800' }) }))).status, 200);
    d = (await as.estate.get(`${url}/${id}`)).json;
    assert.equal(d.request.status, 'submitted');
    assert.equal(d.form.pf_no, 'PF778800');
    assert.equal(d.request.reject_reason, null);

    // 3. approve; the slip cannot be signed without charges or without a signature of the SSE/Estate
    assert.equal((await as.estate.post(`${url}/${id}/sign`, CHARGES)).status, 422, 'approve first');
    assert.equal((await as.estate.post(`${url}/${id}/approve`, {})).status, 200);
    assert.equal((await as.employee.raw(`${url}/${id}/pdf`)).status, 403, 'the employee gets the slip only after it is signed');
    const draft = await as.estate.raw(`${url}/${id}/pdf`);
    assert.equal(draft.status, 200, 'the SSE/Estate sees the draft');
    await as.estate.del('/api/signature');
    const noSig = await as.estate.post(`${url}/${id}/sign`, CHARGES);
    assert.equal(noSig.status, 422);
    assert.match(noSig.json.message, /signature/i);
    assert.equal((await as.estate.put('/api/signature', { image: 'data:image/png;base64,AAAA' })).status, 422, 'a real PNG only');
    assert.equal((await as.estate.put('/api/signature', { image: PNG_1PX })).status, 200);
    assert.equal((await as.employee.put('/api/signature', { image: PNG_1PX })).status, 403, 'only the SSE/Estate has a signature');
    for (const [over, field] of [[{ keys_from: undefined }, 'keys_from'], [{ keys_from: 'nobody' }, 'keys_from'], [{ keys_on: undefined }, 'keys_on'], [{ keys_on: '2999-01-01' }, 'keys_on']]) {
      const r = await as.estate.post(`${url}/${id}/sign`, { ...CHARGES, signature: PNG_1PX, ...over });
      assert.equal(r.status, 422, `keys: ${JSON.stringify(over)}`);
      assert.ok(r.json.errors?.[field], `error on ${field}`);
    }
    const noCharges = await as.estate.post(`${url}/${id}/sign`, { ...CHARGES, rent: '' });
    assert.equal(noCharges.status, 422);
    assert.ok(noCharges.json.errors.rent);
    assert.equal((await as.estate.get(`/api/allotments/${allotmentId}`)).json.allotment.status, 'accepted', 'no possession before the signature');

    // 4. sign: slip number, possession recorded, quarter occupied
    // a signature drawn on the slip must be a real PNG; the good one is used for this slip
    const badDrawn = await as.estate.post(`${url}/${id}/sign`, { ...CHARGES, signature: 'data:image/png;base64,AAAA' });
    assert.equal(badDrawn.status, 422); assert.ok(badDrawn.json.errors.signature);
    const signed = await as.estate.post(`${url}/${id}/sign`, { ...CHARGES, signature: PNG_1PX });
    assert.equal(signed.status, 200, signed.text);
    assert.match(signed.json.slip_no, /^1-EO\/Possession\/\d{4}\/\d{3}$/);
    assert.equal((await as.estate.post(`${url}/${id}/sign`, CHARGES)).status, 422, 'signed once');
    d = (await as.employee.get(`${url}/${id}`)).json;
    assert.equal(d.request.status, 'signed');
    assert.equal(d.request.signed_by, 'A. K. Sharma');
    assert.equal(d.request.charges.rent, 1250);
    assert.match(d.request.verification_code, /^[A-Z0-9]{10}$/);
    const pdf = await as.employee.raw(`${url}/${id}/pdf`);
    assert.equal(pdf.status, 200, 'the signed slip is in the employee\'s hands');
    assert.match(pdf.headers.get('content-type'), /application\/pdf/);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    assert.match(pdf.headers.get('content-disposition'), /^inline/);
    assert.match((await as.employee.raw(`${url}/${id}/pdf?download=1`)).headers.get('content-disposition'), /^attachment/, 'the profile has a download button');
    const mine = (await as.employee.get(url)).json.data.find((x) => x.id === id);
    assert.equal(mine.status, 'signed', 'the signed slip is listed for the profile page');
    assert.ok(mine.slip_no);
    assert.equal((await as.employee2.raw(`${url}/${id}/pdf`)).status, 403);
    assert.equal((await as.employee.raw(`${url}/${id}/forms-pdf`)).status, 200);
    const ver = await fetch(`${base}/api/verify/possession/${d.request.verification_code}`).then((r) => r.json());
    assert.equal(ver.valid, true);
    assert.equal(ver.slip_no, signed.json.slip_no);
    assert.equal(ver.employee_name, 'Ravi Kumar');
    assert.equal((await fetch(`${base}/api/verify/possession/ZZZZZZZZZZ`).then((r) => r.json())).valid, false);

    const q = (await as.clerk.get(`/api/quarters/${quarterId}`)).json;
    assert.equal(q.quarter.status, 'occupied');
    assert.equal(q.quarter.occupant_name, 'Ravi Kumar');
    assert.equal(q.occupancies.length, 1);
    assert.equal(q.occupancies[0].is_current, true);
    assert.equal(q.occupancies[0].start_date, new Date().toLocaleDateString('en-CA'), 'a date in the future counts as today');
    const certs = (await as.employee.get(`/api/allotments/${allotmentId}`)).json.certificates.map((c) => c.type).sort();
    assert.deepEqual(certs, ['allotment_order', 'occupancy_certificate', 'possession_letter']);
    assert.equal((await as.employee.get('/api/profile')).json.profile.has_active_allotment, true);
    assert.equal((await as.employee.get(`${url}/options`)).json.can_apply, false, 'holds a quarter now');
  });

  test('nothing can be accepted or rejected for an allotment; the next quarter stays vacant until someone is approved', async () => {
    assert.equal((await as.employee2.post(`/api/allotments/${allotmentId}/respond`, { decision: 'reject' })).status, 404);
    assert.equal((await as.clerk.get('/api/allotments?status=rejected')).json.data.length, 0, 'no rejected allotments any more');
    const q102 = (await as.clerk.get('/api/quarters?q=Q-102')).json.data[0];
    assert.equal(q102.status, 'vacant', 'untouched until the admin approves someone');
  });

  test('vacation: only eligible allotments; clearance steps must run in order by the right department', async () => {
    assert.equal((await as.employee2.get('/api/vacations/options')).json.allotments.length, 0);
    const opts = await as.employee.get('/api/vacations/options');
    assert.equal(opts.json.allotments.length, 1);
    assert.deepEqual(opts.json.triggers.map((t) => t.value), ['retirement', 'transfer', 'death', 'eviction'], 'the four reasons of the form');
    assert.equal(opts.json.employee.name, 'Ravi Kumar', 'the form is pre-filled from the profile');
    assert.equal(opts.json.allotments[0].quarter_type, 'III');

    // the Quarter Vacation Form: every field is checked
    const bad = async (over, field, why) => {
      const r = await as.employee.post('/api/vacations', { allotment_id: allotmentId, ...vacationForm(over) });
      assert.equal(r.status, 422, why);
      assert.ok(r.json.errors[field], `${field}: ${why}`);
    };
    await bad({ no_unauthorized_construction: false }, 'no_unauthorized_construction', 'the certificate must be ticked');
    for (const f of ['allotted_on_account_of', 'office_address', 'bill_unit_no', 'bill_preparing_authority', 'pf_account_no', 'aadhaar_no', 'igl_noc', 'postal_address']) await bad({ [f]: '' }, f, `${f} is required`);
    for (const a of ['123', '234567890123', '034567890124', '999999999999', 'abcdefghijkl']) await bad({ aadhaar_no: a }, 'aadhaar_no', `Aadhaar "${a}" is not valid`);
    await bad({ pf_account_no: 'PF 12#' }, 'pf_account_no', 'tidy P.F. number');
    await bad({ transfer_status: 'maybe' }, 'transfer_status', 'never / transferred');
    await bad({ transfer_status: 'transferred' }, 'transferred_on', 'a transfer needs its dates');
    await bad({ transfer_status: 'transferred', transferred_on: '2029-12-01', relieved_on: '2029-12-10' }, 'relieved_shift', 'FN / AN');
    await bad({ trigger: 'eviction', reason: '' }, 'reason', 'an eviction needs the reason (court case)');
    await bad({ electric_checked_by: 'SSE/Elec/NDLS' }, 'electric_checked_on', 'the electric check needs its date');
    await bad({ requested_vacation_date: 'tomorrow' }, 'requested_vacation_date', 'a real date');

    assert.equal((await as.employee2.post('/api/vacations', { allotment_id: allotmentId, ...vacationForm() })).status, 403);
    assert.equal((await as.employee.post('/api/vacations', { allotment_id: allotmentId, ...vacationForm({ trigger: 'bogus' }) })).status, 422);
    const created = await as.employee.post('/api/vacations', { allotment_id: allotmentId, ...vacationForm() });
    assert.equal(created.status, 201, created.text);
    vacationId = created.json.id;
    const form = (await as.employee.get(`/api/vacations/${vacationId}`)).json.form;
    assert.equal(form.aadhaar_no, '234567890124');
    assert.equal(form.quarter_type, 'III');
    assert.equal(form.employee.name, 'Ravi Kumar', 'the employee details are kept with the request');
    assert.equal(form.employee.hrms_id, 'HR1001');
    assert.equal((await as.employee.post('/api/vacations', { allotment_id: allotmentId, ...vacationForm({ aadhaar_no: '2345 6789 0124' }) })).status, 422, 'still one request per allotment');
    assert.equal((await as.employee.post('/api/vacations', { allotment_id: allotmentId, ...vacationForm() })).status, 422, 'no duplicate vacation');

    assert.equal((await as.clerk.get(`/api/quarters/${quarterId}`)).json.quarter.status, 'vacation_pending');
    const v = (await as.employee.get(`/api/vacations/${vacationId}`)).json;
    assert.deepEqual(v.clearances.map((c) => c.step), ['works', 'power', 'estate']);
    assert.equal(v.vacation.current_step, 'works');
    assert.equal((await as.employee2.get(`/api/vacations/${vacationId}`)).status, 403);

    // the Quarter Vacation Form + Inventory Form as a PDF: the owner and staff only
    const vpdf = await as.employee.raw(`/api/vacations/${vacationId}/pdf`);
    assert.equal(vpdf.status, 200);
    assert.match(vpdf.headers.get('content-type'), /application\/pdf/);
    assert.equal(Buffer.from(await vpdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
    assert.equal((await as.clerk.raw(`/api/vacations/${vacationId}/pdf`)).status, 200);
    assert.equal((await as.employee2.raw(`/api/vacations/${vacationId}/pdf`)).status, 403);

    // the first step is SSE/Works' (a clerk-level desk), not the clerk's and not yet SSE/Estate's
    assert.equal((await as.works.get('/api/auth/me')).json.badges.clearances_for_me, 1);
    assert.equal((await as.clerk.get('/api/auth/me')).json.badges.clearances_for_me, 0);
    assert.equal((await as.super.get('/api/auth/me')).json.badges.clearances_for_me, 0, 'SSE/Estate comes last');
    assert.equal((await as.clerk.post(`/api/vacations/${vacationId}/act`, { step: 'works', decision: 'approve' })).status, 403, 'the clerk does not do the inspection');

    // the Inventory Form is part of the inspection
    const noInv = await as.works.post(`/api/vacations/${vacationId}/act`, { step: 'works', decision: 'approve' });
    assert.equal(noInv.status, 422);
    assert.match(noInv.json.message, /Inventory Form/);
    assert.equal((await as.works.post(`/api/vacations/${vacationId}/act`, { step: 'works', decision: 'approve', inventory: { items: [{ name: 'SPACESHIP', quantity: 1, condition: 'good' }] } })).status, 422, 'items come from the printed list');
    assert.equal((await as.works.post(`/api/vacations/${vacationId}/act`, { step: 'works', decision: 'approve', inventory: { items: [{ name: 'FAN', quantity: 1, condition: 'broken' }] } })).status, 422, 'good / damaged / missing');
    assert.equal((await as.works.post(`/api/vacations/${vacationId}/act`, { step: 'works', decision: 'approve', inventory: { items: [{ name: 'FAN', quantity: -1, condition: 'good' }] } })).status, 422);
    assert.equal((await as.employee.get(`/api/vacations/${vacationId}`)).json.inventory, null, 'nothing saved by the refused attempts');
    assert.equal((await as.power.get('/api/auth/me')).json.badges.clearances_for_me, 0);

    // wrong department / wrong order
    assert.equal((await as.power.post(`/api/vacations/${vacationId}/act`, { step: 'works', decision: 'approve' })).status, 403);
    assert.equal((await as.power.post(`/api/vacations/${vacationId}/act`, { step: 'power', decision: 'approve', meter_reading: 100 })).status, 422, 'not the current step');
    assert.equal((await as.employee.post(`/api/vacations/${vacationId}/act`, { step: 'works', decision: 'approve' })).status, 403);
    assert.equal((await as.works.get(`/api/vacations?mine_to_action=1`)).json.data.length, 1);
    assert.equal((await as.power.get(`/api/vacations?mine_to_action=1`)).json.data.length, 0);
  });

  test('three-step clearance completes: NOC set issued, quarter vacant, occupancy closed', async () => {
    const act = (who, step, extra = {}) => as[who].post(`/api/vacations/${vacationId}/act`, { step, decision: 'approve', ...extra });
    assert.equal((await act('works', 'works', { has_damage: true, remarks: 'Minor', inventory: inventoryOk() })).status, 200);
    const noMeter = await act('power', 'power', { dues_amount: 0 });
    assert.equal(noMeter.status, 422, 'the bill needs the meter reading');
    assert.ok(noMeter.json.errors.meter_reading);
    assert.equal((await act('power', 'power', { meter_reading: 1234.5, dues_amount: 0 })).status, 200);

    let v = (await as.employee.get(`/api/vacations/${vacationId}`)).json;
    assert.equal(v.inventory.items.length, INVENTORY_ITEMS.length, 'the whole Inventory Form is kept');
    assert.equal(v.inventory.filled_by, 'SSE Works Desk');
    assert.equal(v.clearances.find((c) => c.step === 'works').has_damage, true);
    assert.equal(v.vacation.status, 'in_clearance');
    assert.equal(v.vacation.current_step, 'estate');
    assert.equal(v.certificates.length, 1); // the electrical clearance of SSE/Power
    const clerkStep = v.clearances.find((c) => c.step === 'works');
    assert.equal(clerkStep.has_damage, true);
    assert.equal(clerkStep.handler_name, 'SSE Works Desk');

    // SSE/Estate signs and receives the keys; nobody else (not even the super admin), and not without the keys
    assert.equal((await act('super', 'estate', { keys_received: true })).status, 403, 'the super admin (Sr. DEN/Estate) does not do the SSE/Estate step');
    assert.equal((await act('power', 'estate', { keys_received: true })).status, 403);
    assert.equal((await act('clerk', 'estate', { keys_received: true })).status, 403);
    const noKeys = await act('estate', 'estate', { remarks: 'Handed over' });
    assert.equal(noKeys.status, 422);
    assert.ok(noKeys.json.errors.keys_received);
    assert.equal((await act('estate', 'estate', { remarks: 'Handed over', keys_received: true })).status, 200);

    v = (await as.employee.get(`/api/vacations/${vacationId}`)).json;
    assert.equal(v.vacation.status, 'completed');
    assert.equal(v.vacation.current_step, null);
    assert.deepEqual(v.certificates.map((c) => c.type).sort(),
      ['electrical_clearance', 'handover_certificate', 'no_due_certificate', 'vacation_noc']);
    assert.ok(v.vacation.keys_received_on, 'the day the keys were received is kept');

    const q = (await as.clerk.get(`/api/quarters/${quarterId}`)).json;
    assert.equal(q.quarter.status, 'vacant');
    assert.equal(q.quarter.current_occupant_id, null);
    assert.equal(q.occupancies[0].is_current, false);
    assert.ok(q.occupancies[0].end_date);
    assert.equal((await as.employee.get('/api/profile')).json.profile.has_active_allotment, false);
    assert.equal((await as.employee.get(`/api/allotments/${allotmentId}`)).json.allotment.status, 'vacated');

    // can't act again on a completed request
    assert.equal((await act('estate', 'estate', { keys_received: true })).status, 422);

    // employee sees all 7 certificates of the chain; another employee sees none
    const certs = await as.employee.get('/api/certificates');
    assert.equal(certs.json.meta.total, 7);
    // Meena has no quarter yet, so she has no certificates - none of Ravi's leak to her
    const meenaCerts = (await as.employee2.get('/api/certificates')).json;
    assert.equal(meenaCerts.meta.total, 0);
    const noc = certs.json.data.find((c) => c.type === 'vacation_noc');
    const html = await as.employee.get(`/api/certificates/${noc.id}/view`);
    assert.match(html.text, /No Objection Certificate/);
    const dl = await fetch(`${base}/api/certificates/${noc.id}/download`, { headers: { cookie: '' } });
    assert.equal(dl.status, 401);
    assert.equal((await as.employee.get('/api/certificates?type=vacation_noc')).json.data.length, 1);
  });

  test('a rejected clearance stops the workflow', async () => {
    // The new employee (5 yrs, eligible for Type-III) goes the full way to a vacation request ...
    const nu = client();
    await nu.login('new@rqms.test', 'secret123');
    const fd = new FormData();
    fd.append('preferred_quarter_type', 'III'); fd.append('colony_1', 'Railway Colony A');
    const app = await nu.form('/api/applications', fd);
    assert.equal(app.status, 201, app.text);
    assert.equal((await as.clerk.post(`/api/applications/${app.json.id}/verify`)).status, 200);
    const detail = (await nu.get(`/api/applications/${app.json.id}`)).json.application;
    assert.equal(detail.status, 'forwarded', 'eligible + verified by the clerk -> forwarded to the admin automatically');
    assert.equal(detail.priority_score, 5); // GENERAL 0 + seniority 5
    assert.equal(detail.rank, 2, 'Meena (35 pts) is ahead of the new employee (5 pts)');
    const approve = await as.admin.post('/api/approval-queue/approve', { application_ids: [app.json.id] });
    assert.equal(approve.status, 200, approve.text);
    assert.equal(approve.json.allotments[0].quarter_number, 'Q-101', 'the first vacant Type-III quarter of his colony (Ravi vacated Q-101 earlier)');
    assert.equal(approve.json.allotments[0].colony_name, 'Railway Colony A');
    const offer = { json: { id: approve.json.allotments[0].allotment_id } };
    await possessionViaSlip(nu, offer.json.id);
    const vac = await nu.post('/api/vacations', { allotment_id: offer.json.id, ...vacationForm({ trigger: 'voluntary', requested_vacation_date: '2031-05-05' }) });
    assert.equal(vac.status, 201, vac.text);

    // ... and the clerk rejects at inspection.
    const rej = await as.works.post(`/api/vacations/${vac.json.id}/act`, { step: 'works', decision: 'reject', remarks: 'Heavy damage' });
    assert.equal(rej.status, 200);
    const v = (await nu.get(`/api/vacations/${vac.json.id}`)).json;
    assert.equal(v.vacation.status, 'rejected');
    assert.equal(v.clearances[0].status, 'rejected');
    assert.equal(v.clearances[1].status, 'pending');
    assert.equal(v.certificates.length, 0);
    // nothing further can be done, and the quarter is not freed: the employee still lives there (it is no longer "vacation pending")
    assert.equal((await as.power.post(`/api/vacations/${vac.json.id}/act`, { step: 'power', decision: 'approve', meter_reading: 1 })).status, 422);
    const quarterId = approve.json.allotments[0].quarter_id;
    assert.equal((await as.clerk.get(`/api/quarters/${quarterId}`)).json.quarter.status, 'occupied');
    assert.equal(v.vacation.current_step, null);
    // the employee is told why and may apply again; the first desk is told about the new request
    const mails = (await nu.get('/api/notifications')).json.data;
    assert.ok(mails.some((n) => n.event === 'vacation_rejected' && /Heavy damage/.test(n.message)), 'the employee gets the reason');
    assert.ok((await nu.get('/api/vacations/options')).json.allotments.some((a) => a.id === offer.json.id), 'offered again after a rejection');
    const again = await nu.post('/api/vacations', { allotment_id: offer.json.id, ...vacationForm({ trigger: 'voluntary', requested_vacation_date: '2031-05-06' }) });
    assert.equal(again.status, 201, again.text);
    assert.equal((await nu.post('/api/vacations', { allotment_id: offer.json.id, ...vacationForm() })).status, 422, 'one open request at a time');
    assert.equal((await as.clerk.get(`/api/quarters/${quarterId}`)).json.quarter.status, 'vacation_pending');
    assert.equal((await as.works.get('/api/vacations?mine_to_action=1')).json.data.some((r) => r.id === again.json.id), true);
    // rejected again: back to occupied, and the allotment page shows the latest request
    assert.equal((await as.works.post(`/api/vacations/${again.json.id}/act`, { step: 'works', decision: 'reject', remarks: 'Still damaged' })).status, 200);
    assert.equal((await as.clerk.get(`/api/quarters/${quarterId}`)).json.quarter.status, 'occupied');
    assert.equal((await nu.get(`/api/allotments/${offer.json.id}`)).json.vacation_request.id, again.json.id);
  });
});

describe('vacating the government quarter named in the profile', () => {
  test('an employee who lives in a government quarter (no allotment in the system) vacates it through the same clearance', async () => {
    const e2 = as.employee2;
    const profile = async (set) => pool.query(`UPDATE employee_profiles SET ${set} WHERE employee_id = 'EMP1002'`);
    const own = (over = {}) => ({ quarter_type: 'II', colony_name: 'Railway Colony Z', quarter_number: 'Z-9', ...over });
    try {
      // a private address: nothing to vacate
      assert.equal((await e2.get('/api/vacations/options')).json.own_quarter, null);
      assert.equal((await e2.post('/api/vacations', { ...vacationForm(), own_quarter: own() })).status, 403);

      await profile("address_type = 'govt_quarter', quarter_type = 'II', quarter_colony = 'Railway Colony Z', quarter_number = 'Z-9'");
      const opts = (await e2.get('/api/vacations/options')).json;
      assert.deepEqual(opts.own_quarter, { quarter_type: 'II', colony_name: 'Railway Colony Z', quarter_number: 'Z-9' });
      assert.equal((await e2.post('/api/vacations', vacationForm())).status, 422, 'a quarter has to be chosen');
      assert.equal((await e2.post('/api/vacations', { ...vacationForm(), own_quarter: own({ quarter_type: 'IX' }) })).status, 422);
      const made = await e2.post('/api/vacations', { ...vacationForm(), own_quarter: own() });
      assert.equal(made.status, 201, made.text);
      assert.equal((await e2.post('/api/vacations', { ...vacationForm(), own_quarter: own() })).status, 422, 'one open request for it');
      assert.equal((await e2.get('/api/vacations/options')).json.own_quarter, null);

      const v = (await e2.get(`/api/vacations/${made.json.id}`)).json;
      assert.equal(v.quarter.quarter_number, 'Z-9');
      assert.equal(v.quarter.id, null, 'not in the quarter master');
      assert.equal(v.allotment, null);
      assert.equal(v.form.colony_name, 'Railway Colony Z');
      assert.equal(v.form.declared_in_profile, true);
      assert.deepEqual(v.clearances.map((c) => c.step), ['works', 'power', 'estate']);
      assert.equal((await e2.raw(`/api/vacations/${made.json.id}/pdf`)).status, 200);
      assert.ok((await as.works.get('/api/vacations?mine_to_action=1')).json.data.some((r) => r.id === made.json.id && r.quarter_number === 'Z-9'));

      // rejected at the inspection: she may apply again, this time for a quarter that is in the quarter master
      const noReason = await as.works.post(`/api/vacations/${made.json.id}/act`, { step: 'works', decision: 'reject' });
      assert.equal(noReason.status, 422, 'a rejection gives its reason');
      assert.ok(noReason.json.errors.remarks);
      assert.equal((await as.works.post(`/api/vacations/${made.json.id}/act`, { step: 'works', decision: 'reject', remarks: 'Not as described' })).status, 200);
      const [[qm]] = await pool.query("SELECT id, quarter_number, colony_name, quarter_type FROM quarters WHERE status = 'vacant' ORDER BY id DESC LIMIT 1");
      await pool.query("UPDATE quarters SET status = 'occupied' WHERE id = ?", [qm.id]);
      await profile(`quarter_type = '${qm.quarter_type}', quarter_colony = '${qm.colony_name}', quarter_number = '${qm.quarter_number}'`);
      const again = await e2.post('/api/vacations', { ...vacationForm(), own_quarter: { quarter_type: qm.quarter_type, colony_name: qm.colony_name, quarter_number: qm.quarter_number } });
      assert.equal(again.status, 201, again.text);
      assert.equal((await e2.get(`/api/vacations/${again.json.id}`)).json.quarter.id, qm.id, 'linked to the quarter master');
      assert.equal((await pool.query('SELECT status FROM quarters WHERE id = ?', [qm.id]))[0][0].status, 'vacation_pending');

      const act = (who, step, extra = {}) => as[who].post(`/api/vacations/${again.json.id}/act`, { step, decision: 'approve', ...extra });
      const inv = inventoryOk();
      inv.items[1].condition = 'missing'; // REGULATOR is missing, yet the box "all complete" was ticked
      assert.equal((await act('works', 'works', { inventory: inv })).status, 200);
      assert.equal((await e2.get(`/api/vacations/${again.json.id}`)).json.inventory.all_complete, false, 'a missing fitting means the list is not complete');
      assert.equal((await e2.get(`/api/vacations/${again.json.id}`)).json.is_owner, true);
      assert.equal((await as.power.get(`/api/vacations/${again.json.id}`)).json.is_owner, false);
      assert.equal((await act('power', 'power', { meter_reading: 10, dues_amount: 0 })).status, 200);
      assert.equal((await act('estate', 'estate', { keys_received: true })).status, 200);
      const done = (await e2.get(`/api/vacations/${again.json.id}`)).json;
      assert.equal(done.vacation.status, 'completed');
      assert.equal(done.certificates.length, 4);
      assert.equal((await pool.query('SELECT status FROM quarters WHERE id = ?', [qm.id]))[0][0].status, 'vacant', 'the quarter is free again');
    } finally {
      await pool.query("DELETE FROM vacation_requests WHERE employee_profile_id = (SELECT id FROM employee_profiles WHERE employee_id = 'EMP1002') AND allotment_id IS NULL");
      await profile("address_type = 'private', quarter_type = NULL, quarter_colony = NULL, quarter_number = NULL");
    }
  });
});

describe('retirement, reports, audit, notifications', () => {
  test('upcoming retirees, record retirement, retention cycle accrues overstay penalty', async () => {
    // make Meena retire 10 days ago, with a 5-day retention so she is overstaying
    await pool.query("UPDATE employee_profiles SET retirement_date = DATE_SUB(CURDATE(), INTERVAL 10 DAY) WHERE employee_id = 'EMP1002'");
    // and a clerk retiring in 30 days (upcoming list)
    await pool.query("UPDATE employee_profiles SET retirement_date = DATE_ADD(CURDATE(), INTERVAL 30 DAY) WHERE employee_id = 'CLK2001'");

    const before = await as.estate.get('/api/retirements');
    assert.equal(before.status, 200);
    const clerkRow = before.json.upcoming.find((u) => u.employee_id === 'CLK2001');
    assert.ok(clerkRow);
    assert.equal(clerkRow.days_until, 30);
    assert.equal((await as.estate.get('/api/dashboard')).json.stats.retiring_60d, 0);

    const meena = (await pool.query("SELECT id FROM employee_profiles WHERE employee_id = 'EMP1002'"))[0][0].id;
    // meena's retirement date is in the past -> not "upcoming"; record directly with retention
    assert.equal((await as.admin.post('/api/retirements', { employee_profile_id: meena, grant_retention: true })).status, 201);
    assert.equal((await as.admin.post('/api/retirements', { employee_profile_id: 99999 })).status, 422);
    assert.equal((await as.admin.post('/api/retirements', { employee_profile_id: clerkRow.id, grant_retention: false })).status, 201);

    // shorten Meena's retention window so she is overstaying by 4 days
    await pool.query("UPDATE retirement_records SET retention_expiry_date = DATE_SUB(CURDATE(), INTERVAL 4 DAY) WHERE employee_profile_id = ?", [meena]);

    assert.equal((await as.clerk.post('/api/retirements/run-cycle')).status, 403, 'the clerk has no access to retirements');
    const run = await as.admin.post('/api/retirements/run-cycle');
    assert.equal(run.status, 200);
    assert.match(run.json.message, /processed 1 record/);

    const after = await as.estate.get('/api/retirements');
    const rec = after.json.data.find((r) => r.employee_id === 'EMP1002');
    assert.equal(rec.status, 'overstaying');
    assert.equal(rec.overstay_days, 4);
    assert.equal(rec.penalty_amount, 1000); // 4 days x 250
    assert.equal(after.json.data[0].employee_id, 'EMP1002', 'overstaying sorts first');
  });

  test('reports, audit trail and notifications', async () => {
    const r = await as.estate.get('/api/reports');
    assert.equal(r.status, 200);
    assert.ok(r.json.application_status.rejected >= 1);
    assert.equal(r.json.vacation_status.completed, 1);
    assert.ok(r.json.type_wise.III);

    const audit = await as.super.get('/api/audit?action=vacation');
    assert.equal(audit.status, 200);
    assert.ok(audit.json.data.length >= 5);
    assert.ok(audit.json.actions.includes('allotment.offer'));
    assert.ok(audit.json.data.every((l) => l.action.includes('vacation')));
    const login = (await as.super.get('/api/audit?action=auth.login')).json.data[0];
    assert.ok(login.user_name);
    assert.equal(login.ip_address !== null, true);
    assert.equal((await as.estate.get('/api/audit')).status, 403);

    const mine = await as.employee.get('/api/notifications');
    assert.ok(mine.json.meta.total > 0);
    assert.equal(mine.json.is_admin, false);
    const everyone = await as.admin.get('/api/notifications?channel=whatsapp');
    assert.equal(everyone.json.is_admin, true);
    assert.ok(everyone.json.data.every((n) => n.channel === 'whatsapp'));
  });

  test('logout invalidates the session; deactivated users are locked out', async () => {
    const c = client();
    await c.login('works@rqms.test');
    assert.equal((await c.get('/api/dashboard')).status, 200);
    assert.equal((await c.post('/api/auth/logout')).status, 200);
    assert.equal((await c.get('/api/dashboard')).status, 401);

    const users = (await as.super.get('/api/admin/users?q=Works')).json.data;
    const water = users[0];
    const upd = await as.super.put(`/api/admin/users/${water.id}`, { name: water.name, email: water.email, is_active: false, roles: water.roles.map((x) => x.id) });
    assert.equal(upd.status, 200, upd.text);
    assert.equal((await as.works.get('/api/dashboard')).status, 401, 'existing session is revoked');
    const attempt = await client().post('/api/auth/login', { email: 'works@rqms.test', password: 'password' });
    assert.equal(attempt.status, 422);
    assert.match(attempt.json.errors.email[0], /inactive/);
  });
});

describe('employee self-signup', () => {
  let hrmsCounter = 0;
  // the HRMS ID is asked at sign-up: Sita is PF7777, every other sign-up gets its own
  const form = (over = {}) => ({
    name: 'Sita Verma', email: 'sita@example.com', mobile: '9811111111',
    hrms_id: over.email ? `ZZ${String(++hrmsCounter).padStart(4, '0')}` : 'PF7777',
    password: 'longenough1', password_confirmation: 'longenough1', ...over,
  });

  test('public config advertises signup', async () => {
    const c = client();
    const r = await c.get('/api/auth/config');
    assert.equal(r.status, 200);
    assert.equal(r.json.signup, true);
  });

  test('registers an employee (no auto-login) who then signs in with the employee role only', async () => {
    const c = client();
    // try to smuggle in privileges: unknown fields must be ignored
    const superRole = (await as.super.get('/api/admin/roles')).json.roles.find((r) => r.slug === 'super_admin');
    const res = await c.post('/api/auth/register', form({ roles: [superRole.id], role: 'super_admin', is_active: true, permissions: ['users.manage'] }));
    assert.equal(res.status, 201, res.text);
    assert.match(res.json.message, /Please sign in/);
    assert.equal(res.json.user, undefined, 'registration returns no user / session');

    // signing up does NOT sign in
    assert.equal((await c.get('/api/dashboard')).status, 401);
    assert.equal((await c.get('/api/auth/me')).json.user, null);

    // password is stored hashed; phone stored normalised; account is active
    const [[row]] = await pool.query("SELECT password, mobile, is_active FROM users WHERE email = 'sita@example.com'");
    assert.notEqual(row.password, 'longenough1');
    assert.equal(row.mobile, '9811111111');
    assert.equal(row.is_active, 1);

    // now sign in: employee role only, no permissions, profile not started
    const me = await c.login('sita@example.com', 'longenough1');
    assert.deepEqual(me.user.roles, ['employee']);
    assert.deepEqual(me.user.permissions, []);
    assert.equal(me.user.name, 'Sita Verma');
    assert.equal(me.user.mobile, '9811111111');
    assert.equal(me.user.profile, null);
    assert.equal(me.user.profile_complete, false);
    assert.deepEqual(me.user.missing_profile_fields, [
      'HRMS ID', "Father's name", 'Date of birth', 'Current residence', 'Current address',
      'Designation', 'Department', 'Station',
      'Category', 'Service type', 'Grade pay', 'Pay level', 'Date of appointment', 'Date of joining in current pay', 'Service certificate', 'Payslip',
    ]);
    for (const url of ['/api/quarters', '/api/admin/users', '/api/audit', '/api/reports', '/api/approval-queue']) {
      assert.equal((await c.get(url)).status, 403, url);
    }

    const audit = (await as.super.get('/api/audit?action=auth.register')).json;
    assert.equal(audit.data.length, 1);
    assert.equal(audit.data[0].description, 'Employee self-registered');
  });

  test('profile must be completed first: cannot apply until it is, then everything unlocks', async () => {
    const c = client();
    await c.login('sita@example.com', 'longenough1');

    // 1. no profile at all
    const fd0 = new FormData();
    fd0.append('preferred_quarter_type', 'II'); fd0.append('colony_1', 'Railway Colony A');
    const blocked = await c.form('/api/applications', fd0);
    assert.equal(blocked.status, 422);
    assert.match(blocked.json.message, /complete your profile first/i);

    // 2. every field is required by the profile form
    const incomplete = await c.put('/api/profile', { name: 'Sita Verma', mobile: '9811111111', employee_id: 'EMP7777', category: 'GENERAL', service_type: 'non_essential' });
    assert.equal(incomplete.status, 422);
    for (const f of ['father_name', 'date_of_birth', 'address_type', 'designation', 'department', 'station', 'grade_pay', 'date_of_joining']) {
      assert.ok(incomplete.json.errors[f], `${f} is required`);
    }
    assert.ok(!incomplete.json.errors.employee_id && !incomplete.json.errors.retirement_date, 'employee id and retirement date are not required')
    assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, false);

    // 3. complete it
    const ok = await c.put('/api/profile', fullProfile({ name: 'Sita Verma', mobile: '9811111111', employee_id: 'EMP7777', hrms_id: 'PF7777' }));
    assert.equal(ok.status, 200, ok.text);
    const me = (await c.get('/api/auth/me')).json.user;
    assert.equal(me.profile_complete, true);
    assert.deepEqual(me.missing_profile_fields, []);
    assert.equal((await c.get('/api/profile')).json.profile_complete, true);

    // 4. now applying works, and login by the new employee ID works too
    const fd = new FormData();
    fd.append('preferred_quarter_type', 'II'); fd.append('colony_1', 'Railway Colony C');
    assert.equal((await c.form('/api/applications', fd)).status, 201);
    assert.equal((await client().post('/api/auth/login', { email: 'EMP7777', password: 'longenough1' })).status, 200, 'employee-id login works too');
  });

  test('signup details are carried into the profile; name/phone editable, email is not', async () => {
    const c = client();
    await c.login('sita@example.com', 'longenough1');
    const g = (await c.get('/api/profile')).json;
    assert.equal(g.user.name, 'Sita Verma');
    assert.equal(g.user.email, 'sita@example.com');
    assert.equal(g.user.mobile, '9811111111');

    // correcting name + phone through the profile works; an email in the payload is ignored
    const res = await c.put('/api/profile', fullProfile({ name: 'Sita K. Verma', mobile: '+91 98111-22222', employee_id: 'EMP7777', hrms_id: 'PF7777', email: 'hacker@example.com' }));
    assert.equal(res.status, 200, res.text);
    const after = (await c.get('/api/profile')).json.user;
    assert.equal(after.name, 'Sita K. Verma');
    assert.equal(after.mobile, '9811122222', 'stored as 10 digits');
    assert.equal(after.email, 'sita@example.com');
    await c.put('/api/profile', fullProfile({ name: 'Sita Verma', mobile: '9811111111', employee_id: 'EMP7777', hrms_id: 'PF7777' }));
  });

  test('profile sanity rules and the completeness rule', async () => {
    const c = client();
    await c.login('sita@example.com', 'longenough1');
    const base = { employee_id: 'EMP7777', hrms_id: 'PF7777', name: 'Sita Verma', mobile: '9811111111' };

    const early = await c.put('/api/profile', fullProfile({ ...base, retirement_date: isoYears(-6) }));
    assert.equal(early.status, 422);
    assert.match(early.json.errors.retirement_date[0], /after the date of joining/);
    const future = await c.put('/api/profile', fullProfile({ ...base, date_of_joining: isoYears(1), retirement_date: isoYears(30) }));
    assert.equal(future.status, 422);
    assert.match(future.json.errors.date_of_joining[0], /future/);
    // personal details
    const dobFuture = await c.put('/api/profile', fullProfile({ ...base, date_of_birth: isoYears(1) }));
    assert.equal(dobFuture.status, 422);
    assert.match(dobFuture.json.errors.date_of_birth[0], /in the past/);
    const joinBeforeBirth = await c.put('/api/profile', fullProfile({ ...base, date_of_birth: isoYears(-3), date_of_joining: isoYears(-5) }));
    assert.equal(joinBeforeBirth.status, 422);
    assert.match(joinBeforeBirth.json.errors.date_of_joining[0], /after the date of birth/);
    // date of appointment: required, a real date, after birth, not in the future, not after the joining in the current pay
    assert.ok((await c.put('/api/profile', fullProfile({ ...base, date_of_appointment: '' }))).json.errors.date_of_appointment, 'required');
    assert.ok((await c.put('/api/profile', fullProfile({ ...base, date_of_appointment: 'not-a-date' }))).json.errors.date_of_appointment);
    assert.match((await c.put('/api/profile', fullProfile({ ...base, date_of_appointment: isoYears(1) }))).json.errors.date_of_appointment[0], /cannot be in the future/);
    assert.match((await c.put('/api/profile', fullProfile({ ...base, date_of_appointment: isoYears(-4), date_of_joining: isoYears(-5) }))).json.errors.date_of_appointment[0], /cannot be after the date of joining/);
    assert.match((await c.put('/api/profile', fullProfile({ ...base, date_of_birth: isoYears(-3), date_of_appointment: isoYears(-5), date_of_joining: isoYears(-2) }))).json.errors.date_of_appointment[0], /after the date of birth/);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, date_of_appointment: isoYears(-5), date_of_joining: isoYears(-5) }))).status, 200, 'same day is fine');
    assert.ok((await c.put('/api/profile', fullProfile({ ...base, father_name: '' }))).json.errors.father_name);
    assert.ok((await c.put('/api/profile', fullProfile({ ...base, current_address: '   ' }))).json.errors.current_address);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, current_address: 'x'.repeat(501) }))).status, 422);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, grade_pay: '' }))).status, 422);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, grade_pay: -5 }))).status, 422);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, mobile: '123' }))).status, 422);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, category: 'XYZ' }))).status, 422);
    assert.equal((await c.put('/api/profile', fullProfile({ ...base, retirement_date: 'not-a-date' }))).status, 422);

    // a profile created before a field became mandatory (e.g. PF number) is treated as incomplete
    await pool.query("UPDATE employee_profiles SET hrms_id = NULL WHERE employee_id = 'EMP7777'");
    let me = (await c.get('/api/auth/me')).json.user;
    assert.equal(me.profile_complete, false);
    assert.deepEqual(me.missing_profile_fields, ['HRMS ID']);
    const fd = new FormData(); fd.append('preferred_quarter_type', 'II'); fd.append('colony_1', 'Railway Colony A');
    const blocked = await c.form('/api/applications', fd);
    assert.equal(blocked.status, 422);
    assert.match(blocked.json.message, /HRMS ID/);
    await c.put('/api/profile', fullProfile({ ...base }));
    me = (await c.get('/api/auth/me')).json.user;
    assert.equal(me.profile_complete, true);
  });

  test('colony list for the application form', async () => {
    assert.equal((await client().get('/api/colonies')).status, 401);
    const c = client();
    await c.login('sita@example.com', 'longenough1');
    const all = (await c.get('/api/colonies')).json.data;
    // (Colony Z was added to the inventory by the quarter-master test above)
    assert.deepEqual(all.map((x) => x.colony_name), ['Colony Z', 'Officers Enclave', 'Railway Colony A', 'Railway Colony B', 'Railway Colony C']);
    const typeIII = (await c.get('/api/colonies?type=III&station=NDLS')).json.data;
    assert.equal(typeIII.length, 1);
    assert.deepEqual(typeIII[0], { colony_name: 'Railway Colony A', quarters: 2, vacant: typeIII[0].vacant });
    const typeIV = (await c.get('/api/colonies?type=IV')).json.data;
    assert.deepEqual(typeIV.map((x) => [x.colony_name, x.quarters]), [['Colony Z', 1], ['Railway Colony B', 2]]);
    assert.equal((await c.get('/api/colonies?type=VI')).json.data.length, 0);
    // the employee's station is free text: it is matched against the quarter's station or division ("delhi" finds the Delhi division)
    const byText = (await c.get('/api/colonies?type=III&station=delhi')).json;
    assert.deepEqual(byText.data.map((x) => x.colony_name), ['Railway Colony A']);
    assert.equal(byText.station_matched, true);
    // a station nobody matches: every colony of the type is offered instead (and the form says so)
    const nowhere = (await c.get('/api/colonies?type=III&station=NOWHERE')).json;
    assert.deepEqual(nowhere.data.map((x) => x.colony_name), ['Railway Colony A']);
    assert.equal(nowhere.station_matched, false);
    // names and counts only - nothing about occupants
    assert.deepEqual(Object.keys(all[0]).sort(), ['colony_name', 'quarters', 'vacant']);
  });

  test('applying with up to 5 colonies in priority order', async () => {
    const c = client();
    await c.login('sita@example.com', 'longenough1');
    // colonies must come from the quarter master: give Type III five more colonies for this test (removed again at the end)
    const extra = ['Saket', 'Hauz Khas', 'Connaught Place', 'Lodhi Colony', 'Karol Bagh', 'A1', 'A2', 'A3', 'A4', 'A5'];
    for (const [i, name] of extra.entries()) {
      assert.equal((await as.super.post('/api/quarters', { quarter_number: `COL-${i}`, quarter_type: 'III', colony_name: name, station: 'NDLS', status: 'vacant' })).status, 201);
    }
    const apply = async (fields) => {
      await withdrawOpen(); // one open application per employee: step aside for the next one
      const fd = new FormData(); fd.append('preferred_quarter_type', 'III');
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      return c.form('/api/applications', fd);
    };

    const ok = await apply({ colony_1: 'Saket', colony_2: '  Hauz Khas  ', colony_3: 'Connaught Place' });
    assert.equal(ok.status, 201, ok.text);
    const d = (await c.get(`/api/applications/${ok.json.id}`)).json.application;
    assert.deepEqual(d.colony_preferences, [
      { priority: 1, colony_name: 'Saket' }, { priority: 2, colony_name: 'Hauz Khas' }, { priority: 3, colony_name: 'Connaught Place' },
    ]);
    assert.equal(d.preferred_colony, 'Saket', 'first choice is kept on the application itself');

    // five choices are allowed, in the order given
    const five = await apply({ colony_1: 'Saket', colony_2: 'Hauz Khas', colony_3: 'Connaught Place', colony_4: 'Lodhi Colony', colony_5: 'Karol Bagh' });
    assert.equal(five.status, 201, five.text);
    assert.deepEqual((await c.get(`/api/applications/${five.json.id}`)).json.application.colony_preferences.map((p) => `${p.priority}.${p.colony_name}`),
      ['1.Saket', '2.Hauz Khas', '3.Connaught Place', '4.Lodhi Colony', '5.Karol Bagh']);
    // a sixth is not a choice: it is ignored
    const six = await apply({ colony_1: 'A1', colony_2: 'A2', colony_3: 'A3', colony_4: 'A4', colony_5: 'A5', colony_6: 'A6' });
    assert.equal(six.status, 201, six.text);
    assert.equal((await c.get(`/api/applications/${six.json.id}`)).json.application.colony_preferences.length, 5);
    // a gap before the 5th is refused
    const gap5 = await apply({ colony_1: 'Saket', colony_2: 'Hauz Khas', colony_3: 'Connaught Place', colony_5: 'Karol Bagh' });
    assert.equal(gap5.status, 422);
    assert.match(gap5.json.errors.colony_5[0], /fourth choice/i);

    // the first three choices are mandatory (Type III has more than three colonies listed)
    const one = await apply({ colony_1: 'Railway Colony A' });
    assert.equal(one.status, 422);
    assert.match(one.json.errors.colony_1[0], /at least 3 colonies/);
    const two = await apply({ colony_1: 'Railway Colony A', colony_2: 'Saket' });
    assert.equal(two.status, 422, 'two choices are not enough');
    const three = await apply({ colony_1: 'Railway Colony A', colony_2: 'Saket', colony_3: 'Hauz Khas' });
    assert.equal(three.status, 201, three.text);
    assert.equal((await c.get(`/api/applications/${three.json.id}`)).json.application.colony_preferences.length, 3);

    // rules: first choice required, no gaps, no repeats (case-insensitive), length limit
    const none = await apply({});
    assert.equal(none.status, 422);
    assert.ok(none.json.errors.colony_1);
    const gap = await apply({ colony_1: 'Saket', colony_3: 'Hauz Khas' });
    assert.equal(gap.status, 422);
    assert.match(gap.json.errors.colony_3[0], /second choice/i);
    const dup = await apply({ colony_1: 'Saket', colony_2: 'SAKET' });
    assert.equal(dup.status, 422);
    assert.match(dup.json.errors.colony_2[0], /different colony/);
    assert.equal((await apply({ colony_1: 'x'.repeat(256) })).status, 422);

    // only colonies that have quarters of this type can be chosen (matched case-insensitively, stored as listed)
    const unknown = await apply({ colony_1: 'Nowhere Colony' });
    assert.equal(unknown.status, 422);
    assert.match(unknown.json.errors.colony_1[0], /Choose from the list/);
    assert.equal((await apply({ colony_1: 'Saket', colony_2: 'Railway Colony C' })).status, 422, 'Colony C has no Type III quarters');
    const lower = await apply({ colony_1: 'saket', colony_2: 'HAUZ KHAS', colony_3: 'karol bagh' });
    assert.equal(lower.status, 201, lower.text);
    assert.deepEqual((await c.get(`/api/applications/${lower.json.id}`)).json.application.colony_preferences.map((p) => p.colony_name), ['Saket', 'Hauz Khas', 'Karol Bagh']);
    // entitlement by grade pay (Master Circular 49): grade pay 4200 entitles up to Type-III, so Type-IV is refused
    await pool.query("UPDATE employee_profiles SET grade_pay = 4200, pay_level = 'Level-6' WHERE hrms_id = 'PF7777'");
    const tooHigh = new FormData(); tooHigh.append('preferred_quarter_type', 'IV'); tooHigh.append('colony_1', 'Railway Colony B');
    const refused = await c.form('/api/applications', tooHigh);
    assert.equal(refused.status, 422);
    assert.match(refused.json.errors.preferred_quarter_type[0], /entitled to Type-III or lower/);
    await pool.query("UPDATE employee_profiles SET grade_pay = 4600, pay_level = 'Level-7' WHERE hrms_id = 'PF7777'");
    await withdrawOpen();
    const lowerType = new FormData(); lowerType.append('preferred_quarter_type', 'I');
    assert.equal((await c.form('/api/applications', lowerType)).status, 201, 'a lower type than the entitlement is fine');

    // another employee cannot read these preferences
    const other = client(); await other.login('emp2@rqms.test');
    assert.equal((await other.get(`/api/applications/${ok.json.id}`)).status, 403);

    // after verification the applicant joins the queue with the choices visible to staff
    const fin = await apply({ colony_1: 'Saket', colony_2: 'Hauz Khas', colony_3: 'Connaught Place' });
    assert.equal((await as.clerk.post(`/api/applications/${fin.json.id}/verify`)).status, 200);
    const entry = (await as.admin.get('/api/approval-queue?type=III')).json.entries.find((e) => e.application.id === fin.json.id);
    assert.deepEqual(entry.application.colony_preferences.map((p) => p.colony_name), ['Saket', 'Hauz Khas', 'Connaught Place']);
    await pool.query("DELETE FROM quarters WHERE quarter_number LIKE 'COL-%'"); // the test colonies are not part of the inventory
  });

  test('validation: duplicate email, weak / mismatched password, missing fields', async () => {
    const c = client();
    const dup = await c.post('/api/auth/register', form({ email: 'sita@example.com', hrms_id: 'ZY0001' }));
    assert.equal(dup.status, 422);
    assert.match(dup.json.errors.email[0], /already exists/);
    assert.equal((await c.post('/api/auth/register', form({ email: 'SITA@EXAMPLE.COM', hrms_id: 'ZY0002' }))).status, 422, 'email match is case-insensitive');
    // the HRMS ID: strict, and one account per HRMS ID
    const sameHrms = await c.post('/api/auth/register', form({ email: 'h1@example.com', hrms_id: 'pf7777' }));
    assert.equal(sameHrms.status, 422);
    assert.match(sameHrms.json.errors.hrms_id[0], /already exists/);
    for (const bad of ['', 'AB12', 'AB12345', 'AB 123', 'AAAAAA', 'AB12#4']) {
      const r = await c.post('/api/auth/register', form({ email: 'h2@example.com', hrms_id: bad }));
      assert.equal(r.status, 422, `rejects HRMS ID "${bad}"`);
      assert.ok(r.json.errors.hrms_id, bad);
    }
    const noHrms = form({ email: 'h3@example.com' }); delete noHrms.hrms_id;
    assert.ok((await c.post('/api/auth/register', noHrms)).json.errors.hrms_id, 'HRMS ID is required at sign-up');

    const weak = await c.post('/api/auth/register', form({ email: 'a1@example.com', password: 'short', password_confirmation: 'short' }));
    assert.equal(weak.status, 422);
    assert.match(weak.json.errors.password[0], /at least 8/);

    const mismatch = await c.post('/api/auth/register', form({ email: 'a2@example.com', password_confirmation: 'different123' }));
    assert.equal(mismatch.status, 422);
    assert.match(mismatch.json.errors.password_confirmation[0], /does not match/);

    const long = await c.post('/api/auth/register', form({ email: 'a3@example.com', password: 'x'.repeat(73), password_confirmation: 'x'.repeat(73) }));
    assert.equal(long.status, 422);

    // phone number is required and must look like a phone number
    assert.equal((await c.post('/api/auth/register', form({ email: 'p1@example.com', mobile: '' }))).status, 422, 'phone required');
    const noPhone = form({ email: 'p1@example.com' }); delete noPhone.mobile;
    assert.ok((await c.post('/api/auth/register', noPhone)).json.errors.mobile, 'phone missing');
    for (const bad of ['12345', 'abcdefghij', '98111-1111', '+1234567890123456789', '1234567890', '5987654321', '9999999999', '0000000000', '98765432101', '+44 7911 123456', '98765 4321a']) {
      const r = await c.post('/api/auth/register', form({ email: 'p2@example.com', mobile: bad }));
      assert.equal(r.status, 422, `rejects phone "${bad}"`);
      assert.match(r.json.errors.mobile[0], /valid 10-digit mobile number/);
    }
    // formatting characters are accepted and stripped
    assert.equal((await c.post('/api/auth/register', form({ email: 'p3@example.com', mobile: '+91 98765-43210' }))).status, 201);
    assert.equal((await pool.query("SELECT mobile FROM users WHERE email = 'p3@example.com'"))[0][0].mobile, '9876543210', 'the +91 and formatting are dropped');

    const empty = await c.post('/api/auth/register', {});
    assert.equal(empty.status, 422);
    assert.ok(empty.json.errors.name && empty.json.errors.email && empty.json.errors.password && empty.json.errors.mobile);
    assert.equal((await c.post('/api/auth/register', form({ email: 'not-an-email' }))).status, 422);
    // email: strictly a real address
    for (const bad of ['a@b', 'a@b.c', 'a b@example.com', '.a@example.com', 'a.@example.com', 'a..b@example.com', 'a@-example.com', 'a@example..com', 'a@exam_ple.com', 'a@example.c0m', '@example.com', 'a@@example.com', 'a@example.com.', 'a,b@example.com', `${'x'.repeat(65)}@example.com`]) {
      const r = await c.post('/api/auth/register', form({ email: bad }));
      assert.equal(r.status, 422, `rejects email "${bad}"`);
      assert.ok(r.json.errors.email, bad);
    }
    // a good one is stored in lower case
    assert.equal((await c.post('/api/auth/register', form({ email: 'Good.Name+rqms@Example.CO.in', mobile: '9876500001' }))).status, 201);
    assert.equal((await pool.query("SELECT COUNT(*) AS n FROM users WHERE email = 'good.name+rqms@example.co.in'"))[0][0].n, 1);

    // none of the failed attempts created an account
    assert.equal((await pool.query("SELECT COUNT(*) AS n FROM users WHERE email LIKE 'a_@example.com' OR email IN ('not-an-email', 'p1@example.com', 'p2@example.com', 'h1@example.com', 'h2@example.com', 'h3@example.com')"))[0][0].n, 0);
  });

  test('can be switched off with ALLOW_SIGNUP=false', async () => {
    config.auth.allowSignup = false;
    try {
      const c = client();
      assert.equal((await c.get('/api/auth/config')).json.signup, false);
      const res = await c.post('/api/auth/register', form({ email: 'blocked@example.com' }));
      assert.equal(res.status, 403);
      assert.equal((await pool.query("SELECT COUNT(*) AS n FROM users WHERE email = 'blocked@example.com'"))[0][0].n, 0);
    } finally {
      config.auth.allowSignup = true;
    }
  });
});

describe('clerk: checks the application (not the profile) and approves it into the admin line', () => {
  let sita, sitaProfileId, waitlistedApp;
  before(async () => {
    sita = client();
    await sita.login('sita@example.com', 'longenough1');
    sitaProfileId = await profileIdOf('EMP7777');
    await pool.query("UPDATE employee_profiles SET grade_pay = 4600, pay_level = 'Level-7' WHERE hrms_id = 'PF7777'");
  });

  test('the Employees page is a read-only directory; profile verification no longer exists', async () => {
    assert.equal((await as.employee.get('/api/employees')).status, 403);
    assert.equal((await as.estate.get('/api/employees')).status, 200, 'staff can look');
    assert.equal((await as.admin.get('/api/employees')).status, 200, 'admin can look');
    // the verify / request-changes endpoints are gone for everyone
    for (const who of ['clerk', 'admin', 'estate']) {
      assert.equal((await as[who].post(`/api/employees/${sitaProfileId}/verify`)).status, 404);
      assert.equal((await as[who].post(`/api/employees/${sitaProfileId}/request-changes`, { remarks: 'x' })).status, 404);
    }
    const me = (await as.clerk.get('/api/auth/me')).json;
    assert.ok(!me.user.permissions.includes('profile.verify'), 'the clerk has no profile.verify permission');
    assert.ok(me.user.permissions.includes('application.verify'), 'the clerk verifies applications');
    assert.equal(me.badges.profiles_to_verify, undefined);

    const all = (await as.clerk.get('/api/employees')).json;
    const ids = all.data.map((p) => p.employee_id);
    assert.ok(ids.includes('EMP7777') && ids.includes('EMP1001'));
    assert.ok(!ids.includes('CLK2001'), 'staff accounts are not in the employee directory');
    assert.deepEqual((await as.clerk.get('/api/employees?q=PF7777')).json.data.map((p) => p.employee_id), ['EMP7777']);
    assert.deepEqual((await as.clerk.get('/api/employees?q=sita@example')).json.data.map((p) => p.employee_id), ['EMP7777']);
    // a profile that is not complete yet is not listed
    await pool.query("UPDATE employee_profiles SET hrms_id = NULL WHERE employee_id = 'EMP7777'");
    assert.ok(!(await as.clerk.get('/api/employees?q=EMP7777')).json.data.length);
    await pool.query("UPDATE employee_profiles SET hrms_id = 'PF7777' WHERE employee_id = 'EMP7777'");
  });

  test('detail page data; editing the profile needs nobody\'s re-verification', async () => {
    const d = (await as.clerk.get(`/api/employees/${sitaProfileId}`)).json;
    assert.equal(d.user.email, 'sita@example.com');
    assert.equal(d.profile.hrms_id, 'PF7777');
    assert.equal(d.profile.father_name, 'Mohan Lal');
    assert.ok(d.applications.length >= 1);
    assert.equal(d.verification, undefined);
    assert.equal((await as.clerk.get('/api/employees/999999')).status, 404);

    const p = (await sita.get('/api/profile')).json.profile;
    const res = await sita.put('/api/profile', fullProfile({
      name: 'Sita Verma', mobile: '9811111111', employee_id: 'EMP7777', hrms_id: 'PF7777',
      date_of_birth: p.date_of_birth, date_of_joining: p.date_of_joining, retirement_date: p.retirement_date,
      grade_pay: p.grade_pay, pay_level: p.pay_level, designation: p.designation, department: p.department, father_name: p.father_name, current_address: 'New address, Sector 5, Delhi',
    }));
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.message, 'Profile saved.');
    assert.equal((await as.clerk.get(`/api/employees/${sitaProfileId}`)).json.profile.current_address, 'New address, Sector 5, Delhi');
  });

  test('applications: the clerk checks and approves straight away (no profile step); the clerk can also reject', async () => {
    const apply = async () => {
      await withdrawOpen();
      const fd = new FormData(); fd.append('preferred_quarter_type', 'II'); fd.append('colony_1', 'Railway Colony C');
      const r = await sita.form('/api/applications', fd);
      assert.equal(r.status, 201, r.text);
      return r.json.id;
    };
    const a1 = await apply();

    const detail = (await as.clerk.get(`/api/applications/${a1}`)).json.application;
    assert.equal(detail.profile_id, sitaProfileId);

    // reject: remarks required, employee/others cannot, only while it is waiting for the clerk
    assert.equal((await as.clerk.post(`/api/applications/${a1}/reject`, {})).status, 422);
    assert.equal((await sita.post(`/api/applications/${a1}/reject`, { remarks: 'x' })).status, 403);
    assert.equal((await as.estate.post(`/api/applications/${a1}/reject`, { remarks: 'x' })).status, 403);
    const rej = await as.clerk.post(`/api/applications/${a1}/reject`, { remarks: 'Service certificate is missing.' });
    assert.equal(rej.status, 200, rej.text);
    const r = (await sita.get(`/api/applications/${a1}`)).json.application;
    assert.equal(r.status, 'rejected');
    assert.equal(r.remarks, 'Service certificate is missing.');
    assert.equal((await as.clerk.post(`/api/applications/${a1}/reject`, { remarks: 'again' })).status, 422, 'only submitted applications');
    // the rejection stays on the clerk's dashboard: who, when and why
    const history = (await as.clerk.get('/api/dashboard')).json.rejection_history;
    const entry = history.find((h) => h.id === a1);
    assert.ok(entry, 'the rejected application is in the rejection history');
    assert.equal(entry.remarks, 'Service certificate is missing.');
    assert.equal(entry.stage, 'clerk');
    assert.ok(entry.rejected_by && entry.decided_at);
    assert.equal((await sita.get('/api/dashboard')).json.rejection_history, null, 'employees do not see it');
    // the whole application form as a PDF (clerk and the applicant; nobody else)
    const pdf = await as.clerk.get(`/api/applications/${a1}/pdf`);
    assert.equal(pdf.status, 200, pdf.text.slice(0, 200));
    assert.match(pdf.headers.get('content-type'), /application\/pdf/);
    assert.match(pdf.headers.get('content-disposition'), /^inline/);
    assert.ok(pdf.text.startsWith('%PDF'), 'a real PDF');
    assert.equal((await sita.get(`/api/applications/${a1}/pdf`)).status, 200, 'the applicant can open their own');
    assert.equal((await as.employee2.get(`/api/applications/${a1}/pdf`)).status, 403, 'not somebody else\'s');

    // ... and has a page of its own: all rejections, filterable
    const all = (await as.clerk.get('/api/rejections?stage=clerk')).json;
    assert.ok(all.data.some((h) => h.id === a1 && h.stage === 'clerk' && h.remarks === 'Service certificate is missing.'));
    assert.equal((await as.clerk.get('/api/rejections?stage=admin')).json.data.some((h) => h.id === a1), false);
    assert.ok((await as.clerk.get('/api/rejections?q=certificate is missing')).json.data.some((h) => h.id === a1));
    assert.equal((await sita.get('/api/rejections')).status, 403, 'employees cannot open it');
    const note = (await as.admin.get('/api/notifications?channel=email')).json.data.find((n) => n.event === 'application_rejected');
    assert.ok(note && /Service certificate is missing/.test(note.message));

    // the clerk approves another one: no profile step, it goes straight into the admin's line
    const a2 = await apply();
    assert.equal((await as.clerk.post(`/api/applications/${a2}/verify`)).status, 200);
    assert.equal((await sita.get(`/api/applications/${a2}`)).json.application.status, 'forwarded');
    waitlistedApp = a2; // already forwarded to the admin by the clerk's approval
  });

  test('the clerk approves -> forwarded to the admin automatically; the admin approves or rejects', async () => {
    const FILL = { II: ['Railway Colony C'], III: ['Railway Colony A', 'Saket', 'Hauz Khas'], IV: ['Railway Colony B', 'Colony Z'] }; // the first three choices are mandatory
    const fdApp = async (type, colony = 'Railway Colony C') => {
      await withdrawOpen();
      const fd = new FormData(); fd.append('preferred_quarter_type', type);
      [colony, ...(FILL[type] ?? []).filter((x) => x !== colony)].slice(0, 3).forEach((ch, i) => fd.append(`colony_${i + 1}`, ch));
      return sita.form('/api/applications', fd).then((r) => { assert.equal(r.status, 201, r.text); return r.json.id; });
    };
    const adminNotes = async (event) => (await as.admin.get('/api/notifications?channel=email')).json.data.filter((n) => n.event === event);

    // ---- approving forwards automatically ----
    assert.equal((await sita.post(`/api/applications/${waitlistedApp}/verify`)).status, 403);
    assert.equal((await as.estate.post(`/api/applications/${waitlistedApp}/forward`)).status, 403);
    assert.equal((await sita.post(`/api/applications/${waitlistedApp}/forward`)).status, 403);
    // the application approved in the previous test is already with the admin
    assert.equal((await as.admin.get(`/api/applications/${waitlistedApp}`)).json.application.status, 'forwarded');

    const target = await fdApp('II');
    const early = await as.clerk.post(`/api/applications/${target}/forward`);
    assert.equal(early.status, 422);
    assert.match(early.json.errors.status[0], /Verify the application first/);

    const before = (await as.admin.get('/api/auth/me')).json.badges.applications_to_decide;
    const approve = await as.clerk.post(`/api/applications/${target}/verify`, { remarks: 'Details and documents checked.' });
    assert.equal(approve.status, 200, approve.text);
    assert.equal(approve.json.forwarded, true);
    assert.equal(approve.json.status, 'forwarded');
    assert.match(approve.json.message, /forwarded to the Super Admin/);

    const a = (await as.admin.get(`/api/applications/${target}`)).json.application;
    assert.equal(a.status, 'forwarded');
    assert.equal(a.forwarded_by_name, 'Sunita Devi');
    assert.equal(a.forward_remarks, 'Details and documents checked.');
    assert.ok(a.forwarded_at && a.verified_by_name === 'Sunita Devi');
    assert.equal((await as.clerk.post(`/api/applications/${target}/forward`)).status, 422, 'already forwarded');
    assert.equal((await as.clerk.post(`/api/applications/${target}/verify`)).status, 422, 'cannot be verified twice');
    assert.equal((await as.clerk.post(`/api/applications/${target}/reject`, { remarks: 'too late' })).status, 422, 'the clerk cannot reject after forwarding');

    // admin is told, so is the employee, and the admin sidebar badge counts it
    assert.ok((await adminNotes('application_forwarded')).some((n) => n.user_name === 'Super Admin' && n.message.includes('waiting for your approval')));
    assert.ok((await adminNotes('application_forwarded_employee')).some((n) => n.user_name === 'Sita Verma'));
    // the SMS with the priority number goes to the employee's mobile as soon as the clerk approves
    const { smsOutbox } = await import('../src/services/sms.js');
    const sms = smsOutbox.filter((m) => m.event === 'application_forwarded_employee').at(-1);
    assert.ok(sms, 'an SMS was sent to the employee');
    assert.match(sms.to, /^[6-9]\d{9}$/);
    assert.equal(sms.vars[0], a.reference_no);
    assert.equal(sms.vars[1], a.priority_number);
    assert.match(sms.text, /priority number/);
    // the applicant's dashboard: the application number and where it stands now
    const mineNow = (await sita.get('/api/dashboard')).json.my_applications.find((x) => x.id === target);
    assert.equal(mineNow.status, 'forwarded');
    assert.match(mineNow.reference_no, /^APP-\d{5}$/, 'the application number is made when the clerk approves');
    assert.match(mineNow.priority_number, /^\d{8}-(FR|BT)-[IV]+(-SCST|-DIV)?-(ES|NES)-\d{4}$/, 'DDMMYYYY-FR|BT-quarter type-[category]-ES|NES-number, made together with it');
    assert.ok((await adminNotes('application_forwarded_employee')).some((n) => n.message.includes(mineNow.priority_number)), 'the notification carries the priority number');
    assert.ok((await adminNotes('application_forwarded_employee')).some((n) => n.user_name === 'Sita Verma' && n.message.includes(mineNow.reference_no)), 'the notification carries the application number');
    assert.equal((await as.admin.get('/api/auth/me')).json.badges.applications_to_decide, before + 1);
    assert.equal((await as.clerk.get('/api/auth/me')).json.badges.applications_to_decide, 0, 'the clerk is not an approver');

    // ---- the admin decides ----
    assert.equal((await as.clerk.post(`/api/applications/${target}/decide`, { decision: 'approve' })).status, 403);
    assert.equal((await as.admin.post(`/api/applications/${target}/decide`, { decision: 'maybe' })).status, 422);
    const ok = await as.admin.post(`/api/applications/${target}/decide`, { decision: 'approve', remarks: 'Approved for allotment.' });
    assert.equal(ok.status, 200, ok.text);
    const done = (await sita.get(`/api/applications/${target}`)).json.application;
    assert.equal(done.status, 'allotted', 'approval = allotment');
    assert.equal(done.decided_by_name, 'Super Admin');
    assert.equal(done.remarks, 'Approved for allotment.');
    assert.ok(ok.json.allotment_id, 'the quarter was allotted at once');
    assert.equal((await as.admin.post(`/api/applications/${target}/decide`, { decision: 'reject' })).status, 422, 'already decided');
    assert.ok((await adminNotes('quarter_allotted')).some((n) => n.user_name === 'Sita Verma'), 'the employee is told the quarter is allotted');
    assert.ok((await adminNotes('quarter_allotted')).some((n) => n.user_name === 'Sita Verma' && n.message.includes(mineNow.reference_no) && /approved/.test(n.message)), 'the approval message names the application');
    const after = (await sita.get('/api/dashboard')).json.my_applications.find((x) => x.id === target);
    assert.equal(after.status, 'allotted');
    assert.ok(after.quarter_number, 'the dashboard shows which quarter');
    const q301 = (await as.clerk.get('/api/quarters?q=Q-301')).json.data[0];                 // Type-II, Colony C
    assert.equal(q301.status, 'allotted');
    // hand it back so the rest of the test can use the same applicant and quarter
    await pool.query("UPDATE allotments SET status = 'vacated' WHERE quarter_application_id = ?", [target]);
    await pool.query("UPDATE quarters SET status = 'vacant' WHERE id = ?", [q301.id]);

    // ---- the admin rejects ----
    const toReject = await fdApp('II');
    assert.equal((await as.clerk.post(`/api/applications/${toReject}/verify`)).json.forwarded, true);
    const queued = () => as.admin.get('/api/approval-queue?type=II').then((r) => r.json.entries.some((e) => e.application.id === toReject));
    assert.equal(await queued(), true);
    assert.equal((await as.admin.post(`/api/applications/${toReject}/decide`, { decision: 'reject', remarks: 'Quarter not admissible for this grade.' })).status, 200);
    assert.equal((await sita.get(`/api/applications/${toReject}`)).json.application.status, 'rejected');
    assert.equal(await queued(), false, 'a rejected application leaves the line');
    assert.ok((await adminNotes('application_rejected')).some((n) => /not admissible/.test(n.message)));

    // ---- no eligibility step: a junior applicant is approved by the clerk like anybody else ----
    const junior = await fdApp('IV', 'Railway Colony B');
    const approved = await as.clerk.post(`/api/applications/${junior}/verify`);
    assert.equal(approved.status, 200);
    assert.equal(approved.json.forwarded, true);
    assert.equal((await sita.get(`/api/applications/${junior}`)).json.application.status, 'forwarded');
    assert.equal((await as.clerk.post(`/api/applications/${junior}/forward`)).status, 422, 'already forwarded');
    assert.equal((await as.clerk.post(`/api/applications/${junior}/reject`, { remarks: 'x' })).status, 422, 'the clerk cannot reject after forwarding');
    assert.equal((await as.clerk.post(`/api/applications/${junior}/run-engine`)).status, 404, 'the re-evaluate step is gone');
  });
});

describe('passwords: change (signed in) and reset (forgot)', () => {
  test('change password needs the current one; reset needs the profile details', async () => {
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const made = await as.super.post('/api/admin/users', { name: 'Pass Word', email: 'pw@rqms.test', mobile: '9000066666', password: 'oldpass123', is_active: true, roles: [roles.find((r) => r.slug === 'employee').id] });
    assert.equal(made.status, 201, made.text);
    const c = client(); await c.login('pw@rqms.test', 'oldpass123');
    const dob = isoYears(-30);
    { const r = (await c.put('/api/profile', fullProfile({ name: 'Pass Word', mobile: '9000066666', hrms_id: 'PWD001', employee_id: '', date_of_birth: dob }))); assert.equal(r.status, 200, r.text); }

    // change password
    assert.equal((await client().post('/api/auth/change-password', {})).status, 401, 'must be signed in');
    const ch = (over) => c.post('/api/auth/change-password', { current_password: 'oldpass123', password: 'newpass456', password_confirmation: 'newpass456', ...over });
    assert.ok((await ch({ current_password: 'wrong' })).json.errors.current_password);
    assert.ok((await ch({ password: 'short', password_confirmation: 'short' })).json.errors.password);
    assert.ok((await ch({ password_confirmation: 'different1' })).json.errors.password_confirmation);
    assert.ok((await ch({ password: 'oldpass123', password_confirmation: 'oldpass123' })).json.errors.password, 'must differ from the current one');
    assert.equal((await ch({})).status, 200);
    await assert.rejects(() => client().login('pw@rqms.test', 'oldpass123'));
    await client().login('pw@rqms.test', 'newpass456');

    // forgot password (no sign-in): the e-mail ID gets a 6-digit code, the code + a new password reset it
    const anon = client();
    const codeFor = (email) => [...outbox].reverse().find((m) => m.to === email && /reset code/i.test(m.subject))?.text.match(/code is (\d{6})/)?.[1];
    const same = (await anon.post('/api/auth/forgot-password', { email: 'nobody@rqms.test' })).json.message;
    assert.equal(outbox.filter((m) => m.to === 'nobody@rqms.test').length, 0, 'no mail for an unknown address');
    assert.equal((await anon.post('/api/auth/forgot-password', { email: 'pw@rqms.test' })).json.message, same, 'same answer whether registered or not');
    assert.ok((await anon.post('/api/auth/forgot-password', { email: 'not-an-email' })).json.errors.email);
    const code = codeFor('pw@rqms.test');
    assert.match(code, /^\d{6}$/);
    assert.equal(outbox.filter((m) => m.to === 'pw@rqms.test').length, 1);
    await anon.post('/api/auth/forgot-password', { email: 'pw@rqms.test' });
    assert.equal(outbox.filter((m) => m.to === 'pw@rqms.test').length, 1, 'one code a minute');

    const rs = (over) => anon.post('/api/auth/reset-password', { email: 'pw@rqms.test', code, password: 'resetpass789', password_confirmation: 'resetpass789', ...over });
    assert.ok((await rs({ code: '12ab' })).json.errors.code);
    assert.equal((await rs({ code: code === '000000' ? '111111' : '000000' })).status, 422, 'a wrong code');
    assert.equal((await rs({ email: 'nobody@rqms.test' })).status, 422);
    assert.ok((await rs({ password: 'tiny', password_confirmation: 'tiny' })).json.errors.password);
    assert.ok((await rs({ password_confirmation: 'different123' })).json.errors.password_confirmation);
    assert.equal((await rs({})).status, 200);
    assert.equal((await rs({})).status, 422, 'a code works once');
    await assert.rejects(() => client().login('pw@rqms.test', 'newpass456'));
    await client().login('pw@rqms.test', 'resetpass789');

    // too many wrong tries burn the code; an expired code does not work
    await pool.query("DELETE FROM password_resets");
    await anon.post('/api/auth/forgot-password', { email: 'pw@rqms.test' });
    const code2 = codeFor('pw@rqms.test');
    for (let i = 0; i < 5; i++) await rs({ code: code2 === '999999' ? '888888' : '999999' });
    assert.equal((await rs({ code: code2 })).status, 422, 'five wrong tries and the code is dead');
    await pool.query("DELETE FROM password_resets");
    await pool.query("UPDATE users SET is_active = 1 WHERE email = 'pw@rqms.test'");
    await anon.post('/api/auth/forgot-password', { email: 'pw@rqms.test' });
    const code3 = codeFor('pw@rqms.test');
    await pool.query("UPDATE password_resets SET expires_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE)");
    assert.equal((await rs({ code: code3 })).status, 422, 'an expired code');
    // staff accounts (no employee profile) can reset too
    await pool.query("DELETE FROM password_resets");
    await anon.post('/api/auth/forgot-password', { email: 'clerk@rqms.test' });
    assert.match(codeFor('clerk@rqms.test'), /^\d{6}$/);
    await pool.query("DELETE FROM password_resets");
    const logs = (await pool.query("SELECT action FROM audit_logs WHERE action IN ('auth.password_change','auth.password_reset')"))[0].map((r) => r.action);
    assert.ok(logs.includes('auth.password_change') && logs.includes('auth.password_reset'), 'both are audited');

    await as.super.del(`/api/admin/users/${made.json.id}`);
  });
});

describe('strict validation of mobile, email and HRMS ID everywhere', () => {
  test('admin user form, profile and password reset use the same rules', async () => {
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const emp = roles.find((r) => r.slug === 'employee').id;
    const mk = (over) => as.super.post('/api/admin/users', { name: 'Strict One', email: 'strict1@rqms.test', mobile: '9876500002', password: 'secret123', is_active: true, roles: [emp], ...over });
    assert.ok((await mk({ email: 'strict@' })).json.errors.email);
    assert.ok((await mk({ email: 'a..b@rqms.test' })).json.errors.email);
    assert.ok((await mk({ mobile: '12345' })).json.errors.mobile);
    assert.ok((await mk({ mobile: '9999999999' })).json.errors.mobile);
    const okUser = await mk({ mobile: '+91 98765-00002' });
    assert.equal(okUser.status, 201, okUser.text);
    assert.equal((await pool.query("SELECT mobile FROM users WHERE email = 'strict1@rqms.test'"))[0][0].mobile, '9876500002');
    assert.equal((await mk({ email: 'strict2@rqms.test', mobile: '' })).status, 201, 'mobile stays optional for staff accounts');

    // profile: mobile and HRMS ID
    const c = client(); await c.login('strict1@rqms.test', 'secret123');
    const put = (over) => c.put('/api/profile', fullProfile({ name: 'Strict One', mobile: '9876500002', hrms_id: 'STR001', employee_id: '', ...over }));
    assert.ok((await put({ mobile: '1234567890' })).json.errors.mobile);
    assert.ok((await put({ hrms_id: 'STR00' })).json.errors.hrms_id);
    assert.ok((await put({ hrms_id: 'BBBBBB' })).json.errors.hrms_id);
    assert.equal((await put({})).status, 200);

    // forgot password: the e-mail format rule applies before any lookup
    const anon = client();
    assert.ok((await anon.post('/api/auth/forgot-password', { email: 'nope' })).json.errors.email);
    assert.ok((await anon.post('/api/auth/reset-password', { email: 'a..b@rqms.test', code: '123456', password: 'resetpass789', password_confirmation: 'resetpass789' })).json.errors.email);

    for (const e of ['strict1@rqms.test', 'strict2@rqms.test']) {
      const row = (await pool.query('SELECT id FROM users WHERE email = ?', [e]))[0][0];
      if (row) await as.super.del(`/api/admin/users/${row.id}`);
    }
  });
});

describe('allotment in colony-priority order: 1st choice, else 2nd, else 3rd (best place in the line chooses first)', () => {
  test('Shubham, Vinay and Jay all want CP, Lajpat Nagar, AIIMS; CP has two quarters', async () => {
    await pool.query(
      `INSERT INTO quarters (station, colony_name, quarter_number, quarter_type, status, railway_zone, division, created_at, updated_at) VALUES
        ('NDLS', 'CP', 'CP-1', 'I', 'vacant', 'Northern Railway', 'Delhi', NOW(), NOW()),
        ('NDLS', 'CP', 'CP-2', 'I', 'vacant', 'Northern Railway', 'Delhi', NOW(), NOW()),
        ('NDLS', 'Lajpat Nagar', 'LN-1', 'I', 'vacant', 'Northern Railway', 'Delhi', NOW(), NOW()),
        ('NDLS', 'AIIMS', 'AI-1', 'I', 'vacant', 'Northern Railway', 'Delhi', NOW(), NOW())`,
    );
    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const empRole = roles.find((r) => r.slug === 'employee').id;
    const made = [];
    const apply = async (name, n, choices) => {
      const email = `${name.toLowerCase()}@colony.test`;
      const u = await as.super.post('/api/admin/users', { name, email, mobile: `98765001${n}0`, password: 'secret123', is_active: true, roles: [empRole] });
      assert.equal(u.status, 201, u.text);
      made.push(u.json.id);
      const c = client(); await c.login(email, 'secret123');
      assert.equal((await c.put('/api/profile', fullProfile({ name, mobile: `98765001${n}0`, hrms_id: `CL${String(n).padStart(4, '0')}`, employee_id: '' }))).status, 200);
      const fd = new FormData(); fd.append('preferred_quarter_type', 'I'); choices.forEach((ch, i) => fd.append(`colony_${i + 1}`, ch));
      const app = await c.form('/api/applications', fd);
      assert.equal(app.status, 201, app.text);
      assert.equal((await as.clerk.post(`/api/applications/${app.json.id}/verify`)).status, 200);
      return app.json.id;
    };
    try {
      const shubham = await apply('Shubham', 1, ['CP', 'Lajpat Nagar', 'AIIMS']);
      const vinay = await apply('Vinay', 2, ['CP', 'Lajpat Nagar', 'AIIMS']);
      const jay = await apply('Jay', 3, ['CP', 'Lajpat Nagar', 'AIIMS']);

      const res = await as.admin.post('/api/approval-queue/approve', { application_ids: [shubham, vinay, jay] });
      assert.equal(res.status, 200, res.text);
      const got = Object.fromEntries(res.json.allotments.map((a) => [a.employee_name, [a.colony_name, a.choice_no]]));
      assert.deepEqual(got, { Shubham: ['CP', 1], Vinay: ['CP', 1], Jay: ['Lajpat Nagar', 2] }, 'CP has two quarters: Jay gets his 2nd choice');
      assert.equal(res.json.skipped, 0);

      // only the applicant's own choices count: when none of them has a vacant quarter, he stays in the line
      await pool.query("INSERT INTO quarters (station, colony_name, quarter_number, quarter_type, status, railway_zone, division, created_at, updated_at) VALUES ('NDLS', 'Full A', 'FA-1', 'I', 'occupied', 'Northern Railway', 'Delhi', NOW(), NOW()), ('NDLS', 'Full B', 'FB-1', 'I', 'occupied', 'Northern Railway', 'Delhi', NOW(), NOW())");
      const kiran = await apply('Kiran', 4, ['CP', 'Full A', 'Full B']);
      const none = await as.admin.post('/api/approval-queue/approve', { application_ids: [kiran] });
      assert.equal(none.status, 422);
      assert.match(none.json.message, /None of the chosen colonies/);
      assert.equal((await as.admin.get(`/api/applications/${kiran}`)).json.application.status, 'forwarded');
      // approved together with someone who can be allotted: one is allotted, the other stays
      const meera = await apply('Meera', 5, ['AIIMS', 'Full A', 'Full B']);
      const mixed = await as.admin.post('/api/approval-queue/approve', { application_ids: [kiran, meera] });
      assert.equal(mixed.status, 200, mixed.text);
      assert.equal(mixed.json.approved, 1);
      assert.equal(mixed.json.skipped, 1);
      assert.equal(mixed.json.allotments[0].employee_name, 'Meera');
      assert.equal(mixed.json.allotments[0].colony_name, 'AIIMS');
      assert.match(mixed.json.message, /stay in the line/);
      assert.equal((await as.admin.get(`/api/applications/${kiran}`)).json.application.status, 'forwarded');
    } finally {
      for (const id of made) await as.super.del(`/api/admin/users/${id}`);
      await pool.query("DELETE FROM quarters WHERE quarter_type = 'I' AND colony_name IN ('CP', 'Lajpat Nagar', 'AIIMS')");
    }
  });
});

describe('colonies: not offered as a choice, and "Ngr" spelt "Nagar"', () => {
  test('four colonies are hidden from the application form (still listed for residences); Pandav Ngr / Patel Ngr become Nagar', async () => {
    const ins = (colony, no) => pool.query(
      "INSERT INTO quarters (station, colony_name, quarter_number, quarter_type, status, railway_zone, division, created_at, updated_at) VALUES ('NDLS', ?, ?, 'I', 'vacant', 'Northern Railway', 'Delhi', NOW(), NOW())", [colony, no]);
    const hidden = ['Sewa Nagar', 'Pragati Maidan', 'Mayur Vihar', 'Baroda House Compound'];
    try {
      for (const [i, c] of [...hidden, 'Pandav Ngr', 'Patel Ngr', 'Lodhi Colony'].entries()) await ins(c, `HID-${i}`);

      // the application form's list (?choices=1) leaves the four out; the profile's residence list keeps them
      const names = async (qs) => (await as.employee.get(`/api/colonies?type=I${qs}`)).json.data.map((c) => c.colony_name);
      const forApplication = await names('&choices=1');
      for (const h of hidden) assert.ok(!forApplication.includes(h), `${h} is not offered as a choice`);
      assert.ok(forApplication.includes('Lodhi Colony'));
      // a colony whose quarters are all occupied (no vacancy) is still offered; a colony with no quarters of the type is not
      await pool.query("INSERT INTO quarters (station, colony_name, quarter_number, quarter_type, status, railway_zone, division, created_at, updated_at) VALUES ('NDLS', 'Full Colony', 'HID-FULL', 'I', 'occupied', 'Northern Railway', 'Delhi', NOW(), NOW()), ('NDLS', 'Type Three Only', 'HID-T3', 'III', 'vacant', 'Northern Railway', 'Delhi', NOW(), NOW())");
      const typeI = (await as.employee.get('/api/colonies?type=I&choices=1')).json.data.map((c) => c.colony_name);
      assert.ok(typeI.includes('Full Colony'), 'no vacancy, but it has Type I quarters');
      assert.ok(!typeI.includes('Type Three Only'), 'no Type I quarters there');
      const forResidence = await names('');
      for (const h of hidden) assert.ok(forResidence.includes(h), `${h} stays in the residence list`);

      // the server refuses them too
      const emp = client(); await emp.login('emp2@rqms.test');
      const fd = new FormData(); fd.append('preferred_quarter_type', 'I'); fd.append('colony_1', 'Sewa Nagar');
      const r = await emp.form('/api/applications', fd);
      assert.equal(r.status, 422, r.text);
      assert.match(r.json.errors.colony_1[0], /not a colony/);

      // the migration spells "Ngr" out everywhere it is stored
      const { runMigrations } = await import('../src/migrations.js');
      await runMigrations();
      const after = await names('');
      assert.ok(after.includes('Pandav Nagar') && after.includes('Patel Nagar'));
      assert.ok(!after.some((n) => /\bNgr\b/i.test(n)), 'no "Ngr" left');
    } finally {
      await pool.query("DELETE FROM quarters WHERE quarter_number LIKE 'HID-%'");
    }
  });
});

describe('Type-IV Special', () => {
  test('a quarter type of its own: admin tab, quarter master, and employees above grade pay 4200 can choose it next to Type-IV', async () => {
    const { entitledQuarterTypes, quarterTypeLabel } = await import('../src/domain.js');
    assert.equal(quarterTypeLabel('IV-S'), 'Type-IV Special');
    assert.deepEqual(entitledQuarterTypes(4200), ['I', 'II', 'III'], 'grade pay 4200: no Type-IV, no Special');
    assert.deepEqual(entitledQuarterTypes(4600), ['I', 'II', 'III', 'IV', 'IV-S'], 'above 4200: Type-IV or Type-IV Special');
    assert.deepEqual(entitledQuarterTypes(1800), ['I', 'II'], 'grade pay 1800 (Level-1) may also apply for Type-II');

    // admin: its own tab in the approval queue, after Type-IV
    const queue = (await as.admin.get('/api/approval-queue?type=IV-S')).json;
    assert.equal(queue.type, 'IV-S');
    assert.deepEqual(queue.types.map((t) => t.type).slice(3, 6), ['IV', 'IV-S', 'V']);
    assert.equal((await as.admin.get('/api/approval-queue/export?type=IV-S')).status, 200);

    // quarter master: add / filter by the type
    const body = { quarter_number: 'IVS-1', quarter_type: 'IV-S', colony_name: 'Special Colony', station: 'NDLS', status: 'vacant' };
    const made = await as.super.post('/api/quarters', body);
    assert.equal(made.status, 201, made.text);
    assert.equal((await as.clerk.get('/api/quarters?type=IV-S')).json.data.length, 1);
    assert.ok((await as.clerk.get('/api/quarters')).json.types.includes('IV-S'));
    assert.deepEqual((await as.employee.get('/api/colonies?type=IV-S&choices=1')).json.data.map((c) => c.colony_name), ['Special Colony']);

    // employees: grade pay above 4200 may apply for it (the demo employee has 4200: refused, with the entitlement message)
    const refused = new FormData(); refused.append('preferred_quarter_type', 'IV-S'); refused.append('colony_1', 'Special Colony');
    const r = await as.employee.form('/api/applications', refused);
    assert.equal(r.status, 422);
    assert.match(r.json.errors.preferred_quarter_type[0], /entitled to Type-III or lower/);
    await pool.query("UPDATE employee_profiles SET grade_pay = 4600, pay_level = 'Level-7' WHERE employee_id = 'EMP1001'");
    try {
      await withdrawOpen();
      const ok = new FormData(); ok.append('preferred_quarter_type', 'IV-S'); ok.append('colony_1', 'Special Colony');
      const a = await as.employee.form('/api/applications', ok);
      assert.equal(a.status, 201, a.text);
      assert.equal((await as.employee.get(`/api/applications/${a.json.id}`)).json.application.preferred_quarter_type, 'IV-S');
      assert.equal((await as.clerk.post(`/api/applications/${a.json.id}/verify`)).status, 200);
      // approving allots the Special quarter
      const res = await as.admin.post('/api/approval-queue/approve', { application_ids: [a.json.id] });
      assert.equal(res.status, 200, res.text);
      assert.equal(res.json.allotments[0].quarter_number, 'IVS-1');
    } finally {
      await pool.query("UPDATE employee_profiles SET grade_pay = 4200, pay_level = 'Level-6' WHERE employee_id = 'EMP1001'");
      await pool.query("DELETE FROM allotments WHERE quarter_id = ?", [made.json.id]);
      await pool.query("DELETE FROM quarters WHERE id = ?", [made.json.id]);
    }
  });
});

describe('officers: their own form, their own line in the approval queue', () => {
  const officerFd = (o, skip = []) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(o)) fd.append(k, String(v));
    for (const n of ['posting_order', 'handover_takeover', 'payslip']) if (!skip.includes(n)) fd.append(n, new Blob(['%PDF-1.1 doc'], { type: 'application/pdf' }), `${n}.pdf`);
    return fd;
  };
  // the profile: service / posting details + the three documents
  const profileForm = (over = {}) => ({
    designation: 'Sr. DEN/Co-ord', grade_pay: 10000, pay_level: 'Level-14', pay_index: 1, pf_account_no: 'PF778899', attached_with: 'ADRM/Delhi', tele_no: '011-23345678',
    date_of_reporting: '2026-10-01', posting_letter_no: 'E(O)/2026/145', posting_letter_date: '2026-09-20',
    residence: 'private', private_ownership: 'rented', accommodation_details: 'Transit flat at S E Road, Delhi', reported_within_year: false,
    has_house: false, agrees_to_rules: true, ...over,
  });
  // the quarter application: the accommodation wanted and the localities
  const officerForm = (over = {}) => ({ accommodation_type: 'type_iv', colony_1: 'Railway Colony B', colony_2: 'Colony Z', ...over });

  test('sign up as a gazetted employee, complete the profile, apply, the clerk checks it, the admin approves it and a quarter is allotted', async () => {
    const c = client();
    const reg = await c.post('/api/auth/register', { name: 'Anil Officer', email: 'anil.officer@rqms.test', mobile: '9876500777', hrms_id: 'OFC001', account_type: 'officer', password: 'longenough1', password_confirmation: 'longenough1' });
    assert.equal(reg.status, 201, reg.text);
    assert.equal((await c.post('/api/auth/register', { name: 'X', email: 'x.officer@rqms.test', mobile: '9876500778', hrms_id: 'OFC002', account_type: 'chairman', password: 'longenough1', password_confirmation: 'longenough1' })).status, 422, 'only employee or officer');
    const me = (await c.login('anil.officer@rqms.test', 'longenough1')).user;
    assert.deepEqual(me.roles, ['officer']);
    assert.equal(me.profile_complete, false, 'the profile has to be completed first');
    try {
      // the two forms are not interchangeable
      assert.equal((await as.employee.form('/api/officer-profile', officerFd(profileForm()))).status, 403, 'employees do not use the gazetted employee profile');
      assert.equal((await as.employee.post('/api/officer-applications', officerForm())).status, 403, 'employees do not use the gazetted employee form');
      const wrong = await c.form('/api/applications', Object.assign(new FormData(), {}));
      assert.equal(wrong.status, 422);
      assert.match(wrong.json.message, /gazetted employee form/i);

      // no application before the profile is complete
      const early = await c.post('/api/officer-applications', officerForm());
      assert.equal(early.status, 422);
      assert.match(early.json.message, /complete your profile first/i);

      // every field of the profile is checked
      const bad = async (over, field, why) => {
        const r = await c.form('/api/officer-profile', officerFd(profileForm(over)));
        assert.equal(r.status, 422, why);
        assert.ok(r.json.errors[field], `${field}: ${why}`);
      };
      for (const f of ['designation', 'pf_account_no', 'attached_with', 'tele_no', 'posting_letter_no', 'accommodation_details']) await bad({ [f]: '' }, f, `${f} is required`);
      await bad({ residence: '' }, 'residence', 'where the officer lives now');
      await bad({ pay_level: '' }, 'pay_level', 'pay level is required');
      await bad({ grade_pay: '' }, 'grade_pay', 'grade pay is required');
      await bad({ grade_pay: 1234 }, 'grade_pay', 'grade pay must be from the list');
      await bad({ pay_index: '' }, 'pay_index', 'the cell of the pay matrix is required');
      await bad({ pay_level: 'Level-17', pay_index: 2 }, 'pay_index', 'the cell must exist in that level');
      await bad({ tele_no: 'abc' }, 'tele_no', 'a real CUG no.');
      await bad({ date_of_reporting: '2999-01-01' }, 'date_of_reporting', 'not in the future');
      await bad({ posting_letter_date: '' }, 'posting_letter_date', 'posting order date');
      await bad({ reported_within_year: true }, 'previous_registration_no', 'a previous registration is asked for');
      await bad({ has_house: true }, 'house_locality', 'a house declared needs its details');
      await bad({ agrees_to_rules: false }, 'agrees_to_rules', 'the declaration must be accepted');
      for (const n of ['posting_order', 'handover_takeover', 'payslip']) {
        const r = await c.form('/api/officer-profile', officerFd(profileForm(), [n]));
        assert.equal(r.status, 422, `${n} is required`);
        assert.ok(r.json.errors[n]);
      }
      assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, false, 'nothing was saved by the failed attempts');

      const saved = await c.form('/api/officer-profile', officerFd(profileForm()));
      assert.equal(saved.status, 200, saved.text);
      assert.equal((await c.get('/api/auth/me')).json.user.profile_complete, true);
      // a later edit does not need the documents again
      assert.equal((await c.form('/api/officer-profile', officerFd(profileForm({ designation: 'Sr. DEN/Coord' }), ['posting_order', 'handover_takeover', 'payslip']))).status, 200);
      const prof = (await c.get('/api/officer-profile')).json;
      assert.equal(prof.profile.designation, 'Sr. DEN/Coord');
      assert.equal(prof.profile.last_pay_drawn, 144200);
      assert.deepEqual(prof.missing, []);

      // living in a government quarter: its type, colony and number are asked, and they feed the vacation form
      await bad({ residence: 'govt_quarter', current_quarter_type: 'IV' }, 'current_quarter_colony', 'the colony of the present quarter');
      await bad({ residence: 'govt_quarter', current_quarter_type: 'IV', current_quarter_colony: 'Railway Colony B' }, 'current_quarter_number', 'the number of the present quarter');
      assert.equal((await c.form('/api/officer-profile', officerFd(profileForm({ residence: 'govt_quarter', current_quarter_type: 'IV', current_quarter_colony: 'Railway Colony B', current_quarter_number: 'B-7', private_ownership: '' })))).status, 200);
      const gq = (await c.get('/api/officer-profile')).json.profile;
      assert.deepEqual([gq.current_quarter_type, gq.current_quarter_colony, gq.current_quarter_number], ['IV', 'Railway Colony B', 'B-7']);
      assert.deepEqual((await c.get('/api/vacations/options')).json.own_quarter, { quarter_type: 'IV', colony_name: 'Railway Colony B', quarter_number: 'B-7' }, 'the officer can vacate it');
      assert.equal((await c.form('/api/officer-profile', officerFd(profileForm({ designation: 'Sr. DEN/Coord' })))).status, 200, 'back to the private house');
      assert.equal((await c.get('/api/vacations/options')).json.own_quarter, null);

      // every field of the application is checked
      const badApp = async (over, field, why) => {
        const r = await c.post('/api/officer-applications', officerForm(over));
        assert.equal(r.status, 422, why);
        assert.ok(r.json.errors[field], `${field}: ${why}`);
      };
      await badApp({ accommodation_type: 'transit' }, 'entitled_type', 'transit needs the quarter type of the entitlement');
      await badApp({ accommodation_type: 'type_v_above', entitled_type: 'III' }, 'entitled_type', 'Type V and above: V, VI or VII');
      await badApp({ accommodation_type: 'penthouse' }, 'accommodation_type', 'from the list');
      await badApp({ colony_1: 'Nowhere' }, 'colony_1', 'localities come from the quarter master');
      await badApp({ colony_1: '' }, 'colony_1', 'the 1st locality is required');
      await badApp({ colony_2: '' }, 'colony_1', 'Type IV lists two localities, so both are mandatory (the first three are mandatory when the list is longer)');

      const ok = await c.post('/api/officer-applications', officerForm());
      assert.equal(ok.status, 201, ok.text);
      assert.equal((await c.post('/api/officer-applications', officerForm())).status, 422, 'one application at a time');

      // the clerk checks it like any application; it carries no points
      const listed = (await as.clerk.get('/api/applications?status=submitted')).json.data.find((a) => a.id === ok.json.id);
      assert.equal(listed.applicant_kind, 'officer');
      assert.equal((await as.clerk.post(`/api/applications/${ok.json.id}/verify`)).status, 200);
      const detail = (await c.get(`/api/applications/${ok.json.id}`)).json;
      assert.equal(detail.application.status, 'forwarded');
      assert.equal(detail.application.priority_score, 0);
      assert.equal(detail.officer.designation, 'Sr. DEN/Coord');
      assert.equal(detail.documents.length, 3, 'the profile documents are with the application');
      assert.equal(detail.officer.quarter_type, 'IV');
      assert.match(ok.json.reference_no, /^SUB-\d{8}-[A-Z0-9]{5}$/, 'provisional reference until the clerk approves');
      assert.equal(detail.officer.name, 'Anil Officer');
      const officerPdf = await as.clerk.get(`/api/applications/${ok.json.id}/pdf`);
      assert.equal(officerPdf.status, 200, officerPdf.text.slice(0, 200));
      assert.ok(officerPdf.text.startsWith('%PDF'), 'the gazetted employee form as a PDF too');
      assert.equal(detail.officer.last_pay_drawn, 144200, 'Level 14, cell 1 of the 7th CPC pay matrix');
      assert.equal(detail.officer.hrms_id, 'OFC001');
      assert.match(detail.application.priority_number, /^\d{8}-FR-IV-\d{4}$/, 'DDMMYYYY-FR-quarter type-number (gazetted: no category / service type)');
      assert.match(detail.application.reference_no, /^APP-\d{5}$/, 'application number made with it');

      // the officers' line is separate from the staff line of the same type
      const staff = (await as.admin.get('/api/approval-queue?type=IV')).json;
      assert.equal(staff.entries.length, 0, 'not in the staff line');
      assert.equal(staff.officers_pending, 1);
      const line = (await as.admin.get('/api/approval-queue?list=officers')).json;
      assert.equal(line.entries.length, 1);
      assert.equal(line.entries[0].application.officer_name, 'Anil Officer');
      assert.equal(line.entries[0].quarter_type, 'IV');
      assert.equal((await as.clerk.get('/api/approval-queue?list=officers')).status, 403, 'officers line: admin and super admin only');
      assert.equal((await c.get('/api/approval-queue?list=officers')).status, 403);

      // approval = allotment, in the officer's locality
      const res = await as.admin.post('/api/approval-queue/approve', { application_ids: [ok.json.id] });
      assert.equal(res.status, 200, res.text);
      assert.deepEqual([res.json.allotments[0].quarter_number, res.json.allotments[0].colony_name, res.json.allotments[0].choice_no], ['Q-201', 'Railway Colony B', 1]);
      assert.equal((await c.get(`/api/applications/${ok.json.id}`)).json.application.status, 'allotted');
      assert.equal((await as.admin.get('/api/approval-queue?list=officers')).json.entries.length, 0);
    } finally {
      const [[u]] = await pool.query("SELECT id FROM users WHERE email = 'anil.officer@rqms.test'");
      await pool.query("UPDATE allotments SET status = 'vacated' WHERE employee_profile_id IN (SELECT id FROM employee_profiles WHERE user_id = ?)", [u.id]);
      await pool.query("UPDATE quarters SET status = 'vacant' WHERE quarter_number = 'Q-201'");
      assert.equal((await as.super.del(`/api/admin/users/${u.id}`)).status, 200, 'the test officer is removed again');
    }
  });
});

describe('private accommodation eligibility', () => {
  test('living in an own house blocks applying; rented private and government quarters are fine', async () => {
    const { privateOwnershipBlock } = await import('../src/services/profile.js');
    assert.match(privateOwnershipBlock('private', 'own'), /cannot apply/i);
    assert.equal(privateOwnershipBlock('private', 'rented'), null);
    assert.match(privateOwnershipBlock('private', null), /update your profile/i, 'an old profile must say own / rented first');
    assert.equal(privateOwnershipBlock('govt_quarter', null), null);
    assert.equal(privateOwnershipBlock('govt_quarter_outside_delhi', 'own'), null);
  });
});

describe('quarter type eligibility by the present quarter', () => {
  test('a resident can apply only for the type just below or above, never the same one', async () => {
    const { allowedFromCurrentType, quarterMoveMessage } = await import('../src/domain.js');
    assert.deepEqual(allowedFromCurrentType('II'), ['I', 'III']);
    assert.deepEqual(allowedFromCurrentType('I'), ['II']);
    assert.equal(allowedFromCurrentType(null), null, 'not in a government quarter: no restriction');
    assert.match(quarterMoveMessage('II', 'II'), /same type/i);
    assert.match(quarterMoveMessage('II', 'IV'), /only for Type-I or Type-III/);
    assert.equal(quarterMoveMessage('II', 'I'), null);
    assert.equal(quarterMoveMessage('II', 'III'), null);
    assert.equal(quarterMoveMessage(undefined, 'III'), null);
  });
});

describe('gazetted entitlement by grade pay', () => {
  test('below 6600 Type-IV, 6600 Type-IV Special, above 6600 Type-V (or lower)', async () => {
    const { officerEntitledTypes, maxOfficerQuarterType } = await import('../src/domain.js');
    assert.equal(maxOfficerQuarterType(5400), 'IV');
    assert.equal(maxOfficerQuarterType(6600), 'IV-S');
    assert.equal(maxOfficerQuarterType(7600), 'V');
    assert.ok(!officerEntitledTypes(5400).includes('IV-S'));
    assert.ok(officerEntitledTypes(6600).includes('IV-S') && !officerEntitledTypes(6600).includes('V'));
    assert.ok(officerEntitledTypes(8900).includes('V') && !officerEntitledTypes(8900).includes('VI'));
  });
});

describe('grade pay and pay level go together (pay matrix)', () => {
  test('a pay level must be one of the levels of the grade pay', async () => {
    const { gradePayLevelMessage, GRADE_PAY_LEVELS } = await import('../src/services/payMatrix.js');
    assert.equal(gradePayLevelMessage(4200, 'Level-6'), null);
    assert.match(gradePayLevelMessage(4200, 'Level-7'), /Level 6/);
    assert.equal(gradePayLevelMessage(5400, 'Level-9'), null);
    assert.equal(gradePayLevelMessage(5400, 'Level-10'), null, 'grade pay 5400 appears at level 9 and level 10');
    assert.equal(gradePayLevelMessage(8900, 'Level-13A'), null);
    assert.equal(gradePayLevelMessage(10000, 'Level-14'), null);
    assert.equal(gradePayLevelMessage(null, 'Level-15'), null, 'levels 15-18 have no grade pay');
    assert.equal(Object.keys(GRADE_PAY_LEVELS).length, 14);
  });
});

describe('the admin role is removed (Employee -> Clerk -> Super Admin)', () => {
  test('a former admin becomes a super admin when the migration runs', async () => {
    const { runMigrations } = await import('../src/migrations.js');
    await pool.query("INSERT INTO roles (slug, name, created_at, updated_at) VALUES ('admin', 'Administrator', NOW(), NOW())");
    const [[adminRole]] = await pool.query("SELECT id FROM roles WHERE slug = 'admin'");
    const [res] = await pool.query("INSERT INTO users (name, email, mobile, password, is_active, created_at, updated_at) VALUES ('Old Admin', 'oldadmin@rqms.test', '9000011111', 'x', 1, NOW(), NOW())");
    await pool.query('INSERT INTO role_user (role_id, user_id) VALUES (?, ?)', [adminRole.id, res.insertId]);
    await runMigrations();
    assert.equal((await pool.query("SELECT COUNT(*) AS n FROM roles WHERE slug = 'admin'"))[0][0].n, 0);
    const [rows] = await pool.query("SELECT r.slug FROM role_user ru JOIN roles r ON r.id = ru.role_id WHERE ru.user_id = ?", [res.insertId]);
    assert.deepEqual(rows.map((r) => r.slug), ['super_admin']);
    await pool.query('DELETE FROM users WHERE id = ?', [res.insertId]);
  });
});

describe('applications Excel export', () => {
  test('staff can download it', async () => {
    const r = await as.admin.raw('/api/applications/export?status=submitted');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /spreadsheetml/);
    assert.match(r.headers.get('content-disposition'), /applications\.xlsx/);
  });
});

describe('old pending request linked by PF number', () => {
  test('the PF number on the profile brings the old request in as the application', async () => {
    await pool.query("INSERT INTO legacy_waiting_list (request_no, request_date, name, quarter_type, list_name, staff_kind, unit, category, pf_number, preferred_colonies) VALUES ('DRM/HP/LNK-17-000001', '2017-02-13', 'LINK me', 'II', 'Type-II', 'staff', 'HP', 'essential', '03401741', 'Railway Colony C')");
    const admin = await as.super.get('/api/legacy-waiting-list?q=03401741');
    assert.equal(admin.json.data.length, 1);

    const roles = (await as.super.get('/api/admin/roles')).json.roles;
    const made = await as.super.post('/api/admin/users', { name: 'Link Me', email: 'linkme@rqms.test', mobile: '9000022222', password: 'secret123', is_active: true, roles: [roles.find((r) => r.slug === 'employee').id] });
    assert.equal(made.status, 201, made.text);
    const c = client();
    await c.login('linkme@rqms.test', 'secret123');
    const none = await c.put('/api/profile', fullProfile({ name: 'Link Me', mobile: '9000022222', employee_id: 'EMPLNK1', hrms_id: 'LNK001', grade_pay: 2400, pay_level: 'Level-4' }));
    assert.equal(none.status, 200, none.text);
    assert.equal((await c.get('/api/applications')).json.data.length, 0, 'no PF number, nothing linked');

    // somebody else's PF number: the name does not match, nothing is linked
    const wrong = await c.put('/api/profile', fullProfile({ name: 'Ramesh Sharma', mobile: '9000022222', employee_id: 'EMPLNK1', hrms_id: 'LNK001', grade_pay: 2400, pay_level: 'Level-4', pf_number: '03401741' }));
    assert.equal(wrong.status, 200);
    assert.equal((await c.get('/api/applications')).json.data.length, 0, 'a different name cannot claim the request');
    assert.equal((await as.super.get('/api/legacy-waiting-list?q=03401741')).json.data.length, 1, 'still on the old list');
    const res = await c.put('/api/profile', fullProfile({ name: 'Link Me', mobile: '9000022222', employee_id: 'EMPLNK1', hrms_id: 'LNK001', grade_pay: 2400, pay_level: 'Level-4', pf_number: '0340 1741' }));
    assert.equal(res.status, 200, res.text);
    assert.match(res.json.message, /DRM\/HP\/LNK-17-000001/);
    const list = (await c.get('/api/applications')).json.data;
    assert.equal(list.length, 1);
    assert.equal(list[0].preferred_quarter_type, 'II');
    assert.match(String(list[0].applied_at), /2017-02-1[23]/, 'the old date is the date of priority');
    const detail = (await c.get(`/api/applications/${list[0].id}`)).json.application;
    assert.equal(detail.legacy_request_no, 'DRM/HP/LNK-17-000001');
    assert.deepEqual(detail.colony_preferences.map((p) => p.colony_name), ['Railway Colony C']);

    assert.equal((await as.super.get('/api/legacy-waiting-list?q=03401741')).json.data.length, 0, 'it left the old list');
    // saving again does not link twice
    await c.put('/api/profile', fullProfile({ name: 'Link Me', mobile: '9000022222', employee_id: 'EMPLNK1', hrms_id: 'LNK001', grade_pay: 2400, pay_level: 'Level-4', pf_number: '03401741' }));
    assert.equal((await c.get('/api/applications')).json.data.length, 1);
    await pool.query("DELETE FROM legacy_waiting_list WHERE request_no = 'DRM/HP/LNK-17-000001'");
  });
});


describe('name matching for the old list', () => {
  test('same person, different spelling', async () => {
    const { sameName } = await import('../src/services/legacyLink.js');
    assert.ok(sameName('RAJESH Kumar', 'Rajesh Kumar'));
    assert.ok(sameName('Sh. Rajesh Kumar', 'Rajesh Kumar Singh'));
    assert.ok(sameName('Vivekanand Kumar Singj', 'Vivekanand Kumar Singh'), 'one typo');
    assert.ok(sameName('R. K. Sharma', 'Rajesh Kumar Sharma'));
    assert.ok(!sameName('Rajesh Kumar', 'Suresh Kumar'));
    assert.ok(!sameName('Rajesh', ''));
  });
});

describe('old list: one Type-V line', () => {
  test('staff, gazetted and Safdarjung Type-V are merged', async () => {
    const { canonicalListName } = await import('../src/services/quarterImport.js');
    for (const n of ['Type-V', 'Gazetted Type-V', 'Gazetted Type-V Safdarjung']) assert.equal(canonicalListName(n), 'Type-V');
    assert.equal(canonicalListName('Gazetted Type-VI'), 'Gazetted Type-VI');
    assert.equal(canonicalListName('Type-IV'), 'Type-IV');
    await pool.query("INSERT INTO legacy_waiting_list (request_no, request_date, quarter_type, list_name, staff_kind) VALUES ('T5-A', '2017-01-01', 'V', 'Gazetted Type-V', 'gazetted'), ('T5-B', '2017-01-02', 'V', 'Gazetted Type-V Safdarjung', 'gazetted'), ('T5-C', '2017-01-03', 'V', 'Type-V', 'staff')");
    const { runMigrations } = await import('../src/migrations.js');
    await runMigrations();
    const lists = (await as.clerk.get('/api/legacy-waiting-list')).json.lists.filter((l) => /^(Gazetted )?Type-V\b/.test(l.list_name));
    assert.deepEqual(lists.map((l) => [l.list_name, Number(l.total)]), [['Type-V', 3]]);
    await pool.query("DELETE FROM legacy_waiting_list WHERE request_no LIKE 'T5-%'");
  });
});

describe('SMS helper', () => {
  test('mobile numbers are normalised', async () => {
    const { indianMobile } = await import('../src/services/sms.js');
    assert.equal(indianMobile('+91 98765 43210'), '9876543210');
    assert.equal(indianMobile('09876543210'), '9876543210');
    assert.equal(indianMobile('12345'), null);
  });
  test('TextGuru: posts the v22 parameters and treats anything but 1701 as a failure', async () => {
    const { config } = await import('../src/config/index.js');
    const { sendSms } = await import('../src/services/sms.js');
    const calls = [];
    const real = globalThis.fetch; const env = process.env.NODE_ENV;
    Object.assign(config.sms, { provider: 'textguru', username: 'user1', password: 'pw1', senderId: 'TGURUS', textPriority: 'App {1} priority {2}', textguruUrl: 'https://tg.test/api/' });
    config.sms.templates.priority = '1707000000000000001';
    let reply = '1701|success|919876543210:success';
    globalThis.fetch = async (url, init) => { calls.push({ url, body: String(init.body) }); return new Response(reply, { status: 200 }); };
    process.env.NODE_ENV = 'production';
    try {
      assert.ok(await sendSms({ mobile: '9876543210', event: 'application_forwarded_employee', vars: ['APP-1', 'P-9'], text: 'x' }));
      const sent = new URLSearchParams(calls[0].body);
      assert.deepEqual([sent.get('username'), sent.get('source'), sent.get('dmobile'), sent.get('dlttempid'), sent.get('message')], ['user1', 'TGURUS', '919876543210', '1707000000000000001', 'App APP-1 priority P-9']);
      reply = '1703|failed|Template mismatch or not approved';
      await assert.rejects(sendSms({ mobile: '9876543210', event: 'application_forwarded_employee', vars: ['A', 'B'], text: 'x' }), /1703/);
    } finally {
      globalThis.fetch = real; process.env.NODE_ENV = env;
      Object.assign(config.sms, { provider: '', username: '', password: '', senderId: '', textPriority: '' }); config.sms.templates.priority = '';
    }
  });
  test('the HTTP gateway URL and text are filled in', async () => {
    const { fillText, fillUrl } = await import('../src/services/sms.js');
    assert.equal(fillText('App {1}, priority {2}.', ['APP-00001', '1-FR']), 'App APP-00001, priority 1-FR.');
    assert.equal(fillUrl('https://x/api?u={username}&p={password}&to={mobile}&m={message}', { username: 'a b', password: 'p&1', mobile: '9876543210', message: 'Hi there' }), 'https://x/api?u=a%20b&p=p%261&to=9876543210&m=Hi%20there');
  });
});

describe('TextGuru reply parsing', () => {
  const run = async (reply) => {
    const { config } = await import('../src/config/index.js');
    const { sendSms } = await import('../src/services/sms.js');
    const real = globalThis.fetch; const env = process.env.NODE_ENV;
    Object.assign(config.sms, { provider: 'textguru', username: 'u', password: 'p', senderId: 'S', textPriority: '{2}' });
    config.sms.templates.priority = '1';
    globalThis.fetch = async () => new Response(reply, { status: 200 });
    process.env.NODE_ENV = 'production';
    try { return await sendSms({ mobile: '9876543210', event: 'application_forwarded_employee', vars: ['a', 'b'], text: 'x' }); } finally {
      globalThis.fetch = real; process.env.NODE_ENV = env;
      Object.assign(config.sms, { provider: '', username: '', password: '', senderId: '', textPriority: '' }); config.sms.templates.priority = '';
    }
  };
  test('success in any shape is sent, failures are not', async () => {
    assert.equal(await run('1701|success|919876543210:success'), '1701|success|919876543210:success');
    assert.ok(await run('{"status":"success","code":1701}'));
    assert.ok(await run('OK 1701 \n'));
    await assert.rejects(run('1703|failed|Template mismatch or not approved'), /1703/);
    await assert.rejects(run('1702|failed|Invalid credentials'), /1702/);
    await assert.rejects(run('{"status":"failed"}'), /failed/);
  });
});

describe('possession slip for a quarter allotted outside the system (letter of Div / Med / HQ / RPF / DAHC)', () => {
  const url = '/api/possession-requests';
  const letterBody = (over = {}) => ({ ...slipBody(), letter_issuer: 'hq', letter_no: 'HQ/EST/77/2030', letter_date: '2026-01-10', quarter_colony: 'Railway Colony A', quarter_number: 'LTR-1', quarter_type: 'III', ...over });
  let first, ravi;

  test('the employee applies with the letter; a quarter that is not in the master has to be added by the SSE/Estate', async () => {
    await pool.query("UPDATE employee_profiles SET has_active_allotment = 0 WHERE employee_id IN ('EMP1002', 'EMP1001')");
    await pool.query("UPDATE possession_slips SET status = 'signed' WHERE status IN ('submitted', 'approved')");
    const opts = (await as.employee2.get(`${url}/options`)).json;
    assert.equal(opts.can_apply, true, JSON.stringify(opts));
    assert.deepEqual(Object.keys(opts.letter_issuers), ['div', 'med', 'hq', 'rpf'], 'DAHC is not a letter the employee can pick');

    assert.equal((await as.employee2.form(url, toForm(letterBody()))).status, 422, 'the letter is attached');
    const noNo = await as.employee2.form(url, toForm(letterBody({ letter_no: '' }), 'letter.pdf'));
    assert.equal(noNo.status, 422);
    assert.ok(noNo.json.errors.letter_no);
    const future = await as.employee2.form(url, toForm(letterBody({ letter_date: '2999-01-01' }), 'letter.pdf'));
    assert.equal(future.status, 422);
    assert.ok(future.json.errors.letter_date);
    const badFile = new FormData();
    for (const [k, v] of Object.entries(letterBody())) badFile.append(k, String(v));
    badFile.append('letter', new Blob(['x'], { type: 'text/plain' }), 'letter.exe');
    assert.equal((await as.employee2.form(url, badFile)).status, 422, 'only pdf, jpg, png');
    assert.equal((await as.super.form(url, toForm(letterBody(), 'letter.pdf'))).status, 403);

    const asked = await as.employee2.form(url, toForm(letterBody(), 'letter.pdf'));
    assert.equal(asked.status, 201, asked.text);
    first = asked.json.id;
    assert.equal((await as.employee2.form(url, toForm(letterBody({ quarter_number: 'LTR-2' }), 'letter.pdf'))).status, 422, 'one request at a time');

    const d = (await as.estate.get(`${url}/${first}`)).json;
    assert.equal(d.request.source, 'letter');
    assert.equal(d.request.letter_no, 'HQ/EST/77/2030');
    assert.equal(d.quarter.quarter_number, 'LTR-1');
    assert.equal(d.quarter_check.found, false);
    assert.ok(d.letter_file.id, 'the letter is attached');
    assert.equal((await as.estate.raw(`/api/documents/${d.letter_file.id}`)).status, 200);
    assert.equal((await as.clerk.raw(`/api/documents/${d.letter_file.id}`)).status, 200);
    assert.equal((await as.employee2.raw(`/api/documents/${d.letter_file.id}`)).status, 200, 'the owner');
    assert.equal((await as.employee.raw(`/api/documents/${d.letter_file.id}`)).status, 403, 'not another employee');
    assert.equal((await as.employee.get(`${url}/${first}`)).status, 403);

    const refused = await as.estate.post(`${url}/${first}/approve`, {});
    assert.equal(refused.status, 422);
    assert.match(refused.json.message, /not in the quarter master/);
    assert.equal((await pool.query("SELECT COUNT(*) AS n FROM allotments WHERE remarks LIKE '%HQ/EST/77/2030%'"))[0][0].n, 0, 'nothing was allotted');
    // the SSE/Estate cannot add the quarter to the master any more (an old "create_quarter" flag does nothing); the super admin adds it
    assert.equal((await as.estate.post(`${url}/${first}/approve`, { create_quarter: true })).status, 422);
    assert.equal((await as.admin.post('/api/quarters', { quarter_number: 'LTR-1', quarter_type: 'III', colony_name: 'Railway Colony A', station: 'NDLS', status: 'vacant', pool: 'HQ' })).status, 201);
    const ok = await as.estate.post(`${url}/${first}/approve`, {});
    assert.equal(ok.status, 200, ok.text);
    const [[mq]] = await pool.query("SELECT * FROM quarters WHERE quarter_number = 'LTR-1'");
    assert.equal(mq.status, 'allotted');
    const d2 = (await as.estate.get(`${url}/${first}`)).json;
    assert.equal(d2.request.status, 'approved');
    assert.equal(d2.allotment.status, 'accepted');
    assert.equal((await as.estate.post(`${url}/${first}/sign`, CHARGES)).status, 200);
    const [[q]] = await pool.query("SELECT status, current_occupant_id FROM quarters WHERE quarter_number = 'LTR-1'");
    assert.equal(q.status, 'occupied');
    assert.equal((await as.employee2.get('/api/profile')).json.profile.has_active_allotment, true);
    const mine = (await as.employee2.get(`/api/allotments/${d2.allotment.id}`)).json;
    assert.equal(mine.possession_request.status, 'signed');
    assert.equal((await as.employee2.get(`${url}/options`)).json.can_apply, false);
    assert.equal((await as.employee2.form(url, toForm(letterBody({ quarter_number: 'LTR-3' }), 'letter.pdf'))).status, 422, 'holds a quarter now');
  });

  test('a quarter that the master shows as occupied is flagged; the SSE/Estate may approve it only after confirming, and the earlier record is closed', async () => {
    const asked = await as.employee.form(url, toForm(letterBody({ letter_no: 'DIV/EST/12/2030' }), 'letter.png'));
    assert.equal(asked.status, 201, asked.text);
    ravi = asked.json.id;
    const d = (await as.estate.get(`${url}/${ravi}`)).json;
    assert.equal(d.quarter_check.found, true);
    assert.equal(d.quarter_check.ok, false);
    assert.equal(d.quarter_check.quarter.status, 'occupied');
    assert.ok(d.quarter_check.holder, 'who holds it now is shown');
    assert.match(d.quarter_check.message, /occupied/);
    assert.equal((await as.employee.get(`${url}/${ravi}`)).json.quarter_check, null, 'the employee does not see this');

    const refused = await as.estate.post(`${url}/${ravi}/approve`, {});
    assert.equal(refused.status, 422);
    assert.match(refused.json.message, /occupied/);
    // the details can be corrected by the SSE/Estate: a quarter number that does not exist needs "add it"
    assert.equal((await as.estate.post(`${url}/${ravi}/approve`, { quarter: { quarter_number: 'LTR-9', colony_name: 'Railway Colony A', quarter_type: 'III' } })).status, 422);
    const ok = await as.estate.post(`${url}/${ravi}/approve`, { override: true });
    assert.equal(ok.status, 200, ok.text);
    const [[old]] = await pool.query("SELECT al.status, al.vacated_on FROM allotments al JOIN quarters q ON q.id = al.quarter_id JOIN employee_profiles p ON p.id = al.employee_profile_id WHERE q.quarter_number = 'LTR-1' AND p.employee_id = 'EMP1002'");
    assert.equal(old.status, 'vacated', 'the earlier holder\'s allotment is closed');
    assert.ok(old.vacated_on);
    assert.equal((await as.employee2.get('/api/profile')).json.profile.has_active_allotment, false);
    assert.equal((await as.estate.post(`${url}/${ravi}/sign`, CHARGES)).status, 200);
    const q = (await as.clerk.get('/api/quarters?q=LTR-1')).json.data[0];
    assert.equal(q.status, 'occupied');
    assert.equal((await as.clerk.get(`/api/quarters/${q.id}`)).json.quarter.occupant_name, 'Ravi Kumar');
    // the first signed slip and the second one carry different running numbers
    const [[a]] = await pool.query('SELECT slip_no FROM possession_slips WHERE id = ?', [first]);
    const [[b]] = await pool.query('SELECT slip_no FROM possession_slips WHERE id = ?', [ravi]);
    assert.notEqual(a.slip_no, b.slip_no);
    assert.ok(Number(b.slip_no.split('/').at(-1)) > Number(a.slip_no.split('/').at(-1)));
    const audit = (await as.super.get('/api/audit?action=quarter.holder_closed')).json.data;
    assert.ok(audit.length >= 1, 'closing the earlier record is on the audit trail');
  });
});

describe('forms remember what the employee typed before', () => {
  test('the vacation and possession forms offer the details of the earlier request; the Aadhaar number may carry spaces', async () => {
    // Ravi has made a possession slip request and a vacation request earlier in this run
    const vac = (await as.employee.get('/api/vacations/options')).json;
    assert.equal(vac.previous.aadhaar_no.replace(/\s/g, ''), '234567890124');
    assert.ok(vac.previous.office_address && vac.previous.bill_unit_no && vac.previous.pf_no);
    const pos = (await as.employee.get('/api/possession-requests/options')).json;
    assert.equal(pos.previous.aadhaar_no.replace(/\s/g, ''), '234567890124');
    assert.equal(pos.previous.pf_no, vac.previous.pf_no);
    // somebody who never filled a form gets empty values, not an error
    const none = (await as.power.get('/api/vacations/options')).json.previous;
    assert.equal(none.aadhaar_no, '');
    // the number with spaces (as the form shows it) is accepted and kept without them
    const spaced = await as.employee2.post('/api/vacations', { ...vacationForm({ aadhaar_no: '2345 6789 0124' }), allotment_id: 999999 });
    assert.notEqual(spaced.json.errors?.aadhaar_no, 'Aadhaar'); // the allotment is wrong, the Aadhaar number is not what fails
    assert.equal(spaced.json.errors?.aadhaar_no, undefined);
  });
});

describe('the four kinds of request (popular / unpopular / change / alternate accommodation)', () => {
  const applyAs = async (c, fields, file) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    if (file) { fd.append('documents', new Blob(['%PDF-1.1 certificate'], { type: 'application/pdf' }), 'certificate.pdf'); fd.append('document_categories', 'medical_certificate'); }
    return c.form('/api/applications', fd);
  };

  test('a change in the same type needs a reason, a certificate and a quarter the employee lives in', async () => {
    const nu = client();
    await nu.login('new@rqms.test', 'secret123'); // lives in a Type-III quarter (possession taken in an earlier test)
    const opts = (await nu.get('/api/applications/request-options')).json;
    assert.deepEqual(opts.categories.map((c) => c.value), ['popular', 'unpopular', 'change', 'alternate']);
    assert.equal(opts.held.quarter_type, 'III');
    assert.equal((await as.employee2.get('/api/applications/request-options')).status, 200);

    // somebody who holds a quarter cannot make an ordinary request, but may ask for a change
    assert.equal((await applyAs(nu, { preferred_quarter_type: 'III', colony_1: 'Railway Colony A' })).status, 422, 'popular: still blocked for a holder');
    const base = { request_category: 'change', preferred_quarter_type: 'III', colony_1: 'Railway Colony A' };
    const noReason = await applyAs(nu, base, true);
    assert.equal(noReason.status, 422); assert.ok(noReason.json.errors.reason);
    const otherType = await applyAs(nu, { ...base, preferred_quarter_type: 'II', reason: 'Medical' }, true);
    assert.equal(otherType.status, 422); assert.ok(otherType.json.errors.preferred_quarter_type, 'only the same type');
    const noFile = await applyAs(nu, { ...base, reason: 'Medical' });
    assert.equal(noFile.status, 422); assert.ok(noFile.json.errors.documents, 'the certificate is needed');
    assert.equal((await applyAs(nu, { request_category: 'bogus', preferred_quarter_type: 'III' })).status, 422);
    // Options 2, 3 and 4 are only for somebody who lives in a government quarter: a fresh applicant sees Option 1 only
    const fresh = (await as.clerk.get('/api/applications/request-options')).json;
    assert.equal(fresh.held, null);
    assert.deepEqual(fresh.categories.map((c) => c.value), ['popular']);
    for (const request_category of ['unpopular', 'change', 'alternate']) {
      const none = await applyAs(as.clerk, { ...base, request_category, reason: 'Medical' }, true);
      assert.equal(none.status, 422, request_category);
      assert.ok(none.json.errors.request_category, request_category);
    }
  });

  test('a change request goes through the clerk into its own line; approving allots the new quarter and its possession slip is allowed while the old one is held', async () => {
    const nu = client();
    await nu.login('new@rqms.test', 'secret123');
    // a vacant Type-III quarter for the change (the colony must be one of the master's)
    assert.equal((await as.super.post('/api/quarters', { quarter_number: 'CHG-1', quarter_type: 'III', colony_name: 'Railway Colony A', station: 'NDLS', status: 'vacant' })).status, 201);
    const made = await applyAs(nu, { request_category: 'change', preferred_quarter_type: 'III', colony_1: 'Railway Colony A', reason: 'Quarter is condemned' }, true);
    assert.equal(made.status, 201, made.text);
    const detail = (await nu.get(`/api/applications/${made.json.id}`)).json.application;
    assert.equal(detail.request_category, 'change');
    assert.equal(detail.special_grounds, 'Quarter is condemned');
    assert.equal((await as.clerk.post(`/api/applications/${made.json.id}/verify`)).status, 200);

    // its own line: not in the popular line, in the change line
    const popular = (await as.admin.get('/api/approval-queue?type=III')).json;
    assert.equal(popular.request, 'popular');
    assert.ok(!popular.entries.some((e) => e.application.id === made.json.id));
    const line = (await as.admin.get('/api/approval-queue?type=III&request=change')).json;
    assert.equal(line.request, 'change');
    assert.deepEqual(line.entries.map((e) => e.application.id), [made.json.id]);
    assert.equal(line.entries[0].application.request_category, 'change');
    assert.equal(line.categories.find((c) => c.request_category === 'change').pending, 1);
    assert.equal(line.entries[0].rank, 1);
    const xls = await as.admin.raw('/api/approval-queue/export?type=III&request=change');
    assert.equal(xls.status, 200);

    const ok = await as.admin.post('/api/approval-queue/approve', { application_ids: [made.json.id] });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.allotments[0].colony_name, 'Railway Colony A');
    const newAllotment = ok.json.allotments[0].allotment_id;

    // he still holds the old quarter, yet may apply for the possession slip of the new one
    const options = (await nu.get('/api/possession-requests/options')).json;
    assert.equal(options.block, null, options.block);
    const req = await nu.form('/api/possession-requests', toForm({ ...slipBody(), allotment_id: newAllotment }));
    assert.equal(req.status, 201, req.text);
    // the SSE/Estate is shown the quarter being left, for "Change from"
    const view = (await as.estate.get(`/api/possession-requests/${req.json.id}`)).json;
    assert.ok(view.held_quarter?.quarter_number, 'the old quarter is shown');
    assert.equal((await as.estate.post(`/api/possession-requests/${req.json.id}/reject`, { remarks: 'test only' })).status, 200);
  });
});

describe('the vacant list and the list for the DAHC meeting', () => {
  const ExcelJS = async () => (await import('exceljs')).default;
  const load = async (client, url, filename) => {
    const r = await client.raw(url);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /spreadsheetml/);
    assert.match(r.headers.get('content-disposition'), filename);
    const wb = new (await ExcelJS()).Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
    return wb;
  };

  test('the vacant list: counts by type and colony, the Quarter Master filter and its Excel file', async () => {
    const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM quarters WHERE status = 'vacant'");
    for (const who of ['clerk', 'estate', 'super']) {
      const s = (await as[who].get('/api/quarters/vacant-summary')).json;
      assert.equal(s.total, Number(n));
      assert.equal(s.by_type.reduce((a, t) => a + t.vacant, 0), Number(n));
      assert.equal(s.by_colony.reduce((a, c) => a + c.vacant, 0), Number(n));
    }
    assert.equal((await as.employee.get('/api/quarters/vacant-summary')).status, 403);
    const list = (await as.estate.get('/api/quarters?status=vacant&per_page=100')).json;
    assert.ok(list.data.length > 0 && list.data.every((q) => q.status === 'vacant'));
    assert.ok('vacant_since' in list.data[0]);

    assert.equal((await as.employee.raw('/api/quarters/export?status=vacant')).status, 403);
    const wb = await load(as.estate, '/api/quarters/export?status=vacant', /quarters-vacant-list\.xlsx/);
    const rows = []; wb.worksheets[0].eachRow((row, i) => { if (i > 4) rows.push(row.values.slice(1)); });
    assert.equal(rows.length, Number(n), 'one row per vacant quarter');
    assert.ok(rows.every((r) => r[4] === 'vacant'));
    const t3 = await load(as.clerk, '/api/quarters/export?status=vacant&type=III', /quarters/);
    let count = 0; t3.worksheets[0].eachRow((row, i) => { if (i > 4) { count += 1; assert.equal(row.getCell(1).value, 'Type-III'); } });
    assert.equal(count, (list.data.filter((q) => q.quarter_type === 'III')).length);
  });

  test('the DAHC list: counts and an Excel file with a sheet per kind of request, the gazetted line and the vacant quarters', async () => {
    assert.equal((await as.clerk.get('/api/approval-queue/dahc-list')).status, 403);
    assert.equal((await as.estate.raw('/api/approval-queue/dahc-list/export')).status, 403);
    const c = (await as.admin.get('/api/approval-queue/dahc-list')).json;
    assert.deepEqual(c.requests.map((r) => r.request_category), ['popular', 'unpopular', 'change', 'alternate']);
    assert.ok(c.vacant_total >= 0);
    const wb = await load(as.admin, '/api/approval-queue/dahc-list/export', /dahc-meeting-list\.xlsx/);
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Popular', 'Unpopular', 'Change (same type)', 'Alternate accommodation', 'Gazetted employees', 'Vacant quarters']);
    // a request that waits in the line shows in its sheet, with the reason
    const nu = client(); await nu.login('new@rqms.test', 'secret123');
    const fd = new FormData();
    fd.append('request_category', 'unpopular'); fd.append('preferred_quarter_type', 'III'); fd.append('colony_1', 'Railway Colony A');
    // he still lives in his quarter (Option 2 is for somebody who does); his earlier requests are finished
    await pool.query("UPDATE allotments al JOIN employee_profiles p ON p.id = al.employee_profile_id JOIN users u ON u.id = p.user_id SET al.status = 'vacated' WHERE u.email = 'new@rqms.test' AND al.status IN ('offered', 'accepted')");
    await pool.query("UPDATE quarter_applications a JOIN employee_profiles p ON p.id = a.employee_profile_id JOIN users u ON u.id = p.user_id SET a.status = 'rejected' WHERE u.email = 'new@rqms.test'");
    const made = await nu.form('/api/applications', fd);
    assert.equal(made.status, 201, made.text);
    assert.equal((await as.clerk.post(`/api/applications/${made.json.id}/verify`)).status, 200);
    const after = (await as.admin.get('/api/approval-queue/dahc-list')).json;
    assert.equal(after.requests.find((r) => r.request_category === 'unpopular').waiting, 1);
    const wb2 = await load(as.admin, '/api/approval-queue/dahc-list/export', /dahc-meeting-list/);
    const ws = wb2.getWorksheet('Unpopular');
    const names = []; ws.eachRow((row, i) => { if (i > 4) names.push(row.getCell(3).value); });
    assert.equal(names.length, 1);
    assert.equal(ws.getRow(5).getCell(1).value, 'Type-III');
  });
});

describe('pendency at the desks (Sr. DEN oversight)', () => {
  test('only the Super Admin sees it; every waiting request is at one desk; 15+ days is highlighted', async () => {
    for (const email of ['emp@rqms.test', 'clerk@rqms.test', 'estate@rqms.test', 'power@rqms.test']) { // (works@ is deactivated by an earlier test)
      const c = client(); await c.login(email); // fresh sessions: earlier tests change some of the shared ones
      assert.equal((await c.get('/api/pendency')).status, 403, email);
      assert.equal((await c.raw('/api/pendency/export')).status, 403, email);
    }
    const admin = client(); await admin.login('super@rqms.test');
    // the unpopular request of the previous test waits in the approval queue: make it 20 days old
    const [[app]] = await pool.query("SELECT a.id, a.reference_no FROM quarter_applications a WHERE a.status = 'forwarded' AND a.request_category = 'unpopular' LIMIT 1");
    assert.ok(app, 'a forwarded unpopular application');
    await pool.query("UPDATE quarter_applications SET forwarded_at = DATE_SUB(NOW(), INTERVAL 20 DAY) WHERE id = ?", [app.id]);

    const d = (await admin.get('/api/pendency')).json;
    assert.equal(d.overdue_days, 15);
    assert.deepEqual(d.desks.map((x) => x.desk), ['clerk', 'super_admin', 'sse_estate', 'sse_works', 'sse_power']);
    assert.equal(d.desks.reduce((n, x) => n + x.waiting, 0), d.total, 'every request is at exactly one desk');
    assert.equal(d.items.length, d.total);
    const mine = d.items.find((i) => i.ref === app.reference_no);
    assert.equal(mine.desk, 'super_admin');
    assert.equal(mine.age_days, 20);
    assert.equal(mine.overdue, true);
    assert.match(mine.detail, /Unpopular/);
    assert.ok(d.items.every((i, k) => k === 0 || d.items[k - 1].age_days >= i.age_days), 'oldest first');
    assert.equal(d.desks.find((x) => x.desk === 'super_admin').overdue >= 1, true);

    const late = (await admin.get('/api/pendency?overdue=1')).json;
    assert.ok(late.items.length >= 1 && late.items.every((i) => i.overdue && i.age_days >= 15));
    const desk = (await admin.get('/api/pendency?desk=super_admin')).json;
    assert.ok(desk.items.every((i) => i.desk === 'super_admin'));

    const r = await admin.raw('/api/pendency/export?overdue=1');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /pendency-overdue\.xlsx/);
    const wb = new (await import('exceljs')).default.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
    assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Pending requests']);
    let n = 0; wb.getWorksheet('Pending requests').eachRow((row, i) => { if (i > 4) { n += 1; assert.ok(Number(row.getCell(9).value) >= 15); } });
    assert.equal(n, late.items.length);
  });

  test('a vacation and a possession slip show at the desk that has to act', async () => {
    // a submitted possession request / vacation may or may not exist at this point: make them visible through the database
    const d = (await as.admin.get('/api/pendency')).json;
    for (const i of d.items) {
      if (i.kind === 'Possession slip') assert.equal(i.desk, 'sse_estate');
      if (i.kind === 'Vacation') assert.ok(['sse_works', 'sse_power', 'sse_estate'].includes(i.desk));
      assert.match(i.path, /^\/(applications|possession|vacations)\/\d+$/);
    }
  });
});

describe('the SSE/Estate dashboard shows the completed possession forms', () => {
  test('only the SSE/Estate gets the list, with the form data and the letter', async () => {
    const est = client(); await est.login('estate@rqms.test');
    const d = (await est.get('/api/dashboard')).json;
    assert.ok(Array.isArray(d.possession_desk));
    assert.ok(d.possession_desk.length > 0, 'there are possession requests by now');
    const r = d.possession_desk[0];
    for (const k of ['employee_name', 'status', 'quarter_number', 'possession_from', 'letter_no']) assert.ok(k in r, k);
    assert.ok(['submitted', 'approved', 'signed'].includes(r.status));
    assert.ok(d.possession_desk.every((x, i, a) => i === 0 || ['submitted', 'approved', 'signed'].indexOf(a[i - 1].status) <= ['submitted', 'approved', 'signed'].indexOf(x.status)), 'waiting ones first');
    const emp = client(); await emp.login('emp@rqms.test');
    assert.equal((await emp.get('/api/dashboard')).json.possession_desk, null);
    assert.equal((await as.admin.get('/api/dashboard')).json.possession_desk, null);
  });
});

describe('key handover (SSE/Estate gives the keys to the employee)', () => {
  test('recorded by the SSE/Estate after signing, shown to the employee', async () => {
    const { todayStr } = await import('../src/utils/dates.js');
    const est = client(); await est.login('estate@rqms.test');
    const emp = client(); await emp.login('emp@rqms.test');
    const signed = (await est.get('/api/possession-requests?status=signed&per_page=50')).json.data;
    assert.ok(signed.length > 0);
    const id = signed[0].id;
    assert.equal((await emp.post(`/api/possession-requests/${id}/keys`, { date: todayStr() })).status, 403, 'only the SSE/Estate');
    assert.equal((await est.post(`/api/possession-requests/${id}/keys`, { from: 'iow_office', date: '2999-01-01' })).status, 422, 'not in the future');
    assert.equal((await est.post(`/api/possession-requests/${id}/keys`, { from: 'iow_office' })).status, 422, 'a date is needed');
    assert.equal((await est.post(`/api/possession-requests/${id}/keys`, { date: todayStr() })).status, 422, 'who handed them over is needed');
    assert.equal((await est.get(`/api/possession-requests/${id}`)).json.request.keys_handed_from, 'quarter_section', 'recorded when the slip was signed');
    const ok = await est.post(`/api/possession-requests/${id}/keys`, { from: 'iow_office', date: todayStr() });
    assert.equal(ok.status, 200, ok.text);
    const detail = (await est.get(`/api/possession-requests/${id}`)).json;
    assert.equal(detail.request.keys_handed_on, todayStr());
    assert.equal(detail.request.keys_handed_from, 'iow_office');
    assert.equal(detail.request.keys_handed_from_label, 'Handed over from the IOW office');
    assert.equal(detail.can_record_keys, true);
    assert.equal((await emp.get(`/api/possession-requests/${id}`)).json.request.keys_handed_on, todayStr(), 'the employee sees the date');
    // not before the slip is signed
    const waiting = (await est.get('/api/possession-requests?status=submitted&per_page=50')).json.data[0] ?? (await est.get('/api/possession-requests?status=approved&per_page=50')).json.data[0];
    if (waiting) assert.equal((await est.post(`/api/possession-requests/${waiting.id}/keys`, { from: 'iow_office', date: todayStr() })).status, 422);
  });
});

import { first, query, scalar } from './db.js';

/**
 * Idempotent schema upgrades for databases created by an earlier version of schema.sql.
 * (Fresh installs already get the final schema from database/schema.sql.)
 * Add new entries at the end; each one must be safe to run any number of times.
 */
const columnExists = async (table, column) =>
  (await scalar(
    'SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?',
    [table, column],
  )) > 0;

/** "add this column to this table unless it is already there" */
const addColumn = (table, column, definition) => ({
  name: `${table}.${column}`,
  async run() {
    if (await columnExists(table, column)) return false;
    await query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  },
});

const indexExists = async (table, index) =>
  (await scalar(
    'SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?',
    [table, index],
  )) > 0;

const constraintExists = async (table, name) =>
  (await scalar(
    'SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema = DATABASE() AND table_name = ? AND constraint_name = ?',
    [table, name],
  )) > 0;

/** "add this index unless it exists" */
const addIndex = (table, name, columns) => ({
  name: `${table}.${name}`,
  async run() {
    if (await indexExists(table, name)) return false;
    await query(`ALTER TABLE ${table} ADD INDEX ${name} (${columns})`);
    return true;
  },
});

/** "add this foreign key unless it exists" */
const addForeignKey = (table, name, definition) => ({
  name: `${table}.${name}`,
  async run() {
    if (await constraintExists(table, name)) return false;
    await query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition}`);
    return true;
  },
});

/** "create this table unless it exists" (keep the DDL identical to database/schema.sql) */
const createTable = (name, ddl) => ({
  name: `create ${name}`,
  async run() {
    const exists = await scalar(
      'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?',
      [name],
    );
    if (exists) return false;
    await query(ddl);
    return true;
  },
});

const LEGACY_WAITING_LIST_DDL = `CREATE TABLE legacy_waiting_list (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_no     VARCHAR(100) NOT NULL,            -- e.g. DRM/BTHP/MAR-17-000002
  request_date   DATE NULL,                        -- in the line since
  name           VARCHAR(255) NULL,
  designation    VARCHAR(255) NULL,
  quarter_type   VARCHAR(10) NOT NULL,             -- I..VII
  category       VARCHAR(20) NULL,                 -- essential / non_essential
  pay_scale      VARCHAR(50) NULL,
  pf_number      VARCHAR(50) NULL,
  unit           VARCHAR(50) NULL,                 -- issuing unit in the request number (BTHP, HP ...)
  list_name      VARCHAR(60) NULL,                 -- which list: Type-II, Transit flat, Type-IV Spl ...
  staff_kind     VARCHAR(20) NULL,                 -- staff / gazetted
  present_accommodation VARCHAR(255) NULL,
  preferred_colonies    VARCHAR(500) NULL,         -- places of registration, in order
  contact_no     VARCHAR(30) NULL,
  remarks        VARCHAR(500) NULL,
  list_order     INT UNSIGNED NULL,                -- position on the source sheet (gazetted lists)
  created_at     DATETIME NULL,
  updated_at     DATETIME NULL,
  UNIQUE KEY lwl_request_unique (request_no),
  KEY lwl_type_date_index (quarter_type, request_date),
  KEY lwl_list_index (list_name, list_order, request_date),
  KEY lwl_pf_index (pf_number)
) ENGINE=InnoDB`;

const POSSESSION_SLIPS_DDL = `CREATE TABLE possession_slips (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  allotment_id BIGINT UNSIGNED NOT NULL,
  data         LONGTEXT NOT NULL,                 -- the Possession Slip + Identity Slip + Undertaking as submitted (JSON)
  submitted_by BIGINT UNSIGNED NULL,
  created_at   DATETIME NULL,
  updated_at   DATETIME NULL,
  UNIQUE KEY possession_slips_allotment_unique (allotment_id),
  CONSTRAINT possession_slips_allotment_fk FOREIGN KEY (allotment_id) REFERENCES allotments (id) ON DELETE CASCADE
) ENGINE=InnoDB`;

const USER_SIGNATURES_DDL = `CREATE TABLE user_signatures (
  user_id    BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  image      MEDIUMTEXT NOT NULL,                       -- PNG as a data URL
  created_at DATETIME NULL,
  updated_at DATETIME NULL,
  CONSTRAINT user_signatures_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB`;

const COLONY_PREFERENCES_DDL = `CREATE TABLE application_colony_preferences (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  quarter_application_id BIGINT UNSIGNED NOT NULL,
  priority               TINYINT UNSIGNED NOT NULL,
  colony_name            VARCHAR(255) NOT NULL,
  created_at             DATETIME NULL,
  updated_at             DATETIME NULL,
  UNIQUE KEY acp_application_priority_unique (quarter_application_id, priority),
  KEY acp_colony_index (colony_name(100)),
  CONSTRAINT acp_application_fk FOREIGN KEY (quarter_application_id) REFERENCES quarter_applications (id) ON DELETE CASCADE
) ENGINE=InnoDB`;

const PASSWORD_RESETS_DDL = `CREATE TABLE password_resets (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id     BIGINT UNSIGNED NOT NULL,
  code_hash   VARCHAR(255) NOT NULL,        -- bcrypt of the 6-digit code e-mailed to the user
  expires_at  DATETIME NOT NULL,
  attempts    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at  DATETIME NULL,
  KEY pr_user_index (user_id, created_at),
  CONSTRAINT pr_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB`;

// Order matters: later entries may reference columns added by earlier ones (AFTER ...).
const MIGRATIONS = [
  {
    // The line is now one per quarter type (not per station): unify existing entries and re-rank.
    name: 'waiting_list_entries one queue per type',
    async run() {
      const moved = await query('UPDATE waiting_list_entries SET station = NULL WHERE station IS NOT NULL');
      if (moved.affectedRows === 0) return false;
      const { reRank } = await import('./services/waitingList.js');
      for (const row of await query('SELECT DISTINCT quarter_type FROM waiting_list_entries')) await reRank(row.quarter_type);
      return true;
    },
  },
  {
    // The same colony may have a Type-I and a Type-II quarter with the same number: the type is part of the identity now.
    // (Prefix lengths keep the key under InnoDB's 3072-byte limit.)
    name: 'quarters unique key includes the type',
    async run() {
      if (await indexExists('quarters', 'quarters_unique_per_type')) return false;
      const drop = (await indexExists('quarters', 'quarters_station_colony_number_unique')) ? 'DROP INDEX quarters_station_colony_number_unique, ' : '';
      await query(`ALTER TABLE quarters ${drop}ADD UNIQUE KEY quarters_unique_per_type (station(100), colony_name(100), quarter_number(100), quarter_type)`);
      return true;
    },
  },
  {
    name: 'employee_profiles.employee_id optional',
    async run() {
      const nullable = await scalar(
        "SELECT is_nullable FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'employee_profiles' AND column_name = 'employee_id'",
      );
      if (nullable !== 'NO') return false;
      await query('ALTER TABLE employee_profiles MODIFY employee_id VARCHAR(255) NULL');
      return true;
    },
  },
  addColumn('employee_profiles', 'category_certificate_id', 'BIGINT UNSIGNED NULL AFTER retirement_date'),
  addColumn('employee_profiles', 'hrms_id', 'VARCHAR(6) NULL AFTER employee_id'),
  {
    name: 'employee_profiles.employee_profiles_hrms_id_unique',
    async run() {
      if (await indexExists('employee_profiles', 'employee_profiles_hrms_id_unique')) return false;
      await query('ALTER TABLE employee_profiles ADD UNIQUE KEY employee_profiles_hrms_id_unique (hrms_id)');
      return true;
    },
  },
  addColumn('employee_profiles', 'address_type', 'VARCHAR(30) NULL AFTER date_of_birth'),
  {
    // The Admin role is gone: Employee -> Clerk -> Super Admin. Everybody who was an admin becomes a super admin (who holds all of the admin's powers).
    name: 'roles.admin_role_removed',
    async run() {
      const admin = await first("SELECT id FROM roles WHERE slug = 'admin'");
      if (!admin) return false;
      const sup = await first("SELECT id FROM roles WHERE slug = 'super_admin'");
      if (sup) await query('INSERT IGNORE INTO role_user (role_id, user_id) SELECT ?, user_id FROM role_user WHERE role_id = ?', [sup.id, admin.id]);
      await query('DELETE FROM role_user WHERE role_id = ?', [admin.id]);
      await query('DELETE FROM permission_role WHERE role_id = ?', [admin.id]);
      await query('DELETE FROM roles WHERE id = ?', [admin.id]);
      return true;
    },
  },
  addColumn('quarter_applications', 'priority_number', 'VARCHAR(100) NULL AFTER reference_no'),
  {
    // applications that were already past the clerk keep their number: it becomes both their application number and their priority number
    name: 'quarter_applications.priority_number_backfill_v2',
    async run() {
      const { backfillNumbers } = await import('./services/applications.js');
      return (await backfillNumbers()) > 0;
    },
  },
  addColumn('employee_profiles', 'private_ownership', 'VARCHAR(10) NULL AFTER current_address'),
  addColumn('employee_profiles', 'quarter_type', 'VARCHAR(10) NULL AFTER address_type'),
  addColumn('employee_profiles', 'quarter_colony', 'VARCHAR(255) NULL AFTER quarter_type'),
  addColumn('employee_profiles', 'quarter_number', 'VARCHAR(50) NULL AFTER quarter_colony'),
  addColumn('employee_profiles', 'service_certificate_id', 'BIGINT UNSIGNED NULL AFTER category_certificate_id'),
  {
    // Quarters are allotted directly now (no accept / reject step): open offers count as allotted ('accepted' = allotted, waiting for possession).
    name: 'allotments: offered -> accepted',
    async run() {
      return (await query("UPDATE allotments SET status = 'accepted', responded_at = COALESCE(responded_at, offered_at) WHERE status = 'offered'")).affectedRows > 0;
    },
  },
  {
    // Quarters are only allotted through the approval queue now: applicants approved earlier and still waiting for a quarter go
    // back into the queue, where the Super Admin's approval allots their quarter.
    name: 'applications: approved (waiting for a quarter) -> back in the approval queue',
    async run() {
      const types = (await query("SELECT DISTINCT preferred_quarter_type AS t FROM quarter_applications WHERE status = 'approved'")).map((r) => r.t);
      if (!types.length) return false;
      await query("UPDATE quarter_applications SET status = 'forwarded', decided_by = NULL, decided_at = NULL, remarks = NULL WHERE status = 'approved'");
      const { reRank } = await import('./services/waitingList.js');
      for (const t of types) await reRank(t);
      return true;
    },
  },
  {
    // "Ngr" is spelt out: Pandav Ngr -> Pandav Nagar, Patel Ngr -> Patel Nagar (quarters, choices, residences).
    name: 'colony names: Ngr -> Nagar',
    async run() {
      const names = (await query("SELECT DISTINCT colony_name AS n FROM quarters WHERE colony_name REGEXP '(^|[^A-Za-z])Ngr([^A-Za-z]|$)'")).map((r) => r.n);
      const fix = (n) => n.replace(/\bNgr\b/gi, 'Nagar');
      let changed = 0;
      for (const old of names) {
        const to = fix(old);
        // UPDATE IGNORE: a quarter that would collide with an existing one of the new name is left as it is
        for (const [table, column] of [['quarters', 'colony_name'], ['application_colony_preferences', 'colony_name'], ['quarter_applications', 'preferred_colony'], ['employee_profiles', 'quarter_colony']]) {
          changed += (await query(`UPDATE IGNORE ${table} SET ${column} = ? WHERE ${column} = ?`, [to, old])).affectedRows;
        }
      }
      return changed > 0;
    },
  },
  addColumn('quarter_applications', 'request_category', "VARCHAR(20) NOT NULL DEFAULT 'popular' AFTER special_grounds"),
  addColumn('quarter_applications', 'applicant_kind', "VARCHAR(10) NOT NULL DEFAULT 'staff' AFTER special_grounds"),
  addColumn('quarter_applications', 'officer_data', 'LONGTEXT NULL AFTER applicant_kind'),
  addColumn('vacation_requests', 'form_data', 'LONGTEXT NULL AFTER reason'),
  addColumn('vacation_requests', 'inventory', 'LONGTEXT NULL AFTER form_data'),
  addColumn('users', 'hrms_id', 'VARCHAR(6) NULL AFTER mobile'),
  {
    // Existing employees carry the HRMS ID of their profile on the account too (it is asked at sign-up now).
    name: 'users.hrms_id from profiles + unique key',
    async run() {
      let changed = (await query('UPDATE users u JOIN employee_profiles p ON p.user_id = u.id SET u.hrms_id = p.hrms_id WHERE u.hrms_id IS NULL AND p.hrms_id IS NOT NULL AND p.hrms_id REGEXP ?', ['^[A-Za-z0-9]{6}$'])).affectedRows > 0;
      if (!(await indexExists('users', 'users_hrms_id_unique'))) {
        await query('ALTER TABLE users ADD UNIQUE INDEX users_hrms_id_unique (hrms_id)');
        changed = true;
      }
      return changed;
    },
  },
  addColumn('employee_profiles', 'officer_data', 'LONGTEXT NULL'),
  addColumn('employee_profiles', 'payslip_id', 'BIGINT UNSIGNED NULL AFTER service_certificate_id'),
  addColumn('employee_profiles', 'date_of_appointment', 'DATE NULL AFTER date_of_joining'),
  {
    // Categories are now General, SC/ST and Viklang: SC and ST become SC/ST; OBC (no longer offered) becomes General.
    name: 'categories: SC/ST/OBC -> SC_ST / GENERAL',
    async run() {
      let n = 0;
      for (const table of ['employee_profiles', 'quarter_applications']) {
        n += (await query(`UPDATE ${table} SET category = 'SC_ST' WHERE category IN ('SC', 'ST')`)).affectedRows;
        n += (await query(`UPDATE ${table} SET category = 'GENERAL' WHERE category = 'OBC'`)).affectedRows;
      }
      return n > 0;
    },
  },
  {
    // The eligibility step was removed: applications it had marked ineligible go back to the clerk as submitted.
    name: 'applications: ineligible -> submitted',
    async run() {
      return (await query("UPDATE quarter_applications SET status = 'submitted' WHERE status = 'ineligible'")).affectedRows > 0;
    },
  },
  addColumn('quarters', 'pool', 'VARCHAR(50) NULL AFTER floor'),
  addColumn('quarters', 'remarks', 'VARCHAR(500) NULL AFTER pool'),
  addColumn('employee_profiles', 'pf_number', 'VARCHAR(50) NULL AFTER employee_id'),
  addColumn('employee_profiles', 'father_name', 'VARCHAR(120) NULL AFTER pf_number'),
  addColumn('employee_profiles', 'date_of_birth', 'DATE NULL AFTER father_name'),
  addColumn('employee_profiles', 'current_address', 'VARCHAR(500) NULL AFTER date_of_birth'),
  createTable('application_colony_preferences', COLONY_PREFERENCES_DDL),
  createTable('legacy_waiting_list', LEGACY_WAITING_LIST_DDL),
  createTable('password_resets', PASSWORD_RESETS_DDL),
  createTable('possession_slips', POSSESSION_SLIPS_DDL),
  addColumn('legacy_waiting_list', 'list_name', 'VARCHAR(60) NULL AFTER unit'),
  addColumn('legacy_waiting_list', 'staff_kind', 'VARCHAR(20) NULL AFTER list_name'),
  addColumn('legacy_waiting_list', 'present_accommodation', 'VARCHAR(255) NULL AFTER staff_kind'),
  addColumn('legacy_waiting_list', 'preferred_colonies', 'VARCHAR(500) NULL AFTER present_accommodation'),
  addColumn('legacy_waiting_list', 'contact_no', 'VARCHAR(30) NULL AFTER preferred_colonies'),
  addColumn('legacy_waiting_list', 'remarks', 'VARCHAR(500) NULL AFTER contact_no'),
  addColumn('legacy_waiting_list', 'list_order', 'INT UNSIGNED NULL AFTER remarks'),
  addIndex('legacy_waiting_list', 'lwl_list_index', 'list_name, list_order, request_date'),
  {
    name: 'legacy_waiting_list list_name backfill',
    async run() {
      const r = await query("UPDATE legacy_waiting_list SET list_name = CONCAT('Type-', quarter_type), staff_kind = 'staff' WHERE list_name IS NULL");
      return r.affectedRows > 0;
    },
  },
  // Clerk verification of employee profiles
  addColumn('employee_profiles', 'verification_status', "VARCHAR(30) NOT NULL DEFAULT 'pending' AFTER has_active_allotment"),
  addColumn('employee_profiles', 'verified_by', 'BIGINT UNSIGNED NULL AFTER verification_status'),
  addColumn('employee_profiles', 'verified_at', 'DATETIME NULL AFTER verified_by'),
  addColumn('employee_profiles', 'verification_remarks', 'TEXT NULL AFTER verified_at'),
  addIndex('employee_profiles', 'employee_profiles_verification_index', 'verification_status'),
  addForeignKey('employee_profiles', 'employee_profiles_verifier_fk', 'FOREIGN KEY (verified_by) REFERENCES users (id) ON DELETE SET NULL'),
  // Clerk -> admin approval flow
  {
    name: 'legacy_waiting_list type_v_merged',
    async run() {
      const r = await query("UPDATE legacy_waiting_list SET list_name = 'Type-V' WHERE list_name IN ('Gazetted Type-V', 'Gazetted Type-V Safdarjung')");
      return r.affectedRows > 0;
    },
  },
  addColumn('legacy_waiting_list', 'linked_profile_id', 'BIGINT UNSIGNED NULL'),
  addColumn('legacy_waiting_list', 'linked_at', 'DATETIME NULL'),
  addColumn('quarter_applications', 'legacy_request_no', 'VARCHAR(100) NULL'),
  addColumn('quarter_applications', 'forwarded_by', 'BIGINT UNSIGNED NULL AFTER priority_breakdown'),
  addColumn('quarter_applications', 'forwarded_at', 'DATETIME NULL AFTER forwarded_by'),
  addColumn('quarter_applications', 'forward_remarks', 'TEXT NULL AFTER forwarded_at'),
  addForeignKey('quarter_applications', 'qa_forwarded_fk', 'FOREIGN KEY (forwarded_by) REFERENCES users (id) ON DELETE SET NULL'),
  {
    // Applications made before ranked preferences existed: their single colony becomes the first choice.
    name: 'backfill application_colony_preferences',
    async run() {
      const res = await query(
        `INSERT INTO application_colony_preferences (quarter_application_id, priority, colony_name, created_at, updated_at)
         SELECT a.id, 1, TRIM(a.preferred_colony), NOW(), NOW()
           FROM quarter_applications a
          WHERE a.preferred_colony IS NOT NULL AND TRIM(a.preferred_colony) <> ''
            AND NOT EXISTS (SELECT 1 FROM application_colony_preferences p WHERE p.quarter_application_id = a.id)`,
      );
      return res.affectedRows > 0;
    },
  },
  {
    // a government quarter named in the profile can be vacated too: no allotment (and perhaps no quarter master row) behind the request
    name: 'vacation_requests: allotment_id and quarter_id may be empty',
    async run() {
      let changed = false;
      for (const col of ['allotment_id', 'quarter_id']) {
        const nullable = await scalar("SELECT IS_NULLABLE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'vacation_requests' AND column_name = ?", [col]);
        if (nullable === 'NO') { await query(`ALTER TABLE vacation_requests MODIFY ${col} BIGINT UNSIGNED NULL`); changed = true; }
      }
      return changed;
    },
  },
  addColumn('vacation_requests', 'keys_received_on', 'DATE NULL AFTER current_step'),
  {
    // The vacation procedure is SSE/Works -> SSE/Power -> SSE/Estate (replaces the five-level chain): the Electrical and Water
    // departments become SSE/Power and SSE/Works, the Accounts department goes.
    name: 'vacation procedure: SSE/Works, SSE/Power, SSE/Estate',
    async run() {
      let changed = false;
      for (const [from, to, name] of [['electrical_dept', 'sse_power', 'SSE/Power'], ['water_dept', 'sse_works', 'SSE/Works']]) {
        const old = await first('SELECT id FROM roles WHERE slug = ?', [from]);
        if (!old) continue;
        if (await first('SELECT id FROM roles WHERE slug = ?', [to])) {
          await query('INSERT IGNORE INTO role_user (role_id, user_id) SELECT (SELECT id FROM roles WHERE slug = ?), user_id FROM role_user WHERE role_id = ?', [to, old.id]);
          await query('DELETE FROM roles WHERE id = ?', [old.id]);
        } else {
          await query('UPDATE roles SET slug = ?, name = ? WHERE id = ?', [to, name, old.id]);
        }
        changed = true;
      }
      const acc = await first("SELECT id FROM roles WHERE slug = 'accounts_dept'");
      if (acc) { await query('DELETE FROM roles WHERE id = ?', [acc.id]); changed = true; }

      // requests still in the old chain: drop the Water / Accounts steps that were not done, rename the others
      const dropped = await query("DELETE FROM vacation_clearances WHERE step IN ('water', 'accounts') AND status = 'pending'");
      for (const [from, to] of [['clerk_inspection', 'works'], ['electrical', 'power'], ['estate_officer', 'estate']]) {
        const a = await query('UPDATE vacation_clearances SET step = ? WHERE step = ?', [to, from]);
        const b = await query('UPDATE vacation_requests SET current_step = ? WHERE current_step = ?', [to, from]);
        if (a.affectedRows || b.affectedRows) changed = true;
      }
      const stuck = await query("SELECT id FROM vacation_requests WHERE status = 'in_clearance' AND current_step IN ('water', 'accounts')");
      for (const r of stuck) {
        const next = await first("SELECT step FROM vacation_clearances WHERE vacation_request_id = ? AND status = 'pending' ORDER BY sequence ASC LIMIT 1", [r.id]);
        await query('UPDATE vacation_requests SET current_step = ? WHERE id = ?', [next?.step ?? null, r.id]);
        changed = true;
      }
      return changed || dropped.affectedRows > 0;
    },
  },
  {
    // Estate Officer / Admin of the Estate section is the SSE/Estate; the Super Admin is the Sr. DEN/Estate
    name: 'roles: estate_officer -> sse_estate',
    async run() {
      const old = await first("SELECT id FROM roles WHERE slug = 'estate_officer'");
      if (!old) return false;
      if (await first("SELECT id FROM roles WHERE slug = 'sse_estate'")) {
        await query("INSERT IGNORE INTO role_user (role_id, user_id) SELECT (SELECT id FROM roles WHERE slug = 'sse_estate'), user_id FROM role_user WHERE role_id = ?", [old.id]);
        await query('DELETE FROM roles WHERE id = ?', [old.id]);
      } else {
        await query("UPDATE roles SET slug = 'sse_estate', name = 'SSE/Estate' WHERE id = ?", [old.id]);
      }
      return true;
    },
  },
  // ---- the possession slip: request -> SSE/Estate review -> charges -> signature (replaces "the clerk records possession")
  createTable('user_signatures', USER_SIGNATURES_DDL),
  {
    name: 'possession_slips: allotment_id may be empty',
    async run() {
      const nullable = await scalar("SELECT IS_NULLABLE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'possession_slips' AND column_name = 'allotment_id'");
      if (nullable !== 'NO') return false;
      await query('ALTER TABLE possession_slips MODIFY allotment_id BIGINT UNSIGNED NULL');
      return true;
    },
  },
  addColumn('possession_slips', 'employee_profile_id', 'BIGINT UNSIGNED NULL AFTER allotment_id'),
  addColumn('possession_slips', 'source', "VARCHAR(20) NOT NULL DEFAULT 'system' AFTER employee_profile_id"),
  addColumn('possession_slips', 'status', "VARCHAR(20) NOT NULL DEFAULT 'submitted' AFTER source"),
  addColumn('possession_slips', 'submitted_at', 'DATETIME NULL AFTER submitted_by'),
  addColumn('possession_slips', 'letter_issuer', 'VARCHAR(20) NULL AFTER submitted_at'),
  addColumn('possession_slips', 'letter_no', 'VARCHAR(100) NULL AFTER letter_issuer'),
  addColumn('possession_slips', 'letter_date', 'DATE NULL AFTER letter_no'),
  addColumn('possession_slips', 'quarter_data', 'TEXT NULL AFTER letter_date'),
  addColumn('possession_slips', 'reviewed_by', 'BIGINT UNSIGNED NULL AFTER quarter_data'),
  addColumn('possession_slips', 'reviewed_at', 'DATETIME NULL AFTER reviewed_by'),
  addColumn('possession_slips', 'reject_reason', 'TEXT NULL AFTER reviewed_at'),
  addColumn('possession_slips', 'charges', 'TEXT NULL AFTER reject_reason'),
  addColumn('possession_slips', 'slip_no', 'VARCHAR(60) NULL AFTER charges'),
  addColumn('possession_slips', 'slip_date', 'DATE NULL AFTER slip_no'),
  addColumn('possession_slips', 'signed_by', 'BIGINT UNSIGNED NULL AFTER slip_date'),
  addColumn('possession_slips', 'signed_at', 'DATETIME NULL AFTER signed_by'),
  addColumn('possession_slips', 'signer_snapshot', 'MEDIUMTEXT NULL AFTER signed_at'),
  addColumn('possession_slips', 'keys_handed_on', 'DATE NULL'),
  addColumn('possession_slips', 'keys_handed_from', 'VARCHAR(20) NULL'),
  addColumn('possession_slips', 'verification_code', 'VARCHAR(20) NULL AFTER signer_snapshot'),
  {
    // forms filled before the SSE/Estate review existed: tied to their owner, and a taken possession counts as done
    name: 'possession_slips: backfill owner and status',
    async run() {
      const a = await query('UPDATE possession_slips s JOIN allotments al ON al.id = s.allotment_id SET s.employee_profile_id = al.employee_profile_id WHERE s.employee_profile_id IS NULL');
      const b = await query("UPDATE possession_slips s JOIN allotments al ON al.id = s.allotment_id SET s.status = 'signed' WHERE al.status IN ('possession_taken', 'vacated') AND s.status = 'submitted' AND s.signed_at IS NULL");
      const c = await query('UPDATE possession_slips SET submitted_at = COALESCE(updated_at, created_at) WHERE submitted_at IS NULL');
      const nullable = await scalar("SELECT IS_NULLABLE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'possession_slips' AND column_name = 'employee_profile_id'");
      if (nullable === 'YES' && !(await first('SELECT id FROM possession_slips WHERE employee_profile_id IS NULL LIMIT 1'))) {
        await query('ALTER TABLE possession_slips MODIFY employee_profile_id BIGINT UNSIGNED NOT NULL');
      }
      return a.affectedRows + b.affectedRows + c.affectedRows > 0;
    },
  },
  addIndex('possession_slips', 'possession_slips_profile_index', 'employee_profile_id, status'),
  {
    name: 'possession_slips unique slip_no / verification_code',
    async run() {
      let changed = false;
      if (!(await indexExists('possession_slips', 'possession_slips_slip_no_unique'))) { await query('ALTER TABLE possession_slips ADD UNIQUE KEY possession_slips_slip_no_unique (slip_no)'); changed = true; }
      if (!(await indexExists('possession_slips', 'possession_slips_code_unique'))) { await query('ALTER TABLE possession_slips ADD UNIQUE KEY possession_slips_code_unique (verification_code)'); changed = true; }
      return changed;
    },
  },
];

/** Returns the names of the migrations that actually changed something. */
export async function runMigrations() {
  const [hasUsers] = await query("SHOW TABLES LIKE 'users'");
  if (!hasUsers) return []; // empty database: nothing to upgrade (bootstrap / db:setup creates the tables)

  const applied = [];
  for (const m of MIGRATIONS) {
    if (await m.run()) applied.push(m.name);
  }
  return applied;
}

# Railway Quarter Management System (RQMS)

Full-stack **Node.js · Express · React · MySQL (XAMPP)** port of the original Laravel 12 application.
It digitises the whole life-cycle of railway residential quarters:

> application → priority → waiting list → allotment → occupancy →
> vacation clearance → retirement / retention

…with role-based access control, a five-level departmental clearance workflow, audit trail,
document uploads, certificate / NOC generation and an MIS dashboard.

| | |
|---|---|
| ![Login](docs/screenshots/login.png) | ![Dashboard](docs/screenshots/dashboard.png) |
| ![Application](docs/screenshots/application.png) | ![Clearance](docs/screenshots/clearance.png) |

## Stack

| Layer | Technology |
|---|---|
| Database | MySQL / MariaDB (the one bundled with **XAMPP**) |
| API | Node.js 20.19+ / 22 · Express 5 · `mysql2` · `zod` validation · `multer` uploads |
| Auth | Email **or** Employee-ID login · employee self-signup · bcrypt · JWT in an `httpOnly` cookie (sliding 120 min) |
| UI | React 18 · React Router 7 · Tailwind CSS 3 · Vite (same look & feel as the Blade version) |

```
Railway-QMS/
├── database/schema.sql        # full schema - import with phpMyAdmin or the mysql CLI
├── backend/                   # Express API
│   └── src/
│       ├── config/            # env + domain rules (priority weights, retention, ...)
│       ├── services/          # business logic (eligibility, priority, waiting list, allotment, vacation, retirement, certificates, audit)
│       ├── routes/            # REST endpoints, one file per module
│       ├── middleware/        # session auth, role / permission guards
│       └── scripts/           # setup.js (create DB + tables) and seed.js (roles, demo data)
└── frontend/                  # React single-page app (Vite)
```

---

## Run it on Windows with XAMPP

### 1. Prerequisites
* **XAMPP** – only the **MySQL** module is needed (Apache is optional, handy for phpMyAdmin).
* **Node.js 22 LTS** (or 20.19+) from <https://nodejs.org>.

### 2. Start MySQL
Open the XAMPP Control Panel and click **Start** next to **MySQL**.
The defaults (`root`, empty password, port `3306`) already match `backend/.env.example`.

### 3. Create the database
Pick **one** of these:

**A – one command (recommended)**
```bash
cd backend
copy .env.example .env        # macOS/Linux: cp .env.example .env
npm install
npm run db:setup              # creates DB "rqms", all tables, roles and demo data
```

**B – phpMyAdmin**
1. Open <http://localhost/phpmyadmin> → **New** → create a database named `rqms` (collation `utf8mb4_unicode_ci`) → open it → **Import** → choose `database/schema.sql` → **Go**.
2. Then, in `backend/`: `copy .env.example .env`, `npm install`, `npm run db:seed` to load roles, permissions and demo data.

> `npm run db:setup` never wipes existing data. Use `npm run db:fresh` when you *want* a clean reset.

### 4. Start the app (two terminals)
```bash
# terminal 1 - API on http://localhost:5000
cd backend
npm run dev

# terminal 2 - React app on http://localhost:5173
cd frontend
npm install
npm run dev
```
Open **<http://localhost:5173>** and sign in with a demo account.

> The Vite dev server proxies `/api` to the backend, so the login cookie is same-origin – no CORS setup needed.

### Single-process mode (like a production deploy)
```bash
npm run install:all     # once, from the repo root
npm run build           # builds frontend/dist
npm start               # Express serves the API *and* the React app on http://localhost:5000
```

### Deploy to a server / Hostinger subdomain
See **[docs/DEPLOY-HOSTINGER.md](docs/DEPLOY-HOSTINGER.md)** – step-by-step for Hostinger's *Node.js Web App* + MySQL (no SSH needed:
set `AUTO_BOOTSTRAP=true` and the app creates its tables, roles and first admin on first start). It also covers a VPS.

### Demo accounts
All seeded accounts use the password **`password`**.

| Email | Employee ID | Role |
|---|---|---|
| `emp@rqms.test` / `emp2@rqms.test` | EMP1001 / EMP1002 | employee |
| `clerk@rqms.test` | CLK2001 | quarter_clerk |
| `estate@rqms.test` | EST3001 | sse_estate (SSE/Estate) |
| `works@rqms.test` | WRK4001 | sse_works |
| `power@rqms.test` | PWR5001 | sse_power |
| `super@rqms.test` | SUP8001 | super_admin |

The seed also creates a quarter inventory (Q-101 … Q-401, NDLS colonies) and routes two applications
through the real priority engine, so the waiting list is populated on first start
(Ravi Kumar 70 pts → rank 1, Meena Iyer 65 pts → rank 2).

### End-to-end walkthrough
**Gazetted employees.** On the sign-up page a person signs up as **Employee** or **Gazetted Employee**. Like an employee, a gazetted employee has to **complete the profile first** (forced after login): the service and posting part of the Delhi Area officers' form (*Application for Allotment of Residential Accommodation – Gazetted Employees only*) — designation, last pay drawn (picked from the 7th CPC pay matrix: pay level + cell), P.F. account no., officer / authority attached with, CUG no., date of reporting in Delhi Area, posting-order letter no. + date, where they live now (private house, or a government quarter with its type, colony and number), railway accommodation in occupation / outside Delhi, reported in DLI Area within one year, the house declaration and the declaration of the rules — plus four documents: **posting order, handing over - taking over and pay slip**. The panel shows Dashboard, *Applications*, *Allotments*, *Vacations*, *Certificates*, *Notifications*, *My Profile*, *My Account*. The **quarter application** (like the employee's) asks only the type of accommodation (Transit, Regular, Type IV, Type IV Special, Type V and above, with the quarter type as per entitlement) and up to 5 locality preferences from the quarter master; the application keeps a copy of the profile. The clerk checks it like any other; it then stands in the **Gazetted** tab of the admin's *Approval Queue* — a line of its own, in the order they applied (no points). Approving allots a vacant quarter of the registered type in their first locality that has one (same rule as staff).

**Passwords.** A signed-in user changes their password from the user menu (*Change password*, current password needed). *Forgot password?* on the login page: type the email ID → a **6-digit code is e-mailed** (valid 10 minutes, 5 wrong tries, one code a minute) → type the code and a new password. The reply never reveals whether an email ID is registered; staff accounts can use it too. **E-mail needs SMTP**: create a mailbox in Hostinger (hPanel → Emails) and set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` (see `backend/.env.example`). With SMTP set, the other e-mail notifications are sent too. Without it nothing is sent (in development the code is printed in the server console).

**Vacation (Quarter Vacation Form + Inventory Form).** The employee vacates through the *Quarter Vacation Form* of the Delhi Area Allotment Committee: the quarter (number, type, colony, allotted on and *on account of*), the reason (Retirement / Transfer / Death / Eviction-Court case) and the date of vacation, the certificate that no un-authorized construction was made, the electric meter and fittings check, transfer out of Delhi Area (dates, FN/AN), and the details 1-10 (name, S/o W/o, designation and office address, pay and grade, bill unit, DOB, date of appointment and retirement, bill preparing authority, P.F. account no., **Aadhaar no.** with a check-digit test, HRMS ID, mobile, email, **IGL NOC no. (required)**, postal address). Name, designation, pay, dates, HRMS ID, mobile and email come from the profile and are kept with the request. The request page shows the form as filled and can print it. At the first clearance step (SSE/Works inspection) the *Inventory Form* — the 31 fittings and fixtures of the printed list with quantity, condition (good / damaged / missing), remarks, whether all are complete and the damage charges — has to be filled in before the inspection can be approved; it can be printed too. Both forms also come as one **PDF** (`GET /vacations/:id/pdf`, button *PDF (2 forms)* on the request page).

**Government quarter named in the profile.** An employee who chose *Govt. Quarter* (in Delhi) in the profile lives in a quarter that the system never allotted, but may still vacate it: on *Vacations → New request* the choice *My present government quarter (from my profile)* appears (for a gazetted employee too: the officer profile asks the type, colony and number of the government quarter they live in; older profiles with only the type fill the rest on the form). The request runs the same SSE/Works → SSE/Power → SSE/Estate clearance and the same forms and PDF. If the quarter is found in the quarter master it is marked *vacation pending* and freed at the end; otherwise only the request and the certificates are kept. Quarters outside Delhi are not part of this.

**Possession Slip (its own module).** Approval in the *Approval Queue* only makes the **allotment order**; possession is a separate request. 1) The employee applies for the **Possession Slip** (*Possession Slip → Apply*, or the button on the allotted quarter): date of possession (FN/AN), the no-other-quarter / no-own-house certificates, garage and quarter to vacate, office address, bill authority and unit, P.F. no., Aadhaar, relation, HRA, salary day, sub-incharge and the undertaking (name, father's name, designation, DOB, appointment date, HRMS ID come from the profile). 2) The **SSE/Estate** approves, or rejects with a reason (the employee corrects it and applies again). 3) The SSE/Estate fills the charges (rent / water / lawn, w.e.f. date, change-from, SSE/PS) and **signs**: the slip is made in the client's official format with the signature image, a *Digitally signed by … SSE/Estate* stamp, date-time and a **verification number**; it gets the running number `1-EO/Possession/YYYY/NNN`, possession is recorded and the quarter becomes *occupied*. 4) The signed slip is in the employee's *Possession Slip* page (PDF); the three forms (Possession Slip, Identity Slip, Undertaking) print as one PDF.

*A quarter allotted outside the system* (divisional / medical / HQ / RPF letter): after completing the profile an employee can apply directly with the letter (issuer, letter no., date, the letter file, type, colony and quarter no. are drop-downs filled from the quarter master, so only a quarter that is in the master can be named). The SSE/Estate sees the letter next to the form (and can pick another quarter from the same drop-downs); a quarter that is not in the master is refused (only the super admin adds quarters); if the master shows another holder the request is flagged and approving needs an explicit *override* (the earlier holder's record is closed and an audit entry is written); a quarter with an open vacation request is refused. Approving makes an allotment order for the letter.

*Signature.* Every SSE/Estate adds their signature once under *My Signature* (drawn on screen or from a picture; PNG ≤ 200 KB). A slip can be signed only by the SSE/Estate role itself — the **Super Admin has no fallback access** to this work. Anyone can check a slip at `/verify` (or `/verify/<number>`, the number is printed on the slip; set `APP_URL` so the printed text names the right site).

**Four kinds of request.** Somebody who does not live in a government quarter (fresh account, private rent) sees **Option 1 only**; Options 2-4 appear only for an employee who already lives in a government quarter (taken through the system or named in the profile), and the server refuses them for anybody else. The *Apply for quarter* form starts with a dropdown: 1) Popular Type I-IV, 2) Unpopular Type I-IV, 3) Change in the same type (quarter damaged - condemnation / medical reasons: needs a reason, a certificate upload and a quarter held in the same type), 4) Alternate accommodation on administrative grounds (for example the quarter is under construction; needs a reason). The clerk's *Applications* list can be filtered by kind of request. Any colony can be chosen in every option. After the clerk verifies, the Super Admin's *Approval Queue* has a separate line (tab, ranking, Excel export) for each kind. Approving a Change / Alternate request allots the new quarter; its possession slip can be issued while the old quarter is still held (the slip's *Change from* is filled with the old quarter).

**Vacant list and DAHC list.** *Quarter Master -> Vacant list* shows the vacant quarters (by type, colony, since when) and exports the filtered quarters to Excel. In the *Approval Queue* the Super Admin downloads the **DAHC meeting list**: one Excel with a sheet per kind of request (in the order of the line, with colony choices and reasons), the gazetted line and the vacant quarters.

**Pendency (Sr. DEN oversight).** The Super Admin's *Pendency* page shows what waits at each desk (Quarter Clerk, Super Admin approval, SSE/Estate, SSE/Works, SSE/Power): applications to verify or approve, possession slips to review / sign, and the vacation steps, oldest first. A request waiting **15 days or more** is highlighted; filter by desk or "only 15+ days" and download the same view as Excel (`GET /api/pendency`, `/api/pendency/export`, Super Admin only).

**SSE/Estate dashboard.** The SSE/Estate's dashboard lists the possession slip requests with their completed forms (employee, quarter, allotment letter issuer / no. / date, possession date, status): waiting ones first, then the latest signed, each with a Review / Sign / View button.

**Slip in the profile.** The employee's *My Profile* page has a *Possession slip* card: the signed slip with View and Download buttons (and where a pending request stands).

**Charges and keys.** On the review screen the SSE/Estate can fill the rent, water and lawn charges (also after approving, before signing). The *Key handover* is filled **before signing** and the slip cannot be signed without it: who handed the keys over (*quarter section* or *IOW office*) and the day. The SSE/Estate can correct it later; the employee sees the date on the request.

**Signing.** The SSE/Estate signs on the slip itself: a signature box on the *Charges and signature* card, drawn with the mouse or a finger (no picture upload). The drawn signature is printed on the slip with *Digitally signed by ...*, the date-time and the verification number. A signature saved earlier (*My Signature*, drawn the same way) is used only if the box is left empty.

**Easier forms.** The Aadhaar box formats itself as `XXXX XXXX XXXX` (digits only; a pasted number with spaces or dashes works) and the error shows under the box. The Vacation form and the Possession Slip form are pre-filled with what the employee typed in an earlier request (office address, bill authority, bill unit, P.F. no., Aadhaar, identity card no., postal address) - all still editable (`previous` in `GET /vacations/options` and `GET /possession-requests/options`).

**Strict contact validation** (signup, profile, admin user form, forgot password; checked in the browser and again on the server): mobile = 10 digits starting 6-9 (a +91 / 0 prefix and spaces are dropped, repeated digits refused, stored as 10 digits); email = a real address (no leading / trailing / double dots, dotted domain, letters-only ending, stored in lower case); HRMS ID = exactly 6 letters / digits (capitals, not one character repeated).

**Old pending requests.** A staff employee who enters their **PF number** in the profile gets the matching old-list request (the "Pending Requests (old list)") as their quarter application: type, colonies and the old date as the date of priority; the request leaves the old list and the clerk checks it like any other application. The name on the profile must match the name on the old list (spelling differences, titles, initials and one typo are tolerated), otherwise the request is not linked. A request can be claimed once.

**Quarter entitlement by grade pay** (Railway Board Master Circular 49, RBE 135/2019, para 2.1): grade pay up to 1800 → Type I **or Type II**, above 1800 up to 2400 → Type II, above 2400 up to 4200 → Type III, above 4200 → Type IV **or Type-IV Special** (a quarter type of its own, code `IV-S`, with its own tab in the Approval Queue and its own entry in the Quarter Master). The application form lists only the entitled type and the ones below it; the API refuses a higher one, (there is no separate eligibility step). (Gazetted officers' Type V/VI and the running-staff exceptions of para 2.2 are not modelled.)

0. *(New employees)* On the login page click **Create an account** → full name, email ID, phone number, password. The account gets the `employee` role only and you are sent to the login page; after signing in, the **profile must be completed first** (the rest of the app stays locked until then). Name, email ID and phone number from signup are pre-filled; the employee adds father's name, date of birth, current residence (**Private** with a typed address; **Govt. Quarter** with quarter type, colony and quarter number all as drop-downs from the quarter master — the numbers follow the colony; **Govt. Quarter Outside Delhi** with the quarter type as a drop-down and the colony and quarter number typed), **HRMS ID** (asked on the sign-up page, exactly 6 letters/digits, unique, shown read-only in the profile), Employee ID (optional), designation, department, station, category (**General**, **SC/ST** or **Handicap / Divyangjan** — SC/ST and Handicap / Divyangjan need a category certificate upload), grade pay, pay level, **date of appointment**, date of joining in current pay, a **payslip** upload (latest payslip, mandatory), a **service certificate** upload (mandatory for everyone, duly signed by the reporting Incharge; a sample can be downloaded from the form) and retirement date (optional). Department, designation and grade pay are chained drop-downs taken from the Delhi Division designation master (`database/data/designations.json`, made from `Designation.xlsx` with `convert_designations.py`); the **pay level** follows from the grade pay (7th CPC pay matrix) and the **service type** from the safety category (Safety = Essential, Non-Safety = Non-Essential). Stations are a fixed list in `backend/src/domain.js`. Everything else is required (all required; the single list lives in `backend/src/services/profile.js`). Staff accounts (clerk, admin, …) are created by an admin under *Users & Roles*.
1. **Employee** (`emp@`) → *My Profile* → *Applications → New application*: pick the quarter type and up to **3 preferred colonies in order of priority** (1st choice required; colonies from the quarter inventory are offered as one-click chips, any area name can also be typed), then attach documents.
2. **Quarter Clerk** (`clerk@`) does **not** verify employee profiles; the clerk checks the application itself: open it → **Approve & forward to Super Admin**. One click: the priority score is worked out and the application is **forwarded to the Super Admin automatically** (with the clerk's optional note) and joins the **approval line** of its quarter type. Before forwarding, the clerk can **Reject application** with a reason. There is no eligibility step. Once submitted, an application cannot be edited by the employee. The *Employees* page is a read-only directory of the details employees entered. An employee can have only **one open application** at a time. The admin works from **Approval Queue**: one ranked line per quarter type (priority score, then earliest application), showing how many quarters are vacant; they select the top N / top 10% / top 20% and **approve them in one go** - approved applicants leave the line and everyone behind moves up. Approving allots the quarter at once (see 4); the queue shows every applicant's colony choices and is ranked by priority score.
3. **Super Admin** (`super@`) → the application now shows *Forwarded to Super Admin* (sidebar badge) → **Approve** or **Reject** with remarks. The employee is notified either way.
4. **Approval = allotment.** When the Super Admin approves (one application, or the top N / 10% / 20% of the line in the *Approval Queue*), each approved applicant is **allotted a vacant quarter of their type at once**, in colony-priority order: the **1st choice** colony if it has a vacant quarter, otherwise the **2nd**, then the 3rd, 4th, 5th. The best place in the line chooses first. Example: Shubham, Vinay and Jay all choose CP, Lajpat Nagar, AIIMS and CP has two quarters → Shubham and Vinay get CP, Jay gets Lajpat Nagar. Only the applicant's own choices are used: if none of them has a vacant quarter, the applicant is not approved and stays in the line. The result list shows who got which quarter and which choice. Nobody can allot a quarter any other way (no offer from a quarter's page or from a list). There is no "Approved Applicants" list: approval is the allotment, nobody waits approved.
5. **The quarter is allotted directly**: the employee has nothing to accept or reject. The allotment order is issued, the employee is notified, and the quarter shows as *Allotted*.
6. **Employee** → *Possession Slip → Apply* → **SSE/Estate** approves, fills the charges and signs (see *Possession Slip* above); signing records possession and issues the possession + occupancy certificates. The clerk has no part in possession any more.
7. **Employee** → *Vacations → New request* → fills and submits the Quarter Vacation Form.
8. **SSE/Works** (clerk-level desk, role `sse_works`) inspects the quarter and fills the Inventory Form → **SSE/Power** (`sse_power`) enters the final meter reading and the bill → the employee hands the keys in at the Quarter Section → **SSE/Estate** (role `sse_estate`, not the super admin) signs the form and confirms the keys are received (the date is kept). Each request shows on the dashboard (*Vacations → Awaiting my clearance*) of the desk whose turn it is. The last step issues the **NOC / No-Due / Handover** certificates and frees the quarter.
9. **Super admin** → *Reports & MIS*, *Audit Trail*, *Users & Roles*, quarter master changes (add / edit quarters) and the first vacation clearance step (*Quarter Inspection*). The **clerk** only checks applications; the clerk has no access to quarter master changes, *Retirement* or the inspection step (retirements: SSE/Estate / super admin). The **admin** decides: approving in the *Approval Queue* allots the quarter; there is no way to offer a quarter directly. The **super admin** can delete an employee (Users & Roles → *Delete*, or the employee's page): login, profile, applications, documents and notifications are removed for good; refused while the employee holds a quarter, never for staff accounts, and recorded in the audit trail. An **admin can apply for a quarter too** (the super admin does not) (employee profile first); the application takes the same road (clerk check, the line) but they can never approve, reject or allot their own application: another admin / the super admin does that. The clerk no longer offers quarters or records possession.

---

## Configuration (`backend/.env`)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `5000` | API port |
| `DB_HOST` `DB_PORT` `DB_DATABASE` `DB_USERNAME` `DB_PASSWORD` | `127.0.0.1` `3306` `rqms` `root` *(empty)* | MySQL connection (XAMPP defaults) |
| `DATABASE_URL` | – | Optional single connection string `mysql://user:pass@host:3306/db` (overrides the `DB_*` values) |
| `JWT_SECRET` | – | **Required in production.** Long random string used to sign session cookies |
| `AUTO_BOOTSTRAP` `ADMIN_EMAIL` `ADMIN_PASSWORD` | off | On first start: create tables + roles and the first super admin (for hosts without a shell) |
| `STORAGE_DIR` | `backend/storage` | Where uploads and generated certificates are kept. **On a host that replaces the app folder on every deploy (Hostinger) set it to a folder outside the app**, or uploaded documents disappear ("This file is no longer on the server") |
| `SESSION_LIFETIME` | `120` | Idle session lifetime in minutes |
| `COOKIE_SECURE` | `false` | Set `true` when served over HTTPS |
| `ALLOW_SIGNUP` | `true` | Public employee self-registration on the login page; set `false` to switch it off |
| `APP_URL` | – | Public address of the site (e.g. `https://rqms.pizi.in`); printed on signed possession slips for verification |
| `APP_TIMEZONE` | `Asia/Kolkata` | Timezone used for all stored timestamps |
| `RQMS_W_*`, `RQMS_RETENTION_DAYS`, `RQMS_OVERSTAY_PENALTY`, … | see `.env.example` | Tunable priority weights & retention rules (Laravel's `config/rqms.php`) |

---

## API overview

All routes are under `/api` and require the session cookie unless noted. Errors use
`{ "message": "...", "errors": { "field": ["..."] } }` (HTTP 422 for validation / business-rule errors, 403 for RBAC).

| Module | Endpoints |
|---|---|
| Auth | `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` *(public, returns `user: null` when signed out)* · `POST /auth/register` *(public employee self-signup)* · `GET /auth/config` |
| Employees (staff, read-only) | `GET /employees?q=` · `GET /employees/:id` |
| Profile (M1) | `GET/PUT /profile` · `POST /profile/family` · `DELETE /profile/family/:id` |
| Colonies | `GET /colonies?type=&station=` *(colony names + counts from the quarter master, for the application form)* |
| Applications (M3-4) | `GET/POST /applications` · `GET /applications/:id` · `POST /applications/:id/verify` *(approve; auto-forwards)* · `/forward` *(only for a verified application that was not forwarded yet)* · `/reject` · `/decide` · `GET /approval-queue?type=` · `POST /approval-queue/approve {application_ids}` (admin, bulk) · `GET /documents/:id` |
| Approval queue (M5) | `GET /approval-queue?type=&service_type=&category=` · `/export` *(Excel)* · `POST /approval-queue/approve` |
| Quarter master (M2) | `GET/POST /quarters` · `GET/PUT /quarters/:id` |
| Allotment (M6-7) | `GET /allotments` · `GET /allotments/:id` *(there is no direct offer: quarters are allotted only by approving in the approval queue)* |
| Vacation (M8-9) | `GET/POST /vacations` · `GET /vacations/options` · `GET /vacations/:id` · `GET /vacations/:id/pdf` · `POST /vacations/:id/act` |
| Possession slip | `GET /possession-requests/options` · `GET/POST /possession-requests` *(multipart; `allotment_id` or the letter fields + file)* · `GET /possession-requests/:id` · `POST …/:id/resubmit` · `…/approve` · `…/reject` · `…/sign` · `GET …/:id/pdf` · `…/forms-pdf` |
| Signature (SSE/Estate) | `GET/PUT/DELETE /signature` |
| Verify (public) | `GET /verify/possession/:code` |
| Retirement (M10) | `GET/POST /retirements` · `POST /retirements/run-cycle` |
| Certificates (M11) | `GET /certificates` · `GET /certificates/:id/view` · `/download` |
| Notifications (M12) | `GET /notifications` |
| Reports (M13) | `GET /reports` |
| Audit (M14) | `GET /audit` |
| Admin (super admin) | `GET /admin/roles` · `GET/POST /admin/users` · `GET/PUT/DELETE /admin/users/:id` |

### Roles & permissions
Seven roles (`employee`, `officer`, `quarter_clerk`, `sse_estate`, `sse_works`, `sse_power`, `super_admin`)
with the same permission matrix as the Laravel version (`backend/src/scripts/seed.js`). `super_admin` bypasses every permission check except the SSE/Estate's own work (`possession.review`, `vacation.estate`), which only the `sse_estate` role can do. Old `estate_officer` accounts are converted to `sse_estate` by the migration.
Rules are enforced in the API; the React app only hides navigation and pages the role cannot use.

---

## Tests

`npm test` (from the repo root or `backend/`) runs an integration suite against a **throw-away `rqms_test` database**
(created and reset automatically – your real `rqms` data is untouched). It drives the real HTTP API through
the complete chain: login & RBAC → priority engine and ranking → uploads → eligibility rejection → offer →
accept → possession → five-level clearance → NOC/certificates → retirement penalty cycle → audit & reports.

---

## Laravel → Node mapping

| Laravel | Node |
|---|---|
| Eloquent models + migrations | plain SQL in `database/schema.sql`, thin `mysql2` helpers in `backend/src/db.js` |
| `DB::transaction` | `transaction()` – nested calls join the outer transaction |
| `Auth::id()` in `AuditService` | `AsyncLocalStorage` request context |
| `role:` / `permission:` middleware | `requireRole()` / `requirePermission()` |
| Form requests / `$request->validate` | `zod` schemas (`backend/src/utils/http.js`) |
| Blade views | React pages in `frontend/src/pages` |
| Session flash messages | route-state flash (`navigate(path, { state: { flash } })`) |
| `Storage::disk('local')` | `backend/storage/` (uploads + generated certificate HTML) |

### Intentional differences from the Laravel original
The business rules are ported 1:1. These small hardening changes were made while porting:

* **Session auth** is a signed `httpOnly` JWT cookie (sliding expiry); deactivating a user revokes their session immediately; login is rate-limited.
* **State guards the UI already implied are now enforced by the API:** verify only when `submitted`; re-run engine / decide only for open applications; an offer can only be answered while `offered`; a quarter can only be offered to an *active* queue entry of the *same type*; a vacation request needs an eligible allotment and cannot be duplicated; a rejected or completed clearance chain cannot be acted on again.
* **Concurrency:** offering a quarter locks the quarter row, so two officers can't allot the same quarter at once.
* **Validation:** `employee_id` uniqueness, `category` / `service_type` enums, duplicate quarter numbers return a clean 422 instead of a database error.
* **Fix:** in the Laravel certificate list, an authenticated user *without* an employee profile could see **every** certificate; here they see none.
* **Added:** `GET /api/documents/:id` to download uploaded application documents (the Blade app stored them but had no download route).

### Carried over unchanged (worth knowing)
* Quarters are allotted directly (no accept / reject by the employee) and only by approving in the approval queue (no direct offer, no `allotment.approve` permission). Older open offers became allotments, and applicants approved earlier but still waiting went back into the approval queue, by migrations.
* A rejected clearance step marks the request `rejected` and leaves the quarter `vacation_pending`; there is no re-start flow.
* Notifications are **logged** to `notification_logs` (and the console). E-mail goes out through SMTP. **SMS**: when the clerk approves an application the employee gets an SMS with the application number and the **priority number** (gateway Fast2SMS, MSG91, or TextGuru (`SMS_PROVIDER=textguru` with `SMS_USERNAME`, `SMS_PASSWORD`, `SMS_SENDER_ID`, `SMS_TEMPLATE_PRIORITY`, `SMS_TEXT_PRIORITY`), or any plain HTTP gateway with `SMS_PROVIDER=http` and the send URL in `SMS_HTTP_URL`; set `SMS_PROVIDER`, `SMS_API_KEY`, `SMS_SENDER_ID`, `SMS_TEMPLATE_PRIORITY` - see `backend/.env.example`; Indian DLT rules need the template registered first). Without them nothing is sent and the log row says `skipped`. WhatsApp is still a stub.
* Certificates are rendered to HTML (`backend/storage/certificates/`). Swap `generateCertificate()` in `backend/src/services/certificates.js` for a PDF library if PDFs are needed.
* The *daily* retention cycle is triggered from **Retirement → Run retention cycle**. To automate it, call `POST /api/retirements/run-cycle` from a scheduler (Windows Task Scheduler, cron) with an admin session, or add `node-cron` to the backend.

## Production checklist
* Set a strong `JWT_SECRET`, `NODE_ENV=production`, `COOKIE_SECURE=true` (behind HTTPS), and a real MySQL password.
* `npm run build && npm start` (runs `server.js`), ideally behind a reverse proxy (nginx / IIS / Apache) with HTTPS.
* Back up the `rqms` database **and** `backend/storage/`.
* **Removing demo accounts** (every `@rqms.test` user): `cd backend && npm run db:remove-demo` lists them, `npm run db:remove-demo -- --yes` deletes them for good (profiles, applications, documents; quarters they hold go back to vacant). Make sure `SEED_DEMO` is not `true` on the live site, so they are never created again.
* **Removing every user except one or more accounts**: `cd backend && npm run db:remove-users -- --keep=you@example.com` lists who would go; add `--yes` to delete them for good (staff accounts too). The kept account must exist and be a super admin.
* Do not deploy the demo accounts: use `AUTO_BOOTSTRAP` + `ADMIN_*` (or `npm run db:admin`) for the first admin; the production login page hides the demo buttons unless built with `VITE_SHOW_DEMO=true`.

## License
MIT

You are my QA tester. Test the RQMS (Railway Quarter Management System, Delhi Division) website end to end in the browser: https://rqms.pizi.in

RULES
- Use only TEST data. Start every name with "TEST " (e.g. "TEST Ravi Kumar"). Never touch, edit or delete real users or real applications.
- Ask ME for any login or password you need, one at a time, in this chat. Never write a password anywhere else.
- SMS goes to the mobile number typed in a profile. Use only the mobile number I give you for the employee who gets the SMS test; use other 10-digit numbers starting with 6-9 for the rest.
- Never press any payment / "Pay" button on any site.
- Do NOT fix anything and do not change settings. Only test and report.
- After every step note PASS or FAIL. For every FAIL give: page, what you did, what you expected, what happened, and a screenshot. Also report anything confusing: spelling, empty brackets "()", wrong labels, buttons that do nothing, red errors in the browser console.

ACCOUNTS YOU NEED (ask me for the super admin login first)
1. Super Admin (exists).
2. Quarter Clerk, SSE/Works and SSE/Power: if they do not exist, the super admin creates them in Users & Roles -> New user, with the roles "Quarter Clerk", "SSE/Works" and "SSE/Power" (staff accounts, no employee profile).
3. Four new accounts that you create yourself on the Sign up page: Employee A (Employee), Employee B (Employee), Gazetted G (Gazetted Employee), and a spare one for the old-list link test. Sign-up needs name, email, mobile, a 6 letter/digit HRMS ID and a password of 8+ characters. Check the sign-up validation (bad mobile, bad email, HRMS ID with 5 or 7 characters).

PART 1 - EMPLOYEE A: PROFILE, APPLICATION, APPROVAL (the allotment flow)
1. Log in as Employee A. You must be sent to "Complete your profile" first and be blocked from everything else until it is saved.
2. Fill the profile completely (father's name, date of birth, date of appointment, department then designation, grade pay then pay level, category, service type, station, PF no., Aadhaar number, address: choose "Private" + rented). Try wrong values first: a bad Aadhaar (the check digit is tested, 234567890124 is valid), a date of birth in the future, a grade pay that does not match the pay level. Each must show a clear message and scroll/show the error. Then save.
3. Open "Applications" -> new application for a Type-III quarter. There are exactly 3 colony choices and all 3 must be mandatory (try with 2). The application must show your details. (Grade pay 1800 may apply for Type-I or Type-II - check the type list if you have a 1800 profile.)
4. As the Quarter Clerk: Applications list -> open Employee A's application -> verify it. Check the "Download Excel" button on the Applications list works and the file opens with data.
5. Back as Employee A: right after the clerk's approval the application must show the application number AND the priority number, and must NOT show any "Super Admin" step. Employee A should receive an SMS with the priority number on the mobile number in the profile (the SMS wording is a temporary template - only check that an SMS arrived and that Super Admin -> Notifications shows "Gateway: ..." with a sent status).
6. As Super Admin: Approval Queue -> pick the Type-III line -> approve Employee A. A quarter must be allotted, Employee A gets an allotment, and an Allotment Order certificate exists.
7. Old pending list link (only if I give you a PF number from the old list): on a profile/application enter that PF number with the matching name -> the old date must become the date of priority. With a matching PF but a different name it must NOT link. Gazetted rows are not linkable.

PART 2 - POSSESSION FORMS AND POSSESSION
1. Employee A -> Allotments -> open the allotment. A card "Possession forms" shows. Before filling, only "Fill forms" is there and there is NO PDF button.
2. Fill the form: try saving with the two certificate tick-boxes empty, with a bad Aadhaar, with "HRA: already in a quarter" but no quarter type, with a garage number but no "garage at" - each must be refused with a clear message. Then fill correctly and save. Name, father's name, designation, DOB, HRMS ID, mobile, e-mail come from the profile and are read-only.
3. A PDF button now shows. Open it: it must be 3 pages (Possession Slip, Identity Slip with photo box, Undertaking), the filled values must be bold/underlined, no missing spaces ("regular allotmentand"), no doubled "Railway Colony Railway Colony A". Edit and save again once to check "Edit forms" works.
4. Log in as the Quarter Clerk -> same allotment: "View forms" must be read-only (nothing can be saved) and the PDF opens. Then press "Record possession": the allotment becomes "Possession taken", occupancy starts and certificates (possession letter, occupancy) appear. Recording possession must NOT require the forms.
5. Another employee (Employee B) must not be able to open Employee A's forms or PDF by editing the URL (/allotments/<id>/possession-form and /api/allotments/<id>/possession-form/pdf must give an error/blank).

PART 3 - VACATION OF THE ALLOTTED QUARTER (new procedure: Employee -> SSE/Works -> SSE/Power -> keys -> SSE/Estate)
1. Employee A -> Vacations -> New vacation request. The quarter (number, type, colony) is shown read-only. Fill the Quarter Vacation Form: reason, date, "allotted on account of", the un-authorised-construction certificate (must be mandatory), office address, bill unit no., bill preparing authority, PF no., Aadhaar, postal address. Try an invalid Aadhaar and leaving the certificate empty. Submit.
2. The request page shows 3 steps in this order: "SSE/Works - Quarter Inspection", "SSE/Power - Meter Reading & Bill", "SSE/Estate - Sign Form & Receive Keys", with "Awaiting SSE/Works" etc. (not "Awaiting Sse Works"). Press "PDF (2 forms)": page 1 = Quarter Vacation Form, page 2 = Inventory Form (31 items). It must be exactly 2 pages.
3. Check the order is enforced: log in as SSE/Power now - the request must NOT be in "Awaiting my clearance" and must not be actable. The Quarter Clerk must not be able to act on any step. Super Admin must not be able to approve the Estate step yet.
4. SSE/Works: Vacations -> "Awaiting my clearance" shows the request. Open it, fill the Inventory Form (set a few items to damaged/missing, add damage charges), tick damage if needed, Approve.
5. SSE/Power: it now appears for SSE/Power. Press Approve WITHOUT a meter reading -> must be refused ("Enter the final meter reading"). Enter a meter reading and a bill amount, Approve. An Electrical Clearance certificate appears.
6. Employee A now sees the card "Submit your keys ... Quarter Section".
7. Super Admin (= SSE/Estate): the Estate step shows with a tick-box "keys received". Approve WITHOUT the tick -> must be refused. Tick it and Approve.
8. The request becomes Completed ("Quarter handed over"), "Keys received" date is shown, the NOC, No-Due and Handover certificates exist, the quarter is vacant again in Quarters, the allotment shows "Vacated". Re-opening the request must not allow any further action.
9. Reject path: create another request (use Employee B later) and let SSE/Works REJECT. The request becomes Rejected, nothing further can be done, and the quarter stays "vacation pending".

PART 4 - EMPLOYEE B: LIVES IN A GOVERNMENT QUARTER (no allotment in the system)
1. Employee B: complete the profile with Address = "Govt. Quarter" (Delhi). Quarter type -> Colony -> Quarter No. must be dropdowns taken from the quarter master (the number list changes with the colony). Save.
2. Vacations -> New request: the quarter is the one named in the profile ("You named this government quarter in your profile"), prefilled and editable. Submit and run the whole chain exactly as in Part 3 (Works -> Power -> Estate). The request page must show the quarter number and "Quarter named in profile" instead of an allotment link, and the PDF must show the right quarter.
3. A second request for the same quarter must not be possible while the first is open.
4. Also check "Govt. Quarter Outside Delhi" in the profile: colony and number are typed; the Vacations page must NOT offer that quarter.
5. If the quarter exists in the quarter master it must be marked "vacation pending" during the request and "vacant" at the end; otherwise only the request and certificates exist.

PART 5 - GAZETTED G (officer) FLOW
1. Sign up as "Gazetted Employee". After login you must be forced to the officer profile. It has: designation, grade pay, pay level + cell (last pay drawn), PF no., officer attached with, CUG no. (not "Tele no."), date of reporting in Delhi Area, posting order letter no. + date, "Where do you live now?", accommodation details, reported within a year, house declaration, rules tick-box, and exactly 3 documents (posting order, handing over-taking over, pay slip - NO "charge assumption"). Upload 3 small PDF/PNG files.
2. Choose "Government quarter": Type, then Colony and Quarter No. dropdowns (from the quarter master) must appear and be mandatory. Try saving without them. Save a complete profile; the profile page shows "Government quarter (Type-.., No. .., colony)".
3. Quarter application: accommodation type (Transit / Regular / Type IV / Type IV Special / Type V and above) and up to 5 colony preferences; the rule "apply only for the type just below or above your present quarter, not the same type" must work.
4. Vacations -> New request: "My present government quarter" is offered, quarter number/type/colony and the postal address are prefilled from the profile. Submit and run the chain. Date of birth / date of appointment are blank for officers - report how that looks on the page and in the PDF.
5. Clerk checks the officer application like any other; it appears in the Gazetted tab of the Super Admin's Approval Queue (a line of its own, in order of application).

PART 6 - CROSS CHECKS
- Roles/menus: Employee sees Dashboard, Applications, Allotments, Vacations, Certificates, Notifications, My Profile only. Clerk cannot open Users & Roles, quarter master changes or the audit trail. SSE/Works and SSE/Power only see the Workspace menu (Dashboard, Applications, Allotments, Vacations, Certificates ...) and have no Estate Office or Administration menu; they must not be able to verify/approve applications or record possession. There must be no "Admin", "Electrical", "Water" or "Accounts" role anywhere (Users & Roles dropdown too).
- Try opening another user's /vacations/<id>, /allotments/<id>, /certificates/<id> as a different employee: must be refused.
- Super Admin -> Reports, Audit trail: the actions above (possession forms saved, vacation steps) are listed.
- Mobile: repeat Parts 1-3 key pages at a 390px wide window: no sideways scrolling, buttons reachable.
- Browser console: report every red error.
- Log out / log in again in the middle of a form and check nothing is lost or broken; use the browser Back button after submitting a form.

FINAL REPORT (in Hindi-English mix is fine)
1. A table: Part / Step / Expected / Actual / PASS or FAIL.
2. A numbered list of all bugs, most serious first, with how to reproduce each.
3. A list of things you could not test and why.
4. A list of the TEST accounts and data you created, so I can remove them later.

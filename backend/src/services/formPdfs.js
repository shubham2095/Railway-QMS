import PDFDocument from 'pdfkit';
import { INVENTORY_ITEMS, VACATION_TRIGGER_LABELS, quarterTypeLabel } from '../domain.js';

const INK = '#16202f';
const MUTED = '#64748b';
const RAIL = '#1f3a5f';

const dmy = (v) => {
  const s = String(v ?? '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s;
};
const upper = (v) => String(v ?? '').toUpperCase();
const pay = (e) => (e?.grade_pay ? `Grade pay ${e.grade_pay}${e.pay_level ? ` (${e.pay_level})` : ''}` : '');
const typeText = (t) => (t ? String(quarterTypeLabel(t)).replace('Type-', '') : '');

/** A fresh A4 document collected into a Buffer. */
function startDoc(title) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, bufferPages: true, info: { Title: title, Author: 'RQMS' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  return { doc, done };
}

/** One paragraph: plain strings and { v } values (printed bold and underlined; a blank value is a line to write on). */
function para(doc, parts, opts = {}) {
  parts.forEach((p, i) => {
    const last = i === parts.length - 1;
    const o = { continued: !last, underline: false, ...(i === 0 ? { lineGap: 3, ...opts } : {}) };
    if (typeof p === 'string') {
      doc.fillColor(INK).font('Helvetica').fontSize(opts.size ?? 10.5);
      // pdfkit drops the blank that starts a piece of text after an underlined value: print the blank on its own
      if (i > 0 && typeof parts[i - 1] !== 'string' && /^[ A-Za-z0-9(]/.test(p)) { doc.text(' ', { continued: true, underline: false }); doc.text(p.replace(/^ /, ''), o); } else doc.text(p, o);
    } else doc.fillColor(INK).font('Helvetica-Bold').fontSize(opts.size ?? 10.5).text(String(p.v ?? '').trim() || '______________', { ...o, underline: true });
  });
}
/** "1. Label: value" line. */
/** " at Railway Colony " unless the colony's own name already says so ("Railway Colony A"). */
const atColony = (name) => (/colony/i.test(String(name ?? '')) ? ' at ' : ' at Railway Colony ');
/** " Railway colony" after a colony name, unless the name already says colony. */
const rc = (name) => (/colony/i.test(String(name ?? '')) ? '' : ' Railway colony');
const field = (doc, label, value, extra) => para(doc, [`${label} `, { v: value }, ...(extra ?? [])], { lineGap: 5 });

function letterhead(doc, title, subtitle) {
  doc.fillColor(RAIL).font('Helvetica-Bold').fontSize(13).text('NORTHERN RAILWAY', { align: 'center' });
  doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('Delhi Division', { align: 'center' });
  doc.moveDown(0.5);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(13).text(title, { align: 'center', underline: true });
  if (subtitle) doc.moveDown(0.2).fillColor(MUTED).font('Helvetica').fontSize(9).text(subtitle, { align: 'center', underline: false });
  doc.moveDown(0.8);
}
function signatures(doc, left, right) {
  const y = Math.max(doc.y + 24, 0);
  const w = (doc.page.width - 100) / 2;
  doc.fillColor(INK).font('Helvetica').fontSize(10);
  doc.text(left.join('\n'), 50, y, { width: w });
  doc.text(right.join('\n'), 50 + w, y, { width: w, align: 'right' });
}

// ---------------------------------------------------------------------------------------------------------------------
/** The Staff Quarter Vacation Form (page 1) and the Inventory Form (page 2). form = vacation_requests.form_data, inventory = its inspection. */
export function buildVacationFormPdf({ vacation, form, inventory }) {
  const { doc, done } = startDoc(`Quarter Vacation Form ${vacation.reference_no}`);
  const f = form ?? {};
  const e = f.employee ?? {};

  letterhead(doc, 'QUARTER VACATION FORM', `Request ${vacation.reference_no}`);
  doc.fillColor(INK).font('Helvetica').fontSize(10.5).text('To,\nThe Secretary\nDelhi Area Allotment Committee, DRM\'s Office, New Delhi.\n\nSir,', { lineGap: 2 });
  doc.moveDown(0.6);
  para(doc, ['I have vacated Railway quarter No. ', { v: f.quarter_number }, ', type- ', { v: typeText(f.quarter_type) }, atColony(f.colony_name), { v: f.colony_name },
    ' on ', { v: dmy(vacation.requested_vacation_date) }, ' which was allotted to me on account of ', { v: f.allotted_on_account_of }, ' and now I am vacating this Railway quarter due to Retirement / Transfer / Death / Eviction court cases. Please give your reason of vacation as mentioned above ',
    { v: `${VACATION_TRIGGER_LABELS[vacation.trigger] ?? vacation.trigger}${vacation.reason ? ` - ${vacation.reason}` : ''}` }, '.'], { align: 'justify' });
  doc.moveDown(0.4);
  doc.fillColor(INK).font('Helvetica-Oblique').fontSize(10.5).text(`"I certify that I have not made any un-authorized construction in/around or adjoining the quarter."${f.no_unauthorized_construction ? '  [certified]' : ''}`);
  doc.moveDown(0.4);
  para(doc, ['Please arrange to take vacant physical possession of above noted Railway Flat/Quarter No. ', { v: f.quarter_number }, atColony(f.colony_name), { v: f.colony_name },
    '. I have got removed/checked Electric Meter & Electrical fittings & fixtures provided in the Railway Flat/Quarter by the Electric staff of SSE/P.S./N. Railway ', { v: f.electric_checked_by }, ' on ', { v: dmy(f.electric_checked_on) },
    '. ', ...(f.transfer_status === 'transferred'
      ? ['I was transferred out of Delhi Area on ', { v: dmy(f.transferred_on) }, ' and relieved from my office on ', { v: dmy(f.relieved_on) }, ` ${f.relieved_shift ?? ''}.`]
      : ['I was never transferred out of Delhi Area.'])], { align: 'justify' });
  doc.moveDown(0.6);
  field(doc, '1. Name (in block letters):', upper(e.name), ['    S/o, W/o ', { v: upper(e.father_name) }]);
  field(doc, '2. Designation & Office Address:', `${e.designation ?? ''}${f.office_address ? `, ${f.office_address}` : ''}`);
  field(doc, '3. Present Rate of Pay & grade:', pay(e), ['    Bill Unit No. ', { v: f.bill_unit_no }]);
  field(doc, '4. Date of Birth:', dmy(e.date_of_birth), ['   Date of Appt. ', { v: dmy(e.date_of_appointment) }, '   Date of Retirement ', { v: dmy(e.date_of_retirement ?? f.retirement_date) }]);
  field(doc, '5. Bill Preparing Authority:', f.bill_preparing_authority, ['    P.F. Account No. ', { v: f.pf_account_no }]);
  field(doc, '6. AADHAR No.:', f.aadhaar_no, ['    10. HRMS ID: ', { v: e.hrms_id }]);
  field(doc, '7. Mobile No.:', e.mobile, ['    Email id: ', { v: e.email }]);
  field(doc, '8. NOC from INDRAPRASTHA GAS LIMITED (IGL):', f.igl_noc);
  field(doc, '9. Postal Address:', f.postal_address);
  signatures(doc, ['Signature of Employee:', `Date of vacation: ${dmy(vacation.requested_vacation_date)}`], ['Signature of Secretary', 'Delhi Area Allotment Committee']);
  doc.moveDown(5);
  doc.y = Math.max(doc.y, 640);
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text('NOTE:  Please ensure that no un-authorized construction exists in this unit. Also ensure that no malba (debris) is kept/stored in or around the QUARTER. If such a thing is found, then SSE/Estate or his representative will make a visit for re-inspection after ten days of 1st inspection & delay cost will be deducted from the vacatee.', 50, doc.y, { width: doc.page.width - 100 });

  // ---- page 2: the Inventory Form
  doc.addPage();
  letterhead(doc, 'INVENTORY FORM', 'DELHI AREA HOUSING COMMITTEE, NEW DELHI');
  para(doc, ['List of Fittings and Fixtures at the time of Occupation / Vacation of Railway Quarter Number ', { v: f.quarter_number }, atColony(f.colony_name), { v: f.colony_name }, ' by Sh./Smt./Km. ', { v: upper(e.name) }, ' S/o, D/o, W/o ', { v: upper(e.father_name) }, ' Designation ', { v: e.designation }], { size: 9.5 });
  doc.moveDown(0.3);
  doc.fillColor(INK).font('Helvetica').fontSize(8.5).text('(i) No unauthorized construction/structure and addition / alteration / modification has been built in the above said Railway Quarter.   (ii) Quarter is in good condition and there is no danger to the structure.   (iii) NOC from IGL for disconnection of GAS is duly attached.');
  doc.moveDown(0.5);

  const items = new Map((inventory?.items ?? []).map((i) => [i.name, i]));
  const cols = [{ t: 'S.No', w: 34 }, { t: 'Item', w: 170 }, { t: 'Qty', w: 40 }, { t: 'Condition', w: 70 }, { t: 'Remarks', w: 181 }];
  let y = doc.y; const x0 = 50; const rh = 13.5;
  let x = x0;
  doc.rect(x0, y, 495, rh).fill('#e2e8f0');
  cols.forEach((c) => { doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(c.t, x + 3, y + 3, { width: c.w - 6 }); x += c.w; });
  y += rh;
  INVENTORY_ITEMS.forEach((name, i) => {
    const it = items.get(name);
    x = x0;
    const cells = [String(i + 1), name, it ? String(it.quantity) : '', it ? it.condition : '', it?.remarks ?? ''];
    cells.forEach((v, k) => { doc.fillColor(INK).font('Helvetica').fontSize(8.5).text(v, x + 3, y + 3, { width: cols[k].w - 6, lineBreak: false }); x += cols[k].w; });
    doc.moveTo(x0, y + rh).lineTo(x0 + 495, y + rh).lineWidth(0.4).stroke('#cbd5e1');
    y += rh;
  });
  x = x0; doc.lineWidth(0.4);
  const top = y - rh * (INVENTORY_ITEMS.length + 1);
  cols.forEach((c) => { doc.moveTo(x, top).lineTo(x, y).stroke('#cbd5e1'); x += c.w; });
  doc.moveTo(x0 + 495, top).lineTo(x0 + 495, y).stroke('#cbd5e1');
  doc.y = y + 8;
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(9).text("Remarks by SSE/Estate representatives: It's certified that", 50, doc.y);
  doc.font('Helvetica').fontSize(9);
  doc.text(`(i) All the Engg. & Elect fittings/fixtures are complete: ${inventory ? (inventory.all_complete ? 'Yes' : 'No') : '________'}`);
  doc.text(`(ii) The following amount may be recovered as "DAMAGE CHARGES": ${inventory?.damage_charges ? `Rs. ${Number(inventory.damage_charges).toLocaleString('en-IN')}` : inventory ? 'Nil' : '________'}`);
  if (inventory?.remarks) doc.text(`Remarks: ${inventory.remarks}`);
  signatures(doc, ['JE/SSE/Electrical', '(Sig with seal/stamp)'], ['JE/SSE/Works/Rep.', '(Sig with seal/stamp)']);
  doc.text('Sig. of Occupant/Vacattee, Full Name (in capital) & Desig.', 50, doc.y + 8);
  doc.end();
  return done;
}

// ---------------------------------------------------------------------------------------------------------------------
/** The three forms of taking possession: Possession Slip, Identity Slip and Undertaking. slip = possession_slips.data. */
export function buildPossessionPdf({ slip, allotment }) {
  const { doc, done } = startDoc(`Possession forms ${allotment?.allotment_order_no ?? ''}`.trim());
  const s = slip;
  const e = s.employee ?? {};
  const q = s.quarter ?? {};

  // ---- 1. Possession Slip
  letterhead(doc, 'PERMANENT ALLOTMENT OF RAILWAY QUARTER IN DELHI AREA', 'Possession Slip');
  doc.fillColor(INK).font('Helvetica').fontSize(10.5).text('The Secretary\nDelhi Area Allotment Committee\nN. Railway DRM\'s Office, New Delhi.');
  doc.moveDown(0.3);
  doc.text(`S. No. ____________          Dated ${dmy(s.submitted_on)}`, { align: 'right' });
  doc.moveDown(0.5);
  para(doc, ['Sub: ', { v: 'Permanent allotment of Railway Quarter in Delhi Area.' }]);
  doc.moveDown(0.3);
  para(doc, ['I have taken over physical possession of Railway Quarter / Flat No. ', { v: q.quarter_number }, ' type- ', { v: typeText(q.quarter_type) }, /colony/i.test(q.colony_name ?? '') ? ' at ' : ' at Railway colony ', { v: q.colony_name },
    ' from ', { v: dmy(s.possession_from) }, ' with complete fittings & fixtures as allotted to me vide Delhi Area Allotment Committee, Northern Railway New Delhi vide Letter No. ', { v: s.letter_no }, ' dated ', { v: dmy(s.letter_date) }, '.'], { align: 'justify' });
  doc.moveDown(0.3);
  doc.font('Helvetica-Bold').fontSize(10.5).text("It's CERTIFIED THAT:-", { underline: true });
  doc.moveDown(0.2);
  para(doc, ['(i)   I am not in occupation of any Railway Quarter and have not built any unauthorized hut / construction on any Railway land in Delhi area and its adjoining municipalities.', s.no_other_quarter ? '  [certified]' : ''], { align: 'justify' });
  para(doc, ['(ii)  I am in occupation of Motor Garage/Scooter Garage No. ', { v: s.garage_no }, ' at ', { v: s.garage_at }, ' w.e.f. ', { v: dmy(s.garage_since) }, '.']);
  para(doc, ['(iii) I have no own house in my name within Delhi Area or its adjoining Municipalities as per Railway Board Circular / letter No. 289-W/C/III dated 04-10-1975 and DRM / DLI letter dated 10-10-1975.', s.no_own_house ? '  [certified]' : ''], { align: 'justify' });
  para(doc, ['(iv)  I will vacate Railway Quarter No. ', { v: s.vacate_quarter_no }, ' at ', { v: s.vacate_colony }, `${rc(s.vacate_colony)} and make over its vacant physical possession to your office and obtain "VACATION CERTIFICATE" from your Office.`], { align: 'justify' });
  para(doc, ['(v)   I have been working in Railways within Delhi Area continuously since ', { v: dmy(s.working_since) }, '.']);
  doc.moveDown(0.3);
  field(doc, '1. Signature of the allottee:', '');
  field(doc, '2. Name of Allottee (in capitals):', upper(e.name));
  field(doc, "3. Father / Husband's name Sh. / Smt.:", e.father_name);
  field(doc, '4. Designation & Office Address:', `${e.designation ?? ''}${s.office_address ? `, ${s.office_address}` : ''}`);
  field(doc, '5. Bill preparing Authority:', s.bill_preparing_authority);
  field(doc, '6. Present Rate of Pay & Grade pay:', pay(e), ['    Bill Unit No. ', { v: s.bill_unit_no }]);
  field(doc, '7. Date of Birth:', dmy(e.date_of_birth), ['   Date of Appointment ', { v: dmy(e.date_of_appointment) }, '   P.F. No. ', { v: s.pf_no }]);
  field(doc, '8. Identity Card No.:', s.id_card_no, ['   Mobile No. ', { v: e.mobile }, '   E-mail ID ', { v: e.email }]);
  field(doc, '9. Signature of Occupant with date:', '');
  field(doc, '10. AADHAR CARD NO.:', s.aadhaar_no, ['    11. HRMS ID ', { v: e.hrms_id }]);
  signatures(doc, ['Secretary', 'Delhi Area Allotment Committee', 'N. Railway DRM Office New Delhi'], ['Seal & Signature of the', 'Sr. Subordinate Incharge']);

  // ---- 2. Identity Slip
  doc.addPage();
  letterhead(doc, 'IDENTITY SLIP');
  doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text('[ Passport size photograph, duly attested by Incharge ]', 380, 60, { width: 165, align: 'center' });
  doc.rect(430, 78, 80, 95).lineWidth(0.6).stroke('#94a3b8');
  doc.y = 190;
  doc.fillColor(INK).font('Helvetica').fontSize(10.5).text('For taking possession of Railway Quarter / Flat in Delhi area under Delhi area Housing Allotment committee / Head Quarter Housing Committee Baroda House NEW Delhi.', 50, doc.y, { width: 495 });
  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').text("It's CERTIFIED THAT:-", { underline: true });
  doc.moveDown(0.3);
  const rel = { son: 'Son', wife: 'Wife', daughter: 'Daughter' }[s.relation] ?? 'Son/Wife/Daughter';
  para(doc, ['Sh./Smt./Km. ', { v: upper(e.name) }, ` ${rel} of Sh. `, { v: e.father_name }, ' who has been allotted Railway Quarter No. ', { v: q.quarter_number }, ' at ', { v: q.colony_name },
    `${rc(q.colony_name)} vide Chairman of Delhi Area Housing Committee / Head Quarter Housing Committee Baroda House New Delhi Letter No. `, { v: s.letter_no }, ' Dated ', { v: dmy(s.letter_date) }, ' working as ', { v: e.designation },
    '. Under this Unit / office, I am not in occupation of Railway quarter or unauthorized hut / construction built on Railway land in Delhi Area or its adjoining area / municipalities.'], { align: 'justify' });
  doc.moveDown(0.4);
  const inQuarter = s.hra_status === 'in_quarter';
  para(doc, ['1. He / She is hereby permitted to take over physical possession of the above noted Railway Quarter from Sr. Section Engineer / Estate, N. Railway DRM Office New Delhi.'], { align: 'justify' });
  para(doc, ['2. He / She is already in possession of type ', { v: inQuarter ? typeText(s.held_quarter_type) : '' }, ' Railway Quarter No. ', { v: inQuarter ? s.held_quarter_no : '' }, ' at ', { v: inQuarter ? s.held_colony : '' }, `${rc(inQuarter ? s.held_colony : '')} and is not being paid HRA.`]);
  para(doc, [`3. He is not in possession of any Railway Quarter and is being paid HRA.${s.hra_status === 'no_quarter' ? '  [applicable]' : ''}`]);
  field(doc, '4. His / her salary bill prepared by:', s.bill_preparing_authority);
  field(doc, '5. His / her salary / wages are paid on', s.salary_day ? `${s.salary_day}` : '', [' day of every month in ', { v: s.salary_tour }, ' tour.']);
  field(doc, '6. His / her Date of Birth is:', dmy(e.date_of_birth));
  field(doc, '7. His / Her date of appointment is:', dmy(e.date_of_appointment));
  field(doc, '8. Specimen Signature of the employee:', '');
  field(doc, '9. Name of Sub-ordinate Incharge:', s.sub_incharge_name);
  field(doc, '10. AADHAR CARD NO.:', s.aadhaar_no, ['    11. HRMS ID ', { v: e.hrms_id }]);
  doc.fillColor(INK).font('Helvetica').fontSize(10.5).text('Seal & Signature of the\nSr. Subordinate Incharge', 50, Math.max(doc.y + 24, 0), { width: 495, align: 'right' });

  // ---- 3. Undertaking
  doc.addPage();
  letterhead(doc, 'UNDERTAKING', '(To be submitted by the allottee at the time of taking possession of Railway Accommodation)');
  para(doc, ['Quarter No.: ', { v: q.quarter_number }, '    Type: ', { v: typeText(q.quarter_type) }, '    Railway Colony: ', { v: q.colony_name }]);
  para(doc, ['Name of Allottee: ', { v: upper(e.name) }, '    Designation: ', { v: e.designation }]);
  para(doc, ['under ', { v: s.office_address }, '    P.F. No.: ', { v: s.pf_no }, '    HRMS ID: ', { v: e.hrms_id }]);
  doc.moveDown(0.6);
  para(doc, ['I, Sh./Smt. ', { v: upper(e.name) }, ', hereby declare and undertake that:-']);
  doc.moveDown(0.3);
  [
    'I have taken possession of the above Railway quarter after inspecting the premises.',
    'If any unauthorized construction is found in the above Railway quarter during or after my occupation, I shall be held fully responsible for the same.',
    'I shall not carry out or permit any unauthorized construction, alteration, addition, modification or encroachment in or around the allotted Railway accommodation without prior approval of the competent Railway authority.',
    'I shall neither sublet nor allow any unauthorized person to occupy the allotted Railway accommodation. I understand that it is my responsibility to ensure that no subletting or unauthorized occupation takes place during my stay.',
    'I understand that any violation of this undertaking shall make me liable for disciplinary action under the Railway Servants (Discipline & Appeal) Rules, 1968, besides cancellation of allotment, eviction, recovery of damage rent / penal rent and any other action as per extant Railway rules.',
  ].forEach((t) => { doc.fillColor(INK).font('Helvetica').fontSize(10.5).text(`>  ${t}`, { align: 'justify', lineGap: 3, indent: 0 }); doc.moveDown(0.4); });
  doc.moveDown(0.4);
  doc.text('I certify that the above declaration is true and correct to the best of my knowledge and belief.');
  doc.moveDown(3);
  doc.text(`Signature: ______________________${s.undertaking_accepted ? '   [accepted online]' : ''}`, { align: 'right' });
  doc.text(`Date: ${dmy(s.submitted_on) || '______________'}`, { align: 'right' });
  doc.end();
  return done;
}

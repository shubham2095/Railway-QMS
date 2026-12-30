import PDFDocument from 'pdfkit';
import { config } from '../config/index.js';
import { quarterTypeLabel } from '../domain.js';

const INK = '#16202f';
const MUTED = '#64748b';

const dmy = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v ?? '');
};
const dmyTime = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(v ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : dmy(v);
};
const rupees = (v) => (v === null || v === undefined || v === '' ? '' : `Rs. ${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const typeText = (t) => (t ? String(quarterTypeLabel(t)).replace('Type-', '') : '');
const REL = { son: 'Son', wife: 'Wife', daughter: 'Daughter' };

/** one paragraph of plain text and { v } values (bold + underlined; a blank value is a line to write on) */
function para(doc, parts, opts = {}) {
  parts.forEach((p, i) => {
    const last = i === parts.length - 1;
    const o = { continued: !last, underline: false, ...(i === 0 ? { lineGap: 5, align: 'left', ...opts } : {}) };
    if (typeof p === 'string') {
      doc.fillColor(INK).font('Helvetica').fontSize(11);
      if (i > 0 && typeof parts[i - 1] !== 'string' && /^[ A-Za-z0-9(]/.test(p)) { doc.text(' ', { continued: true, underline: false }); doc.text(p.replace(/^ /, ''), o); } else doc.text(p, o);
    } else doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(String(p.v ?? '').trim() || '________________', { ...o, underline: true });
  });
}

/**
 * The official Possession Slip of the Delhi Division (the format of the Estate Office), filled in from the request.
 * slip: the possession_slips row (its data parsed in `data`), signed: the slip carries the SSE/Estate's digital signature.
 * Without a signature the page carries a DRAFT mark (the SSE/Estate sees it before signing).
 */
export function buildPossessionSlipPdf({ slip, data, quarter, charges, signer }) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Possession Slip ${slip.slip_no ?? ''}`.trim(), Author: 'RQMS' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

  const e = data.employee ?? {};
  const q = quarter ?? data.quarter ?? {};
  const c = charges ?? {};
  const signed = !!signer && slip.status === 'signed';
  const width = doc.page.width - 100;

  doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(11).text('NORTHERN RAILWAY', 50, 40, { width, align: 'center' });
  doc.fillColor(INK).font('Helvetica').fontSize(11).text(`Dated ${dmy(slip.slip_date)}`, 50, 62, { width, align: 'right' });
  doc.font('Helvetica').fontSize(11).text(`No. ${slip.slip_no ?? '1-EO/Possession/____'}`, 50, 92, { width: 190 });
  doc.font('Helvetica-Bold').fontSize(13).text('POSSESSION SLIP', 50, 91, { width, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(11).text('DELHI DIVISION', 50, 92, { width, align: 'right' });
  doc.moveTo(50, 116).lineTo(50 + width, 116).lineWidth(0.6).stroke('#94a3b8');
  doc.y = 130;
  doc.x = 50;

  const place = `${q.colony_name ?? ''}`;
  const rel = REL[data.relation] ?? 'Son/Daughter/W/o';
  para(doc, ['Sh./Smt./Km.:- ', { v: String(e.name ?? '').toUpperCase() }, `  ${rel === 'Son/Daughter/W/o' ? rel : `${rel} of`} Sh. `, { v: e.father_name }]);
  para(doc, ['Designation and Office Address ', { v: [e.designation, data.office_address].filter(Boolean).join(', ') }]);
  para(doc, ['has permitted to occupy Railway quarter/Flat No. ', { v: q.quarter_number }, ' at ', { v: place }, ' Type-', { v: typeText(q.quarter_type) }, ' from ', { v: dmy(data.possession_from) }, ' ', { v: data.possession_session ?? 'FN' },
    ' as allotted to him/her vide this office /HQ office letter No. ', { v: data.letter_no }, ' dated ', { v: dmy(data.letter_date) }, '.'], { align: 'justify' });
  doc.moveDown(0.4);
  para(doc, ['Deductions:-']);
  para(doc, ['w.e.f. ', { v: dmy(c.wef) }, '   Rent ', { v: rupees(c.rent) }, ' per month, water charges ', { v: rupees(c.water) }, ' per month, Lawn charges ', { v: rupees(c.lawn) }, ' per month.']);
  doc.moveDown(0.8);
  para(doc, ['Concerned employee/ officer are directed to ensure recoveries from their salary/ dues & under mentioned official are directed to ensure above said recoveries for said Quarter/ Flat from salary/ dues of employee/Officer.'], { align: 'justify' });
  doc.moveDown(0.8);
  para(doc, ['Change from ', { v: c.change_from }]);
  doc.moveDown(0.2);

  // ---- the signature block (right) next to HRMS ID (left); the digital signature stands above "Secretary"
  const top = doc.y;
  const blockX = 50 + width - 270;
  para(doc, ['HRMS ID - ', { v: e.hrms_id }]);
  if (signed) {
    if (signer.signature) {
      try {
        const b64 = String(signer.signature).replace(/^data:image\/png;base64,/, '');
        doc.image(Buffer.from(b64, 'base64'), blockX + 80, top - 6, { fit: [180, 46], align: 'right' });
      } catch { /* an unreadable image: the text stamp below still stands */ }
    }
    doc.fillColor('#0f5132').font('Helvetica').fontSize(7.5)
      .text(`Digitally signed by ${signer.name}, SSE/Estate`, blockX, top + 44, { width: 270, align: 'right', lineBreak: false });
    doc.text(`Date: ${dmyTime(slip.signed_at)}  |  Verification no. ${slip.verification_code}`, blockX, top + 54, { width: 270, align: 'right', lineBreak: false });
  }
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(11);
  doc.text('Secretary', blockX, top + 70, { width: 270, align: 'right', lineBreak: false });
  doc.text('Delhi Area Allotment Committee', blockX, top + 84, { width: 270, align: 'right', lineBreak: false });
  doc.text('N. Railway, DRM Office, New Delhi.', blockX, top + 98, { width: 270, align: 'right', lineBreak: false });

  doc.x = 50;
  doc.y = top + 130;
  doc.font('Helvetica').fontSize(11).fillColor(INK).text('Copy to:', 50, doc.y);
  doc.moveDown(0.3);
  [
    '(1) DPO (BILLS) DRM Office New Delhi/ APO ( Bills) HQ Office Baroda House, New Delhi.',
    '(2) Sr. DFM, DRM Office New Delhi/ FA &CAO, HQ Office Baroda House New Delhi.',
  ].forEach((t) => doc.text(t, 62, doc.y, { width: width - 12, lineGap: 3 }));
  para(doc, ['(3) SSE/PS/ ', { v: c.sse_ps }, '        (4) Concerned Employee/Officer ', { v: e.name }], { indent: 12 });

  if (signed) {
    doc.moveDown(2);
    const verify = config.appUrl ? `${config.appUrl}/verify/${slip.verification_code}` : `the RQMS portal (Verify a slip) with the number ${slip.verification_code}`;
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`This is a digitally signed slip. To check that it is genuine, open ${verify}.`, 50, doc.y, { width, align: 'center' });
  } else {
    doc.save();
    doc.fillColor('#cbd5e1').opacity(0.55).font('Helvetica-Bold').fontSize(64);
    doc.rotate(-35, { origin: [300, 420] }).text('DRAFT - NOT SIGNED', 70, 400, { width: 460, align: 'center', lineBreak: false });
    doc.restore();
  }
  doc.end();
  return done;
}

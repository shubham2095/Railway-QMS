import PDFDocument from 'pdfkit';

const INK = '#16202f';
const MUTED = '#64748b';
const RAIL = '#1f3a5f';
const LINE = '#cbd5e1';

/** Whole-number rupees in Indian grouping, e.g. "Rs. 1,44,200" (the standard PDF fonts have no rupee sign). */
export const rs = (n) => (n === null || n === undefined || n === '' ? '' : `Rs. ${Number(n).toLocaleString('en-IN')}`);

/**
 * The whole application as a PDF.
 * data: { title, reference_no, status, applied_on, sections: [{ title, rows: [[label, value, wide?]] }], preferences: [name], documents: [name], progress: [[when, text]] }
 * Returns a Buffer.
 */
export function buildApplicationPdf(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 44, bufferPages: true, info: { Title: `Quarter application ${data.reference_no}`, Author: 'RQMS' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const ensure = (h) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom - 20) doc.addPage(); };

    // letterhead
    doc.fillColor(RAIL).font('Helvetica-Bold').fontSize(15).text('Northern Railway, Delhi Division', { align: 'center' });
    doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('Railway Quarter Management System (RQMS)', { align: 'center' });
    doc.moveDown(0.6);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(13).text(data.title, { align: 'center' });
    doc.moveDown(0.6);

    // number / status box
    const boxY = doc.y;
    doc.roundedRect(left, boxY, width, 50, 4).lineWidth(0.8).stroke(LINE);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('PRIORITY NUMBER', left + 10, boxY + 8);
    doc.fillColor(INK).font('Courier-Bold').fontSize(13).text(data.reference_no, left + 10, boxY + 21);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('STATUS', left + width / 2, boxY + 8);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(data.status, left + width / 2, boxY + 21, { width: width / 2 - 10 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`Applied on ${data.applied_on ?? ''}`, left + width / 2, boxY + 37, { width: width / 2 - 10 });
    doc.y = boxY + 60;

    const heading = (t) => {
      ensure(40);
      doc.moveDown(0.4);
      doc.fillColor(RAIL).font('Helvetica-Bold').fontSize(10.5).text(t.toUpperCase(), left, doc.y);
      doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).lineWidth(0.8).stroke(RAIL);
      doc.y += 8;
    };

    const colW = (width - 16) / 2;
    const row = (cells) => {
      // cells: up to two [label, value, wide]; a wide cell takes the full row
      const text = (c) => String(c[1] ?? '').trim() || '-';
      const h = Math.max(...cells.map((c) => {
        const w = c[2] ? width : colW;
        doc.font('Helvetica').fontSize(9.5);
        return 11 + doc.heightOfString(text(c), { width: w });
      })) + 6;
      ensure(h);
      const y = doc.y;
      cells.forEach((c, i) => {
        const x = left + (c[2] ? 0 : i * (colW + 16));
        doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(String(c[0]).toUpperCase(), x, y, { width: c[2] ? width : colW });
        doc.fillColor(INK).font('Helvetica').fontSize(9.5).text(text(c), x, y + 10, { width: c[2] ? width : colW });
      });
      doc.y = y + h;
    };
    const rows = (list) => {
      let pending = [];
      for (const c of list) {
        if (c[2]) { if (pending.length) { row(pending); pending = []; } row([c]); continue; }
        pending.push(c);
        if (pending.length === 2) { row(pending); pending = []; }
      }
      if (pending.length) row(pending);
    };

    for (const s of data.sections) { heading(s.title); rows(s.rows); }

    if (data.preferences?.length) {
      heading('Preferred colonies (in order of priority)');
      data.preferences.forEach((name, i) => { ensure(16); doc.fillColor(INK).font('Helvetica').fontSize(9.5).text(`${i + 1}.  ${name}${i === 0 ? '  (1st choice)' : ''}`, left + 4, doc.y, { width: width - 4 }); doc.moveDown(0.25); });
    }
    if (data.documents?.length) {
      heading('Documents attached');
      data.documents.forEach((name) => { ensure(16); doc.fillColor(INK).font('Helvetica').fontSize(9.5).text(`-  ${name}`, left + 4, doc.y, { width: width - 4 }); doc.moveDown(0.25); });
    }
    if (data.progress?.length) {
      heading('Progress');
      for (const [when, text] of data.progress) {
        ensure(28);
        const y = doc.y;
        doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(when, left, y, { width: 110 });
        doc.fillColor(INK).font('Helvetica').fontSize(9.5).text(text, left + 115, y, { width: width - 115 });
        doc.y = Math.max(doc.y, y + 12) + 3;
      }
    }

    // footer on every page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fillColor(MUTED).font('Helvetica').fontSize(7.5)
        .text(`${data.reference_no}  -  generated ${data.generated_on}  -  page ${i + 1} of ${range.count}`, left, doc.page.height - 30, { width, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}

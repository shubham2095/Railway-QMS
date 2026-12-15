import fsp from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument as PdfLib, StandardFonts, rgb } from 'pdf-lib';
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
    doc.roundedRect(left, boxY, width, 64, 4).lineWidth(0.8).stroke(LINE);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('APPLICATION NUMBER', left + 10, boxY + 8);
    doc.fillColor(INK).font('Courier-Bold').fontSize(11).text(data.reference_no, left + 10, boxY + 19);
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('PRIORITY NUMBER', left + 10, boxY + 36);
    doc.fillColor(INK).font('Courier-Bold').fontSize(11).text(data.priority_number ?? 'Not generated yet (clerk approval pending)', left + 10, boxY + 47, { width: width / 2 - 14 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('STATUS', left + width / 2, boxY + 8);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(data.status, left + width / 2, boxY + 21, { width: width / 2 - 10 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`Applied on ${data.applied_on ?? ''}`, left + width / 2, boxY + 37, { width: width / 2 - 10 });
    doc.y = boxY + 74;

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

/**
 * Appends what the applicant attached to the form PDF: PDF files page by page, pictures (JPG / PNG) one per page.
 * A file that is missing on the server or cannot be read gets a page that says so, so the clerk sees nothing is skipped silently.
 * attachments: [{ label, name, file }]; base: the only folder files may be read from.
 */
export async function appendAttachments(formPdf, attachments, base) {
  if (!attachments.length) return formPdf;
  const out = await PdfLib.load(formPdf);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const A4 = [595.28, 841.89];
  const clean = (t) => String(t ?? '').replace(/[^\x20-\x7E]/g, '?'); // the standard font has no accents / Hindi

  const caption = (page, text) => {
    const { height } = page.getSize();
    page.drawText(clean(text).slice(0, 120), { x: 28, y: height - 16, size: 8, font: bold, color: rgb(0.12, 0.23, 0.37) });
  };
  const note = (label, name, message) => {
    const page = out.addPage(A4);
    caption(page, `Attachment: ${label} (${name})`);
    page.drawText(clean(message), { x: 56, y: A4[1] / 2, size: 11, font, color: rgb(0.7, 0.1, 0.1) });
  };

  for (const a of attachments) {
    try {
      const resolved = path.resolve(a.file);
      if (!resolved.startsWith(path.resolve(base) + path.sep)) throw new Error('outside');
      let bytes;
      try { bytes = await fsp.readFile(resolved); } catch { note(a.label, a.name, 'This file is no longer on the server, so it could not be attached.'); continue; }
      const ext = path.extname(resolved).toLowerCase();
      if (ext === '.pdf') {
        const src = await PdfLib.load(bytes, { ignoreEncryption: true });
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach((pg, i) => { out.addPage(pg); if (i === 0) caption(pg, `Attachment: ${a.label} (${a.name})`); });
      } else if (['.jpg', '.jpeg', '.png'].includes(ext)) {
        const img = ext === '.png' ? await out.embedPng(bytes) : await out.embedJpg(bytes);
        const page = out.addPage(A4);
        caption(page, `Attachment: ${a.label} (${a.name})`);
        const maxW = A4[0] - 56;
        const maxH = A4[1] - 80;
        const scale = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = img.width * scale;
        const h = img.height * scale;
        page.drawImage(img, { x: (A4[0] - w) / 2, y: A4[1] - 40 - h, width: w, height: h });
      } else {
        note(a.label, a.name, 'This type of file cannot be shown in the PDF.');
      }
    } catch {
      note(a.label, a.name, 'This file could not be read, so it could not be attached.');
    }
  }
  return out.save();
}

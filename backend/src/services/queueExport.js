import ExcelJS from 'exceljs';
import { CATEGORIES, REQUEST_CATEGORIES, REQUEST_CATEGORY_LABELS, quarterTypeLabel } from '../domain.js';

const SERVICE_TYPES = { essential: 'Essential service', non_essential: 'Non-essential service' };

/** ?service_type=essential|non_essential & category=GENERAL|SC_ST|VIKLANG - anything else is ignored. */
export function parseQueueFilters(q = {}) {
  const f = {};
  if (Object.keys(SERVICE_TYPES).includes(String(q.service_type))) f.service_type = String(q.service_type);
  if (Object.keys(CATEGORIES).includes(String(q.category))) f.category = String(q.category);
  f.request = REQUEST_CATEGORIES.includes(String(q.request)) ? String(q.request) : 'popular';
  return f;
}

const filterText = (f) => [
  `${REQUEST_CATEGORY_LABELS[f.request ?? 'popular']} request`,
  f.service_type ? SERVICE_TYPES[f.service_type] : null,
  f.category ? CATEGORIES[f.category] : null,
].filter(Boolean).join(', ') || 'none';

/** An .xlsx of one queue (exactly the entries given, i.e. the filtered ones). */
export async function queueWorkbook(entries, { type, filters }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RQMS';
  wb.created = new Date();
  const ws = wb.addWorksheet(quarterTypeLabel(type).slice(0, 31));
  ws.addRow([`Approval queue - ${quarterTypeLabel(type)} - ${REQUEST_CATEGORY_LABELS[filters.request ?? 'popular']}`]).font = { bold: true, size: 13 };
  ws.addRow([`Filters: ${filterText(filters)} | Rows: ${entries.length} | Exported: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`]).font = { italic: true, color: { argb: 'FF666666' } };
  ws.addRow([]);
  const head = ws.addRow([
    'Rank', 'Name', 'HRMS ID', 'Employee ID', 'Designation', 'Department', 'Railway Station', 'Social category', 'Service type', 'Grade pay',
    'Priority score', 'Colony choice 1', 'Colony choice 2', 'Colony choice 3', 'Colony choice 4', 'Colony choice 5',
    'Date of priority', 'Application number', 'Priority number', 'Quarter type',
  ]);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2A3B4F' } };
  for (const e of entries) {
    const a = e.application;
    const choice = (n) => a.colony_preferences?.find((p) => p.priority === n)?.colony_name ?? '';
    ws.addRow([
      e.rank, a.employee_name ?? '', a.hrms_id ?? '', a.employee_id ?? '', a.designation ?? '', a.department ?? '', a.railway_station ?? '',
      CATEGORIES[a.category] ?? a.category ?? '', SERVICE_TYPES[a.service_type] ?? a.service_type ?? '', a.grade_pay ?? '',
      e.priority_score, choice(1), choice(2), choice(3), choice(4), choice(5),
      String(e.waiting_since ?? '').slice(0, 10), a.reference_no, a.priority_number ?? a.reference_no, quarterTypeLabel(e.quarter_type),
    ]);
  }
  [8, 26, 11, 13, 24, 24, 14, 22, 20, 10, 10, 22, 22, 22, 22, 22, 14, 24, 30, 11].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  return wb.xlsx.writeBuffer();
}

export const sendWorkbook = (res, buffer, name) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(Buffer.from(buffer));
};

const header = (row) => {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2A3B4F' } };
};
const exportedAt = () => new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

/** An .xlsx of quarters of the master (the vacant list when filtered by status vacant). */
export async function quartersWorkbook(rows, label) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RQMS';
  const ws = wb.addWorksheet('Quarters');
  ws.addRow([`Quarter master - ${label}`]).font = { bold: true, size: 13 };
  ws.addRow([`Rows: ${rows.length} | Exported: ${exportedAt()}`]).font = { italic: true, color: { argb: 'FF666666' } };
  ws.addRow([]);
  header(ws.addRow(['Quarter type', 'Colony', 'Quarter no.', 'Station', 'Status', 'Vacant since', 'Occupant']));
  for (const r of rows) {
    ws.addRow([quarterTypeLabel(r.quarter_type), r.colony_name ?? '', r.quarter_number, r.station ?? '', r.status, r.status === 'vacant' && r.vacant_since ? String(r.vacant_since).slice(0, 10) : '', r.occupant_name ?? '']);
  }
  [14, 28, 14, 12, 16, 14, 26].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  return wb.xlsx.writeBuffer();
}

/**
 * The list for the DAHC meeting: every request waiting for a decision, one sheet per kind of request (a block per quarter type, in the order of the line),
 * the gazetted employees' line, and the vacant quarters. lines = [{ request, label, blocks: [{ type, entries: [{...queue entry, held}] }] }].
 */
export async function dahcWorkbook({ lines, officers, vacant }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RQMS';
  wb.created = new Date();
  const summary = wb.addWorksheet('Summary');
  summary.addRow(['List for the DAHC meeting']).font = { bold: true, size: 14 };
  summary.addRow([`Requests verified by the clerk and waiting for the decision | Exported: ${exportedAt()}`]).font = { italic: true, color: { argb: 'FF666666' } };
  summary.addRow([]);
  header(summary.addRow(['Kind of request', 'Quarter type', 'Waiting', 'Vacant quarters of that type']));
  for (const line of lines) {
    for (const b of line.blocks) summary.addRow([REQUEST_CATEGORY_LABELS[line.request], quarterTypeLabel(b.type), b.entries.length, vacant.by_type[b.type] ?? 0]);
    summary.addRow([REQUEST_CATEGORY_LABELS[line.request], 'All types', line.blocks.reduce((n, b) => n + b.entries.length, 0), '']).font = { bold: true };
  }
  summary.addRow(['Gazetted employees', 'All types', officers.length, '']).font = { bold: true };
  [28, 18, 10, 26].forEach((w, i) => { summary.getColumn(i + 1).width = w; });

  for (const line of lines) {
    const ws = wb.addWorksheet(REQUEST_CATEGORY_LABELS[line.request]);
    ws.addRow([`${REQUEST_CATEGORY_LABELS[line.request]} requests - in the order of the line (priority score, then date)`]).font = { bold: true, size: 13 };
    ws.addRow([`Exported: ${exportedAt()}`]).font = { italic: true, color: { argb: 'FF666666' } };
    ws.addRow([]);
    header(ws.addRow(['Quarter type', 'Rank', 'Name', 'HRMS ID', 'Employee ID', 'Designation', 'Department', 'Station', 'Social category', 'Service type', 'Grade pay', 'Priority score',
      'Colony choice 1', 'Colony choice 2', 'Colony choice 3', 'Colony choice 4', 'Colony choice 5', 'Date of priority', 'Application number', 'Priority number',
      'Lives now in', 'Reason']));
    for (const b of line.blocks) {
      for (const e of b.entries) {
        const a = e.application;
        const choice = (n) => a.colony_preferences?.find((p) => p.priority === n)?.colony_name ?? '';
        ws.addRow([quarterTypeLabel(b.type), e.rank, a.employee_name ?? '', a.hrms_id ?? '', a.employee_id ?? '', a.designation ?? '', a.department ?? '', a.railway_station ?? '',
          CATEGORIES[a.category] ?? a.category ?? '', SERVICE_TYPES[a.service_type] ?? a.service_type ?? '', a.grade_pay ?? '', e.priority_score,
          choice(1), choice(2), choice(3), choice(4), choice(5), String(e.waiting_since ?? '').slice(0, 10), a.reference_no, a.priority_number ?? a.reference_no,
          e.held ? `${e.held.quarter_number ?? ''}${e.held.colony_name ? `, ${e.held.colony_name}` : ''} (${quarterTypeLabel(e.held.quarter_type)})` : '', a.special_grounds ?? '']);
      }
    }
    [13, 7, 26, 11, 13, 24, 24, 14, 20, 20, 10, 10, 22, 22, 22, 22, 22, 14, 24, 30, 30, 40].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    ws.views = [{ state: 'frozen', ySplit: 4 }];
  }

  const og = wb.addWorksheet('Gazetted employees');
  og.addRow(['Gazetted employees - in the order they applied']).font = { bold: true, size: 13 };
  og.addRow([]);
  header(og.addRow(['No.', 'Name', 'HRMS ID', 'Quarter type', 'Application number', 'Priority number', 'Date applied', 'Colony choice 1', 'Colony choice 2', 'Colony choice 3']));
  for (const e of officers) {
    const a = e.application;
    const choice = (n) => a.colony_preferences?.find((p) => p.priority === n)?.colony_name ?? '';
    og.addRow([e.rank, a.officer_name ?? '', a.hrms_id ?? '', quarterTypeLabel(e.quarter_type), a.reference_no, a.priority_number ?? a.reference_no, String(e.waiting_since ?? '').slice(0, 10), choice(1), choice(2), choice(3)]);
  }
  [6, 26, 11, 13, 24, 30, 13, 22, 22, 22].forEach((w, i) => { og.getColumn(i + 1).width = w; });

  const vs = wb.addWorksheet('Vacant quarters');
  vs.addRow(['Vacant quarters by type and colony']).font = { bold: true, size: 13 };
  vs.addRow([]);
  header(vs.addRow(['Quarter type', 'Colony', 'Vacant quarters']));
  for (const r of vacant.by_colony) vs.addRow([quarterTypeLabel(r.quarter_type), r.colony_name, r.vacant]);
  vs.addRow(['Total', '', vacant.total]).font = { bold: true };
  [14, 30, 16].forEach((w, i) => { vs.getColumn(i + 1).width = w; });
  return wb.xlsx.writeBuffer();
}

/** An .xlsx of what waits at the desks (the pendency page), the requests older than the limit marked. */
export async function pendencyWorkbook(items, summary, label, overdueDays) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RQMS';
  const sm = wb.addWorksheet('Summary');
  sm.addRow(['Pendency at the desks']).font = { bold: true, size: 14 };
  sm.addRow([`Exported: ${exportedAt()} | Highlighted: waiting ${overdueDays} days or more`]).font = { italic: true, color: { argb: 'FF666666' } };
  sm.addRow([]);
  header(sm.addRow(['Desk', 'Waiting', `Waiting ${overdueDays}+ days`, 'Oldest (days)']));
  for (const d of summary) sm.addRow([d.label, d.waiting, d.overdue, d.oldest_days]);
  [28, 10, 18, 14].forEach((w, i) => { sm.getColumn(i + 1).width = w; });

  const ws = wb.addWorksheet('Pending requests');
  ws.addRow([`Pending requests - ${label}`]).font = { bold: true, size: 13 };
  ws.addRow([`Rows: ${items.length} | Highlighted: waiting ${overdueDays} days or more | Exported: ${exportedAt()}`]).font = { italic: true, color: { argb: 'FF666666' } };
  ws.addRow([]);
  header(ws.addRow(['Desk', 'Kind', 'Reference', 'Employee', 'Employee ID', 'Details', 'Step', 'Waiting since', 'Days waiting']));
  for (const i of items) {
    const row = ws.addRow([i.desk_label, i.kind, i.ref, i.employee_name ?? '', i.employee_id ?? '', i.detail ?? '', i.step ?? '', i.since, i.age_days]);
    if (i.overdue) row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE2E2' } }; c.font = { color: { argb: 'FF9B1C1C' }, bold: true }; });
  }
  [24, 16, 22, 26, 14, 36, 36, 14, 12].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  return wb.xlsx.writeBuffer();
}

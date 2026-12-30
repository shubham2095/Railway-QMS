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

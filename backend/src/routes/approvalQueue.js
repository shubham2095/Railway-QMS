import { Router } from 'express';
import { z } from 'zod';
import { scalar } from '../db.js';
import { QUARTER_TYPES, REQUEST_CATEGORIES, REQUEST_CATEGORY_LABELS } from '../domain.js';
import { requirePermission } from '../middleware/auth.js';
import { approveBatch } from '../services/applications.js';
import * as waitingList from '../services/waitingList.js';
import { dahcWorkbook, parseQueueFilters, queueWorkbook, sendWorkbook } from '../services/queueExport.js';
import { heldQuarter } from '../services/applications.js';
import { vacantSummary } from '../services/vacantList.js';
import { find } from '../db.js';
import { optStr, validate } from '../utils/http.js';

const router = Router();
router.use(requirePermission('application.decide'));

// GET /api/approval-queue?type=I
// The line of applications the clerk has verified, ranked by priority, for the Super Admin to approve in bulk.
router.get('/', async (req, res) => {
  // the officers' line: their own applications, in the order they applied
  if (String(req.query.list) === 'officers') {
    const entries = await waitingList.officerQueue();
    const vacant = {};
    for (const t of new Set(entries.map((e) => e.quarter_type))) vacant[t] = Number(await scalar("SELECT COUNT(*) FROM quarters WHERE quarter_type = ? AND status = 'vacant'", [t]));
    res.json({ list: 'officers', entries, vacant_by_type: vacant, officers_pending: entries.length });
    return;
  }
  const filters = parseQueueFilters(req.query);
  const summaryAll = await waitingList.summary();
  const summary = summaryAll.filter((r) => r.request_category === filters.request); // one line per kind of request
  const byType = Object.fromEntries(summary.map((r) => [r.quarter_type, r]));
  const type = QUARTER_TYPES.includes(String(req.query.type))
    ? String(req.query.type)
    : (summary.find((r) => Number(r.pending) > 0)?.quarter_type ?? QUARTER_TYPES[0]);

  const entries = await waitingList.queue(type, filters);
  const vacant = await scalar("SELECT COUNT(*) FROM quarters WHERE quarter_type = ? AND status = 'vacant'", [type]);
  res.json({
    type,
    request: filters.request,
    categories: REQUEST_CATEGORIES.map((c) => ({ request_category: c, label: REQUEST_CATEGORY_LABELS[c], pending: summaryAll.filter((r) => r.request_category === c).reduce((n, r) => n + Number(r.pending), 0) })),
    types: QUARTER_TYPES.map((t) => ({ type: t, pending: Number(byType[t]?.pending ?? 0) })),
    entries,
    officers_pending: await waitingList.officerCount(),
    filters,
    total_in_line: Number(byType[type]?.pending ?? 0), // without the filters
    vacant_quarters: Number(vacant),
  });
});

// GET /api/approval-queue/export?type=I&service_type=&category=  - the same (filtered) line as an Excel file
/** Everything waiting for a decision, by kind of request and quarter type: the list for the DAHC meeting. */
async function dahcData() {
  const lines = [];
  for (const request of REQUEST_CATEGORIES) {
    const blocks = [];
    for (const type of QUARTER_TYPES) {
      const entries = await waitingList.queue(type, { request });
      if (!entries.length) continue;
      if (['change', 'alternate'].includes(request)) {
        for (const e of entries) {
          const app = await find('quarter_applications', e.application.id);
          const profile = app ? await find('employee_profiles', app.employee_profile_id) : null;
          e.held = profile ? await heldQuarter(profile) : null;
        }
      }
      blocks.push({ type, entries });
    }
    lines.push({ request, label: REQUEST_CATEGORY_LABELS[request], blocks });
  }
  return { lines, officers: await waitingList.officerQueue(), vacant: await vacantSummary() };
}

// GET /api/approval-queue/dahc-list - the counts of the list for the DAHC meeting (the Excel has the names)
router.get('/dahc-list', async (_req, res) => {
  const { lines, officers, vacant } = await dahcData();
  res.json({
    requests: lines.map((l) => ({ request_category: l.request, label: l.label, waiting: l.blocks.reduce((n, b) => n + b.entries.length, 0), by_type: l.blocks.map((b) => ({ quarter_type: b.type, waiting: b.entries.length, vacant: vacant.by_type[b.type] ?? 0 })) })),
    gazetted: officers.length,
    vacant_total: vacant.total,
  });
});

// GET /api/approval-queue/dahc-list/export - the same list as an Excel file (a sheet per kind of request, the gazetted line and the vacant quarters)
router.get('/dahc-list/export', async (_req, res) => {
  const data = await dahcData();
  sendWorkbook(res, await dahcWorkbook(data), 'dahc-meeting-list.xlsx');
});

router.get('/export', async (req, res) => {
  const type = QUARTER_TYPES.includes(String(req.query.type)) ? String(req.query.type) : QUARTER_TYPES[0];
  const filters = parseQueueFilters(req.query);
  const entries = await waitingList.queue(type, filters);
  sendWorkbook(res, await queueWorkbook(entries, { type, filters }), `approval-queue-type-${type}.xlsx`);
});

// POST /api/approval-queue/approve   { application_ids: [..], remarks? }
router.post('/approve', async (req, res) => {
  const data = validate(
    z.object({
      application_ids: z.array(z.coerce.number().int().positive()).min(1, 'Select at least one applicant.').max(1000),
      remarks: optStr('remarks', 1000),
    }),
    req.body,
  );
  const ids = [...new Set(data.application_ids)];
  const { allotted, skipped } = await approveBatch(ids, req.user, data.remarks ?? null);
  const n = allotted.length;
  res.json({
    approved: n,
    skipped: skipped.length,
    allotments: allotted.map((a) => ({
      application_id: a.application.id, allotment_id: a.allotment.id, allotment_order_no: a.allotment.allotment_order_no,
      quarter_id: a.quarter.id, quarter_number: a.quarter.quarter_number, colony_name: a.quarter.colony_name, choice_no: a.choice_no,
      employee_name: a.employee_name,
    })),
    message: `${n} application${n === 1 ? '' : 's'} approved and allotted a quarter.`
      + `${skipped.length ? ` ${skipped.length} could not be allotted (no vacant quarter in any of their chosen colonies) and stay in the line.` : ''}`,
  });
});

export default router;

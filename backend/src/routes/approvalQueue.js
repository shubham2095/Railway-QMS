import { Router } from 'express';
import { z } from 'zod';
import { scalar } from '../db.js';
import { QUARTER_TYPES } from '../domain.js';
import { requirePermission } from '../middleware/auth.js';
import { approveBatch } from '../services/applications.js';
import * as waitingList from '../services/waitingList.js';
import { parseQueueFilters, queueWorkbook, sendWorkbook } from '../services/queueExport.js';
import { optStr, validate } from '../utils/http.js';

const router = Router();
router.use(requirePermission('application.decide'));

// GET /api/approval-queue?type=I
// The line of applications the clerk has verified, ranked by priority, for the admin to approve in bulk.
router.get('/', async (req, res) => {
  const summary = await waitingList.summary();
  const byType = Object.fromEntries(summary.map((r) => [r.quarter_type, r]));
  const type = QUARTER_TYPES.includes(String(req.query.type))
    ? String(req.query.type)
    : (summary.find((r) => Number(r.pending) > 0)?.quarter_type ?? QUARTER_TYPES[0]);

  const filters = parseQueueFilters(req.query);
  const entries = await waitingList.queue(type, 'pending', filters);
  const vacant = await scalar("SELECT COUNT(*) FROM quarters WHERE quarter_type = ? AND status = 'vacant'", [type]);
  res.json({
    type,
    types: QUARTER_TYPES.map((t) => ({ type: t, pending: Number(byType[t]?.pending ?? 0), approved: Number(byType[t]?.approved ?? 0) })),
    entries,
    filters,
    total_in_line: Number(byType[type]?.pending ?? 0), // without the filters
    vacant_quarters: Number(vacant),
    approved_waiting: Number(byType[type]?.approved ?? 0),
  });
});

// GET /api/approval-queue/export?type=I&service_type=&category=  - the same (filtered) line as an Excel file
router.get('/export', async (req, res) => {
  const type = QUARTER_TYPES.includes(String(req.query.type)) ? String(req.query.type) : QUARTER_TYPES[0];
  const filters = parseQueueFilters(req.query);
  const entries = await waitingList.queue(type, 'pending', filters);
  sendWorkbook(res, await queueWorkbook(entries, { type, stage: 'pending', filters }), `approval-queue-type-${type}.xlsx`);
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
  const other = allotted.filter((a) => !a.in_choice).length;
  res.json({
    approved: n,
    skipped: skipped.length,
    allotments: allotted.map((a) => ({
      application_id: a.application.id, allotment_id: a.allotment.id, allotment_order_no: a.allotment.allotment_order_no,
      quarter_id: a.quarter.id, quarter_number: a.quarter.quarter_number, colony_name: a.quarter.colony_name, in_choice: a.in_choice,
      employee_name: a.employee_name,
    })),
    message: `${n} application${n === 1 ? '' : 's'} approved and allotted a quarter${other ? ` (${other} in a colony other than their choices)` : ''}.`
      + `${skipped.length ? ` ${skipped.length} could not be allotted (no vacant quarter) and stay in the line.` : ''}`,
  });
});

export default router;

import { Router } from 'express';
import { z } from 'zod';
import { find, insert, isDuplicateKey, query, update } from '../db.js';
import { QUARTER_STATUSES, QUARTER_TYPES } from '../domain.js';
import { requirePermission, requireRole } from '../middleware/auth.js';
import { audit, subject } from '../services/audit.js';
import { DomainError, HttpError, idParam, optStr, reqEnum, reqStr, validate } from '../utils/http.js';
import { like, paginate } from '../utils/paginate.js';
import { quarterTypeLabel } from '../domain.js';
import { quartersWorkbook, sendWorkbook } from '../services/queueExport.js';
import { vacantSummary } from '../services/vacantList.js';

const router = Router();
const staff = requireRole('quarter_clerk', 'sse_estate', 'super_admin');

const schema = z.object({
  quarter_number: reqStr('quarter number', 50),
  quarter_type: reqEnum('quarter type', QUARTER_TYPES),
  colony_name: optStr('colony name'),
  address: optStr('address', 500),
  railway_zone: optStr('railway zone', 100),
  division: optStr('division', 100),
  station: optStr('station', 100),
  block: optStr('block', 50),
  floor: optStr('floor', 50),
  status: reqEnum('status', QUARTER_STATUSES),
});

const fields = (d) => ({
  quarter_number: d.quarter_number,
  quarter_type: d.quarter_type,
  colony_name: d.colony_name ?? null,
  address: d.address ?? null,
  railway_zone: d.railway_zone ?? null,
  division: d.division ?? null,
  station: d.station ?? null,
  block: d.block ?? null,
  floor: d.floor ?? null,
  status: d.status,
});

const duplicate = () =>
  new DomainError('A quarter with this number already exists in the same colony and station.', 'quarter_number');

/** The filters of the Quarter Master (type, status, station, colony, number), shared by the list and its Excel export. */
function quarterFilters(query) {
  const where = [];
  const params = [];
  if (query.type) { where.push('q.quarter_type = ?'); params.push(String(query.type)); }
  if (query.status) { where.push('q.status = ?'); params.push(String(query.status)); }
  if (query.station) { where.push('q.station LIKE ?'); params.push(like(query.station)); }
  if (query.colony) { where.push('q.colony_name = ?'); params.push(String(query.colony)); }
  if (query.q) { where.push('q.quarter_number LIKE ?'); params.push(like(query.q)); }
  return { where, params };
}

// the day a quarter was last given up (a vacated allotment); empty for a quarter that was never allotted
const VACANT_SINCE = '(SELECT MAX(al.vacated_on) FROM allotments al WHERE al.quarter_id = q.id)';

// GET /api/quarters
router.get('/', staff, async (req, res) => {
  const { where, params } = quarterFilters(req.query);
  const result = await paginate(req, {
    perPage: 15,
    select: `q.*, u.name AS occupant_name, ${VACANT_SINCE} AS vacant_since`,
    from: `quarters q
           LEFT JOIN employee_profiles p ON p.id = q.current_occupant_id
           LEFT JOIN users u ON u.id = p.user_id`,
    where,
    params,
    orderBy: 'q.station, q.colony_name, q.quarter_number',
  });
  res.json({ ...result, types: QUARTER_TYPES, statuses: QUARTER_STATUSES });
});

// GET /api/quarters/vacant-summary - how many vacant quarters there are, by type and colony (the vacant list is always available)
router.get('/vacant-summary', staff, async (_req, res) => {
  const v = await vacantSummary();
  res.json({ total: v.total, by_type: v.types, by_colony: v.by_colony });
});

// GET /api/quarters/export?type=&status=&station=&colony=&q= - the same (filtered) quarters as an Excel file
router.get('/export', staff, async (req, res) => {
  const { where, params } = quarterFilters(req.query);
  const rows = await query(
    `SELECT q.*, u.name AS occupant_name, ${VACANT_SINCE} AS vacant_since
       FROM quarters q LEFT JOIN employee_profiles p ON p.id = q.current_occupant_id LEFT JOIN users u ON u.id = p.user_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY q.quarter_type, q.colony_name, q.quarter_number LIMIT 20000`,
    params,
  );
  const label = [req.query.status && `status ${req.query.status}`, req.query.type && quarterTypeLabel(String(req.query.type)), req.query.colony && String(req.query.colony)].filter(Boolean).join(', ') || 'all quarters';
  sendWorkbook(res, await quartersWorkbook(rows, label), `quarters${req.query.status === 'vacant' ? '-vacant-list' : ''}.xlsx`);
});

// POST /api/quarters
router.post('/', requirePermission('quarter.manage'), async (req, res) => {
  const data = validate(schema, req.body);
  let id;
  try {
    id = await insert('quarters', fields(data));
  } catch (err) {
    if (isDuplicateKey(err)) throw duplicate();
    throw err;
  }
  await audit('quarter.create', subject('quarter', id), `Quarter ${data.quarter_number} created`);
  res.status(201).json({ id, message: 'Quarter created.' });
});

// GET /api/quarters/:id
router.get('/:id', staff, async (req, res) => {
  const quarter = await find('quarters', idParam(req.params.id));
  if (!quarter) throw new HttpError(404, 'Not found.');

  const occupant = quarter.current_occupant_id
    ? (await query('SELECT u.name FROM employee_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?', [quarter.current_occupant_id]))[0]
    : null;

  const occupancies = await query(
    `SELECT o.id, o.start_date, o.end_date, o.is_current, u.name AS employee_name
       FROM occupancies o JOIN employee_profiles p ON p.id = o.employee_profile_id JOIN users u ON u.id = p.user_id
      WHERE o.quarter_id = ? ORDER BY o.start_date DESC, o.id DESC`,
    [quarter.id],
  );
  const allotments = await query(
    `SELECT al.id, al.allotment_order_no, al.status, al.offered_at, u.name AS employee_name
       FROM allotments al JOIN employee_profiles p ON p.id = al.employee_profile_id JOIN users u ON u.id = p.user_id
      WHERE al.quarter_id = ? ORDER BY al.offered_at DESC, al.id DESC`,
    [quarter.id],
  );

  res.json({
    quarter: { ...quarter, occupant_name: occupant?.name ?? null },
    occupancies: occupancies.map((o) => ({ ...o, is_current: !!o.is_current })),
    allotments,
  });
});

// PUT /api/quarters/:id
router.put('/:id', requirePermission('quarter.manage'), async (req, res) => {
  const quarter = await find('quarters', idParam(req.params.id));
  if (!quarter) throw new HttpError(404, 'Not found.');
  const data = validate(schema, req.body);
  try {
    await update('quarters', quarter.id, fields(data));
  } catch (err) {
    if (isDuplicateKey(err)) throw duplicate();
    throw err;
  }
  await audit('quarter.update', subject('quarter', quarter.id), `Quarter ${data.quarter_number} updated`);
  res.json({ message: 'Quarter updated.' });
});

export default router;

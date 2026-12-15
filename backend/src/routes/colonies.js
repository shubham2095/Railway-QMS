import { Router } from 'express';
import { query } from '../db.js';
import { isOfferedColony } from '../domain.js';
import { like } from '../utils/paginate.js';

const router = Router();

// GET /api/colonies?type=III&station=delhi
// Colony names from the quarter master, offered to employees as choices on the application form.
// Only names and simple counts are exposed (no occupant or allotment details).
router.get('/', async (req, res) => {
  const where = ["colony_name IS NOT NULL", "colony_name <> ''"];
  const params = [];
  // the application form (?choices=1) offers every colony of the quarter master, whatever the quarter type
  const forChoices = ['1', 'true'].includes(String(req.query.choices));
  if (req.query.type && !forChoices) { where.push('quarter_type = ?'); params.push(String(req.query.type)); }
  const run = (extra = [], extraParams = []) =>
    query(
      `SELECT colony_name, COUNT(*) AS quarters, SUM(status = 'vacant') AS vacant
         FROM quarters WHERE ${[...where, ...extra].join(' AND ')}
        GROUP BY colony_name ORDER BY colony_name`,
      [...params, ...extraParams],
    );
  // The employee's station is free text ("delhi", "New Delhi", ...): match it against the quarter's station or division.
  const station = String(req.query.station ?? '').trim();
  let rows = station ? await run(['(station LIKE ? OR division LIKE ?)'], [like(station), like(station)]) : await run();
  let stationMatched = true;
  if (station && rows.length === 0) { rows = await run(); stationMatched = false; } // nothing for that text: offer every colony of the type
  // the application form (?choices=1) does not offer every colony; the profile's residence list does
  if (forChoices) rows = rows.filter((r) => isOfferedColony(r.colony_name));
  res.json({
    data: rows.map((r) => ({ colony_name: r.colony_name, quarters: Number(r.quarters), vacant: Number(r.vacant) })),
    station_matched: stationMatched,
  });
});

// GET /api/colonies/quarters?type=III&colony=Railway%20Colony%20A
// The quarter numbers of one colony (of one type) in the quarter master: the drop-down of the profile's Govt. Quarter address.
router.get('/quarters', async (req, res) => {
  const type = String(req.query.type ?? '').trim();
  const colony = String(req.query.colony ?? '').trim();
  if (!type || !colony) return res.json({ data: [] });
  const rows = await query('SELECT DISTINCT quarter_number FROM quarters WHERE quarter_type = ? AND colony_name = ? AND quarter_number IS NOT NULL AND quarter_number <> \'\'', [type, colony]);
  const numbers = rows.map((r) => String(r.quarter_number)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  res.json({ data: numbers });
});

export default router;

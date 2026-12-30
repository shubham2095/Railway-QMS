import { Router } from 'express';
import { requireRole } from '../middleware/auth.js';
import { pendencyWorkbook, sendWorkbook } from '../services/queueExport.js';
import { DESKS, OVERDUE_DAYS, deskSummary, filterItems, pendingItems } from '../services/pendency.js';

const router = Router();
// the Sr. DEN (Super Admin) watches every desk
router.use(requireRole('super_admin'));

const filters = (q) => ({ desk: Object.hasOwn(DESKS, String(q.desk)) ? String(q.desk) : '', overdue: q.overdue === '1' || q.overdue === 'true' });

// GET /api/pendency?desk=&overdue=1 - what waits at each desk, the oldest first
router.get('/', async (req, res) => {
  const all = await pendingItems();
  const f = filters(req.query);
  res.json({ overdue_days: OVERDUE_DAYS, desks: deskSummary(all), total: all.length, overdue_total: all.filter((i) => i.overdue).length, filters: f, items: filterItems(all, f) });
});

// GET /api/pendency/export?desk=&overdue=1 - the same as an Excel file
router.get('/export', async (req, res) => {
  const all = await pendingItems();
  const f = filters(req.query);
  const label = [f.desk ? DESKS[f.desk] : 'all desks', f.overdue ? `waiting ${OVERDUE_DAYS}+ days` : null].filter(Boolean).join(', ');
  sendWorkbook(res, await pendencyWorkbook(filterItems(all, f), deskSummary(all), label, OVERDUE_DAYS), `pendency${f.desk ? `-${f.desk}` : ''}${f.overdue ? '-overdue' : ''}.xlsx`);
});

export default router;

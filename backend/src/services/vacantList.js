import { query } from '../db.js';
import { QUARTER_TYPES } from '../domain.js';

/** How many quarters are vacant, by type and by colony. The vacant list is always available to the staff. */
export async function vacantSummary() {
  const rows = await query("SELECT quarter_type, COALESCE(NULLIF(colony_name, ''), '(no colony)') AS colony_name, COUNT(*) AS vacant FROM quarters WHERE status = 'vacant' GROUP BY quarter_type, colony_name ORDER BY quarter_type, colony_name");
  const counts = {};
  for (const r of rows) counts[r.quarter_type] = (counts[r.quarter_type] ?? 0) + Number(r.vacant);
  return {
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    by_type: counts,
    types: QUARTER_TYPES.map((t) => ({ quarter_type: t, vacant: counts[t] ?? 0 })),
    by_colony: rows.map((r) => ({ ...r, vacant: Number(r.vacant) })),
  };
}

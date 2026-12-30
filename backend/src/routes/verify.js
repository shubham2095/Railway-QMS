import { Router } from 'express';
import { first } from '../db.js';
import { parseJson } from '../utils/helpers.js';

const router = Router();

// GET /api/verify/possession/:code  - public: is this possession slip genuine? (only what is printed on the slip is shown)
router.get('/possession/:code', async (req, res) => {
  const code = String(req.params.code ?? '').trim().toUpperCase();
  const s = /^[A-Z0-9]{6,20}$/.test(code) ? await first("SELECT * FROM possession_slips WHERE verification_code = ? AND status = 'signed'", [code]) : null;
  if (!s) return res.json({ valid: false });
  const data = parseJson(s.data) ?? {};
  const q = data.quarter ?? {};
  const signer = parseJson(s.signer_snapshot) ?? {};
  res.json({
    valid: true,
    slip_no: s.slip_no, slip_date: s.slip_date, employee_name: data.employee?.name ?? null,
    quarter: { quarter_number: q.quarter_number, quarter_type: q.quarter_type, colony_name: q.colony_name },
    signed_by: signer.name ?? null, signed_designation: signer.designation ?? null, signed_at: s.signed_at,
  });
});

export default router;

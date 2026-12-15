import { Router } from 'express';
import { abortUnless } from '../utils/http.js';
import { like, paginate } from '../utils/paginate.js';

const router = Router();

// GET /api/rejections?stage=clerk|admin&q=...  - every rejected application: who rejected it, when and why.
// For the clerk's desk (and the admin / super admin); employees do not see it.
router.get('/', async (req, res) => {
  abortUnless(req.user.hasPermission('application.verify') || req.user.hasRole('admin', 'super_admin'));
  const where = ["a.status = 'rejected'"];
  const params = [];
  const stage = String(req.query.stage ?? '');
  if (stage === 'clerk') where.push('a.forwarded_by IS NULL');
  if (stage === 'admin') where.push('a.forwarded_by IS NOT NULL');
  const search = String(req.query.q ?? '').trim();
  if (search) {
    where.push('(a.reference_no LIKE ? OR applicant.name LIKE ? OR a.remarks LIKE ?)');
    params.push(like(search), like(search), like(search));
  }
  const result = await paginate(req, {
    perPage: 20,
    select: `a.id, a.reference_no, a.priority_number, a.preferred_quarter_type, a.applicant_kind, a.decided_at, a.remarks, a.applied_at,
             (a.forwarded_by IS NULL) AS at_clerk, d.name AS rejected_by, applicant.name AS applicant_name, p.hrms_id`,
    from: `quarter_applications a
             LEFT JOIN users d ON d.id = a.decided_by
             LEFT JOIN employee_profiles p ON p.id = a.employee_profile_id
             LEFT JOIN users applicant ON applicant.id = p.user_id`,
    where,
    params,
    orderBy: 'a.decided_at DESC, a.id DESC',
    map: ({ at_clerk, ...r }) => ({ ...r, stage: at_clerk ? 'clerk' : 'admin' }),
  });
  res.json(result);
});

export default router;

import { Router } from 'express';
import { first, query } from '../db.js';
import { requireOwnPermission } from '../middleware/auth.js';
import { audit, subject } from '../services/audit.js';
import { nowStr } from '../utils/dates.js';
import { HttpError } from '../utils/http.js';

const router = Router();
router.use(requireOwnPermission('possession.review'));

const MAX_BYTES = 200 * 1024;
const PNG = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;

// GET /api/signature  - the stored signature of the signed-in SSE/Estate
router.get('/', async (req, res) => {
  const row = await first('SELECT image, updated_at FROM user_signatures WHERE user_id = ?', [req.user.id]);
  res.json({ has_signature: !!row, image: row?.image ?? null, updated_at: row?.updated_at ?? null });
});

// PUT /api/signature   { image: "data:image/png;base64,..." }
router.put('/', async (req, res) => {
  const image = String(req.body?.image ?? '');
  const m = PNG.exec(image);
  if (!m) throw new HttpError(422, 'The signature must be a PNG image.', { image: ['The signature must be a PNG image.'] });
  const bytes = Buffer.from(m[1], 'base64');
  if (bytes.length > MAX_BYTES) throw new HttpError(422, 'The signature image is too big (200 KB at most).', { image: ['The signature image is too big (200 KB at most).'] });
  if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) throw new HttpError(422, 'The signature must be a PNG image.', { image: ['The signature must be a PNG image.'] });
  const now = nowStr();
  await query('INSERT INTO user_signatures (user_id, image, created_at, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE image = VALUES(image), updated_at = VALUES(updated_at)', [req.user.id, image, now, now]);
  await audit('signature.save', subject('user', req.user.id), 'Signature saved');
  res.json({ message: 'Signature saved.' });
});

// DELETE /api/signature
router.delete('/', async (req, res) => {
  await query('DELETE FROM user_signatures WHERE user_id = ?', [req.user.id]);
  res.json({ message: 'Signature removed.' });
});

export default router;

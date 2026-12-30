import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { config } from '../config/index.js';
import { find } from '../db.js';
import { HttpError, abortUnless, idParam } from '../utils/http.js';
import { first } from '../db.js';

const router = Router();

// GET /api/documents/:id  - download an uploaded document (Module 15); ?inline=1 opens it for viewing
router.get('/:id', async (req, res) => {
  const doc = await find('documents', idParam(req.params.id));
  if (!doc) throw new HttpError(404, 'Not found.');

  const user = req.user;
  let allowed = user.hasPermission('application.verify') || user.hasPermission('application.decide') || user.hasRole('super_admin');
  if (!allowed && doc.documentable_type === 'application') {
    const app = await first('SELECT employee_profile_id FROM quarter_applications WHERE id = ?', [doc.documentable_id]);
    allowed = app?.employee_profile_id === user.profile?.id;
  }
  if (!allowed && doc.documentable_type === 'possession') { // the allotment letter of a possession slip request: its owner and the staff
    const slip = await first('SELECT employee_profile_id FROM possession_slips WHERE id = ?', [doc.documentable_id]);
    allowed = slip?.employee_profile_id === user.profile?.id || user.hasRole('quarter_clerk', 'sse_estate');
  }
  if (!allowed && doc.documentable_type === 'profile') allowed = doc.documentable_id === user.profile?.id; // own category certificate
  abortUnless(allowed);

  const base = path.join(config.storageDir, 'application_documents');
  const full = path.resolve(config.storageDir, doc.path);
  if (!full.startsWith(base + path.sep)) throw new HttpError(404, 'Not found.');
  // The database row can outlive the file (e.g. a host that wipes the app folder on redeploy and STORAGE_DIR is inside it).
  if (!fs.existsSync(full)) {
    console.error(`[documents] file missing on disk for document ${doc.id}: ${full}`);
    throw new HttpError(404, 'This file is no longer on the server. Please ask the employee to upload it again.');
  }
  // ?inline=1: show it in the browser (the preview window) instead of downloading it
  if (['1', 'true'].includes(String(req.query.inline))) {
    const type = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' }[path.extname(doc.path).toLowerCase()];
    if (type) {
      res.type(type);
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.original_name)}`);
      return res.sendFile(full, (err) => { if (err && !res.headersSent) res.status(404).json({ message: 'File not found.' }); });
    }
  }
  res.download(full, doc.original_name, (err) => {
    if (err && !res.headersSent) res.status(404).json({ message: 'File not found.' });
  });
});

export default router;

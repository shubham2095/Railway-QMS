import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/index.js';
import { query, scalar, transaction } from '../db.js';
import { HttpError } from '../utils/http.js';

/**
 * Removes a user for good: login, profile, family members, applications (with their documents and colony choices),
 * allotments, certificates and notifications. `freeQuarters` (the demo-account clean-up) also hands the quarters the person holds
 * back to the pool; without it the removal is refused while the employee holds a quarter.
 */
export async function deleteUserAccount(user, profile, { freeQuarters = false } = {}) {
  if (profile) {
    const holding = await scalar(
      "SELECT COUNT(*) FROM allotments WHERE employee_profile_id = ? AND status IN ('offered', 'accepted', 'possession_taken')",
      [profile.id],
    );
    if (holding && !freeQuarters) {
      throw new HttpError(422, 'This employee has a quarter allotted. Complete the vacation first, then delete the account.');
    }
  }

  const files = [];
  await transaction(async () => {
    if (profile && freeQuarters) {
      await query("UPDATE quarters SET status = 'vacant', current_occupant_id = NULL WHERE current_occupant_id = ? OR id IN (SELECT quarter_id FROM allotments WHERE employee_profile_id = ? AND status IN ('offered', 'accepted', 'possession_taken'))", [profile.id, profile.id]);
    }
    if (profile) {
      const appIds = (await query('SELECT id FROM quarter_applications WHERE employee_profile_id = ?', [profile.id])).map((r) => r.id);
      const allotIds = (await query('SELECT id FROM allotments WHERE employee_profile_id = ?', [profile.id])).map((r) => r.id);
      files.push(...await query("SELECT path FROM documents WHERE documentable_type = 'profile' AND documentable_id = ?", [profile.id]));
      await query("DELETE FROM documents WHERE documentable_type = 'profile' AND documentable_id = ?", [profile.id]);
      if (appIds.length) {
        files.push(...await query("SELECT path FROM documents WHERE documentable_type = 'application' AND documentable_id IN (?)", [appIds]));
        await query("DELETE FROM documents WHERE documentable_type = 'application' AND documentable_id IN (?)", [appIds]);
      }
      if (allotIds.length) await query("DELETE FROM certificates WHERE certifiable_type = 'allotment' AND certifiable_id IN (?)", [allotIds]);
      const vacIds = (await query('SELECT id FROM vacation_requests WHERE employee_profile_id = ?', [profile.id])).map((r) => r.id);
      if (vacIds.length) await query("DELETE FROM certificates WHERE certifiable_type = 'vacation_request' AND certifiable_id IN (?)", [vacIds]);
    }
    await query('DELETE FROM notification_logs WHERE user_id = ?', [user.id]);
    await query('DELETE FROM users WHERE id = ?', [user.id]); // cascades to the profile, applications, allotments, ...
  });
  for (const f of files) await fs.rm(path.resolve(config.storageDir, f.path), { force: true }).catch(() => {});
}

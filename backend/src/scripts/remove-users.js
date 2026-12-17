import { first, pool, query } from '../db.js';
import { deleteUserAccount } from '../services/userDeletion.js';

// npm run db:remove-users -- --keep=super@gmail.com           -> only lists who would be removed
// npm run db:remove-users -- --keep=super@gmail.com --yes     -> removes everybody else for good
// --keep can be given several times. The kept accounts must exist, and at least one of them must be a super admin.
// Removing a user deletes their login, profile, applications, documents and notifications; quarters they hold go back to vacant.
const args = process.argv.slice(2);
const keep = args.filter((a) => a.startsWith('--keep=')).map((a) => a.slice(7).trim().toLowerCase()).filter(Boolean);
const confirmed = args.includes('--yes');

try {
  if (!keep.length) throw new Error('Usage: npm run db:remove-users -- --keep=<email> [--keep=<email> ...] [--yes]');
  const kept = await query('SELECT u.id, u.email FROM users u WHERE LOWER(u.email) IN (?)', [keep]);
  const missing = keep.filter((e) => !kept.some((k) => k.email.toLowerCase() === e));
  if (missing.length) throw new Error(`Not found, nothing was removed: ${missing.join(', ')}`);
  const supers = await query("SELECT ru.user_id FROM role_user ru JOIN roles r ON r.id = ru.role_id WHERE r.slug = 'super_admin' AND ru.user_id IN (?)", [kept.map((k) => k.id)]);
  if (!supers.length) throw new Error('None of the kept accounts is a super admin, nothing was removed.');

  const users = await query('SELECT u.id, u.name, u.email FROM users u WHERE u.id NOT IN (?) ORDER BY u.id', [kept.map((k) => k.id)]);
  console.log(`[users] keeping: ${kept.map((k) => k.email).join(', ')}`);
  if (!users.length) console.log('[users] Nobody else to remove.');
  for (const u of users) console.log(`[users] ${confirmed ? 'removing' : 'would remove'} ${u.email}  (${u.name})`);
  if (users.length && !confirmed) console.log(`[users] ${users.length} account(s). Nothing deleted. Run again with --yes to remove them.`);
  if (users.length && confirmed) {
    for (const u of users) {
      const profile = await first('SELECT * FROM employee_profiles WHERE user_id = ?', [u.id]);
      await deleteUserAccount(u, profile, { freeQuarters: true });
    }
    console.log(`[users] Removed ${users.length} account(s).`);
  }
} catch (err) {
  console.error('[users]', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

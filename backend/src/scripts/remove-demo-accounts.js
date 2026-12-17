import { first, pool, query } from '../db.js';
import { deleteUserAccount } from '../services/userDeletion.js';

// npm run db:remove-demo            -> only lists the demo accounts
// npm run db:remove-demo -- --yes   -> removes them for good (login, profile, applications, documents, ...)
// Demo accounts = every user whose e-mail ends with @rqms.test (the seeded ones and demo.employee@rqms.test).
const confirmed = process.argv.includes('--yes');
try {
  const users = await query("SELECT id, name, email FROM users WHERE email LIKE '%@rqms.test' ORDER BY id");
  if (!users.length) {
    console.log('[demo] No demo accounts (@rqms.test) found.');
  } else {
    for (const u of users) console.log(`[demo] ${confirmed ? 'removing' : 'found   '} ${u.email}  (${u.name})`);
    if (!confirmed) {
      console.log(`[demo] ${users.length} account(s). Nothing deleted. Run again with --yes to remove them.`);
    } else {
      for (const u of users) {
        const profile = await first('SELECT * FROM employee_profiles WHERE user_id = ?', [u.id]);
        await deleteUserAccount(u, profile, { freeQuarters: true });
      }
      console.log(`[demo] Removed ${users.length} demo account(s).`);
    }
  }
} catch (err) {
  console.error('[demo]', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

/*
  Built-in main account (VPAA).

  The IT Administrator role was removed (adviser's notes, Nov 2026): its
  work moved to the Dean, Department Chair and VPAA.
  On every server start this
  - turns every old IT Administrator account into a VPAA account, so
    nobody loses access, and
  - makes sure the main account named by these environment variables
    exists (the variable names are kept so Render needs no change):

    DEFAULT_IT_EMAIL     its email/username (a real inbox — sign-in codes go there)
    DEFAULT_IT_PASSWORD  its password the first time it is created
    DEFAULT_IT_NAME      optional display name (default "VPAA")

  Set them in Render → Environment (never commit them). Behaviour:
  - Account missing      → created as VPAA with that password.
  - Account already there → made VPAA if it wasn't; its password is NOT
    touched (change it from Profile), so a later restart never undoes a
    password change.
  - It is marked isDefaultAdmin: no one else can delete it, demote it, or
    reset its password.
  With the variables unset nothing happens (local dev keeps the first-run
  setup page on an empty database).
*/
const auth = require('./auth');
const passwordPolicy = require('./password-policy');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAIN_ROLE = 'vpaa';

// Old 'it' accounts → 'vpaa'. Returns how many were moved.
function migrateItAccounts(db, store) {
  let moved = 0;
  (db.users || []).forEach((u) => {
    if (u.role !== 'it') return;
    u.role = MAIN_ROLE;
    delete u.departmentId;
    delete u.programId;
    moved += 1;
    if (!db.auditLogs) db.auditLogs = [];
    db.auditLogs.unshift({
      id: store.nextId('log'),
      at: store.nowIso(),
      actor: u.id,
      action: 'user-update',
      portfolioId: null,
      detail: `${u.username}: IT Administrator role removed — account is now VPAA`
    });
  });
  return moved;
}

function applyDefaultItAdmin(db, env, store) {
  const email = String(env.DEFAULT_IT_EMAIL || '').trim().toLowerCase();
  const password = String(env.DEFAULT_IT_PASSWORD || '');
  const name = String(env.DEFAULT_IT_NAME || '').trim() || 'VPAA';
  if (!db.users) db.users = [];
  const moved = migrateItAccounts(db, store);
  const movedNote = moved ? `; moved ${moved} IT Administrator account(s) to VPAA` : '';
  if (!email) return { changed: moved > 0, note: `DEFAULT_IT_EMAIL not set — main account skipped${movedNote}` };
  if (!EMAIL_RE.test(email)) return { changed: moved > 0, note: `DEFAULT_IT_EMAIL is not a valid email — main account skipped${movedNote}` };

  let changed = moved > 0;
  const matches = (u) => String(u.username || '').toLowerCase() === email || String(u.email || '').toLowerCase() === email;

  // Only one account carries the flag (in case DEFAULT_IT_EMAIL changed).
  db.users.forEach((u) => {
    if (u.isDefaultAdmin && !matches(u)) { delete u.isDefaultAdmin; changed = true; }
  });

  const existing = db.users.find(matches);
  if (existing) {
    if (existing.role !== MAIN_ROLE) { existing.role = MAIN_ROLE; delete existing.departmentId; delete existing.programId; changed = true; }
    if (!existing.isDefaultAdmin) { existing.isDefaultAdmin = true; changed = true; }
    if (!existing.email) { existing.email = email; changed = true; }
    return { changed, note: (changed ? `updated main account ${email}` : 'main account already set up') + movedNote };
  }

  if (!passwordPolicy.isStrong(password)) {
    return { changed, note: 'DEFAULT_IT_PASSWORD missing or too weak (needs 8+ characters with uppercase, lowercase, number and special character) — account not created' };
  }
  const user = {
    id: store.nextId('u'),
    name,
    username: email,
    email,
    role: MAIN_ROLE,
    isDefaultAdmin: true,
    createdVia: 'default',
    passwordHash: auth.hashPassword(password)
  };
  db.users.push(user);
  if (!db.auditLogs) db.auditLogs = [];
  db.auditLogs.unshift({
    id: store.nextId('log'),
    at: store.nowIso(),
    actor: user.id,
    action: 'user-create',
    portfolioId: null,
    detail: `Created main (VPAA) account ${email}`
  });
  return { changed: true, note: `created main (VPAA) account ${email}${movedNote}` };
}

async function ensureDefaultItAdmin(store, env) {
  env = env || process.env;
  try {
    const db = await store.readDb();
    const { changed, note } = applyDefaultItAdmin(db, env, store);
    if (changed) await store.writeDb(db);
    console.log(`[seed-admin] ${note}`);
    if ((db.users || []).length && !(db.users || []).some((u) => u.role === MAIN_ROLE)) {
      console.warn('[seed-admin] WARNING: there is no VPAA account. Set DEFAULT_IT_EMAIL and DEFAULT_IT_PASSWORD.');
    }
  } catch (err) {
    // Never block the server from starting because of this.
    console.error('[seed-admin] failed:', err && err.message ? err.message : err);
  }
}

module.exports = { ensureDefaultItAdmin, applyDefaultItAdmin, migrateItAccounts };

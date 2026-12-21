// Every staff PIN check after sign-in goes through checkStaffPin: sign-in, the change-PIN screen,
// PIN re-entry before a decision and the QC v2 PIN prompt. It is the counted check from auth.mjs
// (one lockout for all of them) plus a record of each wrong PIN and each lock in the existing audit
// table (erp_audit_events), and a notice to every admin when an account locks. No new table or column.
// The PIN typed is never written anywhere. See SECURITY.md 3.1 and 3.9.
import { HARD_LOCKED, checkPin, validPin } from './auth.mjs';
import { audit, fail, one } from './erp-utils.mjs';
import { notifyRole } from './notify.mjs';

// Wrong PINs are not anyone's action: the audit row names the system as actor and the account as record.
const CHECKER = 'system:pin-check';

/** checkPin with the record of a wrong PIN and of a lock. user needs id, workspace_id, name, pin_salt and pin_hash. */
export async function checkStaffPin(db, user, pin, now, where, hint = {}) {
  const check = await checkPin(db, user, pin, now);
  // A refusal while already locked checks no PIN, so it is not a wrong PIN and is not written (attempts is null).
  if (!check.ok && check.attempts) {
    const system = { workspace_id: user.workspace_id, user_id: CHECKER, role: 'system' };
    // hint: the coarse device (phone or computer, browser family; security-events.mjs) where the route has the request.
    const detail = { name: user.name, where, attempts: check.attempts, ...(hint.device ? { device: hint.device, browser: hint.browser } : {}) };
    try {
      await db.batch([
        audit(db, system, 'user.pin_failed', user.id, detail, 'staff', { objectType: 'user' }),
        // This wrong PIN set the lock (the count only moves while the account is not locked).
        ...(check.locked ? [
          audit(db, system, 'user.locked', user.id, { ...detail, ...(check.lockedUntil >= HARD_LOCKED ? { untilReset: true } : { minutes: Math.ceil((check.lockedUntil - now) / 60000) }) }, 'staff', { objectType: 'user' }),
          notifyRole(db, user.workspace_id, 'admin', 'user.locked', 'user', user.id, user.name),
        ] : []),
      ]);
    } catch (error) { console.error('Could not record a wrong PIN:', error instanceof Error ? error.message : 'unknown'); }
  }
  return check;
}

/**
 * PIN re-entry before a decision that maker-checker covers (SECURITY.md 3.4): the person types their PIN
 * again, so a phone left signed in cannot be used to decide in their name. The same counted check as
 * sign-in: a wrong PIN counts toward the same lockout, and a locked account cannot decide.
 * The PIN is never stored or audited. Call it after the request is validated, just before the writes.
 */
export async function decisionPin(db, member, data, now = Date.now()) {
  if (!validPin(data?.pin)) fail(422, 'Enter your 4-digit PIN to confirm this decision.', 'PIN_REQUIRED');
  const user = await one(db, 'SELECT id,workspace_id,name,pin_salt,pin_hash FROM users WHERE id=? AND workspace_id=?', member.user_id, member.workspace_id);
  if (!user) fail(401, 'Sign in with your name and PIN.');
  const check = await checkStaffPin(db, user, data.pin, now, 'decision');
  if (!check.ok) fail(check.locked ? 429 : 403, check.locked ? check.message : 'That PIN is not right. Nothing was decided.', check.locked ? 'PIN_LOCKED' : 'PIN_WRONG');
}

// Security events written to the existing audit table (erp_audit_events) for the admin's Security view (SECURITY.md
// 3.12): a successful sign-in, other devices signed out, and a refused attempt to approve one's own work. No new table,
// column or package. Like wrong PINs (pin-check.mjs) the rows name a system actor and the person as the record, so
// they never count as that person's work (Analytics' actions, a supervisor's own history) and the view can name the
// person. Nothing here stores a PIN, a session token, a network address or a full user agent.
import { temporaryPin, weakPin } from './auth.mjs';
import { query } from './erp-utils.mjs';

const COLUMNS = 'id,workspace_id,actor_id,actor_type,action,record_id,detail_json,created_at,actor_role,object_type,created_by,status,updated_at';
// A repeat of the same event within this window writes nothing: a script that signs in, or presses Approve on its own
// request, over and over cannot fill the audit table (rows are kept for good). One row per person per window per device.
export const REPEAT_WINDOW_MS = 10 * 60_000;

/** A coarse, non-identifying hint of the device: phone, tablet or computer, and the browser family. Never the full user
 * agent (it can single out one phone) and never the network address. Empty when the request names no user agent. */
export function deviceHint(request) {
  const agent = String(request.headers.get('User-Agent') ?? '').slice(0, 512);
  if (!agent.trim()) return {};
  const device = /iPad|Tablet/i.test(agent) || (/Android/i.test(agent) && !/Mobile/i.test(agent)) ? 'tablet'
    : /Mobi|iPhone|iPod|Android/i.test(agent) ? 'phone' : 'computer';
  const browser = /SamsungBrowser\//.test(agent) ? 'samsung' : /Edg(A|iOS)?\//.test(agent) ? 'edge' : /OPR\/|Opera/.test(agent) ? 'opera'
    : /Firefox\/|FxiOS\//.test(agent) ? 'firefox' : /Chrome\/|CriOS\//.test(agent) ? 'chrome' : /Safari\//.test(agent) ? 'safari' : 'other';
  return { device, browser };
}

/** One audit row, written only when `unless` (an SQL condition over the bound values after it) is false. */
function row(db, { workspaceId, actor, action, userId, detail, now = Date.now(), unless = null, unlessArgs = [] }) {
  const values = [crypto.randomUUID(), workspaceId, actor, 'staff', action, userId, JSON.stringify(detail), now, 'system', 'user', actor, 'recorded', now];
  return unless ? query(db, `INSERT INTO erp_audit_events(${COLUMNS}) SELECT ${values.map(() => '?').join(',')} WHERE NOT (${unless})`, ...values, ...unlessArgs)
    : query(db, `INSERT INTO erp_audit_events(${COLUMNS}) VALUES(${values.map(() => '?').join(',')})`, ...values);
}

// Anything about the account since a sign-in makes the next sign-in news again, even inside the window.
const ACCOUNT_CHANGES = "'user.pin_reset','user.pin_changed','user.signed_out_elsewhere','user.pin_failed','user.locked','user.deactivated','user.reactivated','user.restored','user.role_changed'";
/** A successful sign-in: who and when, the device hint, and whether the PIN must still be replaced. A plain repeat (the
 * same person, kind of device and browser, nothing about the account in between) within REPEAT_WINDOW_MS writes no
 * new row. A statement for the sign-in's own batch. */
export function signInRecord(db, user, request, { mustChangePin = false, now = Date.now() } = {}) {
  const hint = deviceHint(request);
  const detail = { name: user.name, ...hint, ...(mustChangePin ? { mustChangePin: true } : {}) };
  return row(db, { workspaceId: user.workspace_id, actor: 'system:sign-in', action: 'user.signed_in', userId: user.id, detail, now,
    unless: `EXISTS (SELECT 1 FROM erp_audit_events s WHERE s.workspace_id=? AND s.action='user.signed_in' AND s.record_id=? AND s.created_at>?
      AND json_extract(s.detail_json,'$.device') IS ? AND json_extract(s.detail_json,'$.browser') IS ? AND json_extract(s.detail_json,'$.mustChangePin') IS ?
      AND NOT EXISTS (SELECT 1 FROM erp_audit_events c WHERE c.workspace_id=s.workspace_id AND c.record_id=s.record_id AND c.created_at>=s.created_at
        AND c.action IN (${ACCOUNT_CHANGES})))`,
    unlessArgs: [user.workspace_id, user.id, now - REPEAT_WINDOW_MS, hint.device ?? null, hint.browser ?? null, mustChangePin ? 1 : null] });
}

/** Other phones and computers signed out, as its own event with how many and why. Put it in the batch BEFORE the
 * statement that deletes the sessions: it counts the open sessions there and writes nothing when there are none.
 * `keep` is the session hash that stays signed in (the person's own device when they change their own PIN). */
export function sessionsEnded(db, user, cause, { keep = null, now = Date.now() } = {}) {
  const values = [crypto.randomUUID(), user.workspace_id, 'system:sessions', 'staff', 'user.signed_out_elsewhere', user.id];
  return query(db, `INSERT INTO erp_audit_events(${COLUMNS})
    SELECT ?,?,?,?,?,?,json_object('name',?,'devices',n,'cause',?),?,'system','user','system:sessions','recorded',?
    FROM (SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND expires_at>? AND token_hash IS NOT ?) WHERE n>0`,
  ...values, user.name ?? null, cause, now, now, user.id, now, keep);
}

/** Maker-checker refused someone deciding work they raised or worked on (SECURITY.md 3.4). Written before the refusal,
 * collapsed to one row per person and record in REPEAT_WINDOW_MS. The record id stays in the detail on the server; the
 * view shows only the kind. Never throws: a refusal must not turn into a server error because the record failed. */
export async function ownWorkRefused(db, member, { kind, record, why, type = null }) {
  const now = Date.now(), detail = { kind, why, record: String(record), ...(type ? { type } : {}) };
  try {
    await row(db, { workspaceId: member.workspace_id, actor: 'system:maker-checker', action: 'approval.own_work_refused', userId: member.user_id, detail, now,
      unless: `EXISTS (SELECT 1 FROM erp_audit_events WHERE workspace_id=? AND action='approval.own_work_refused' AND record_id=? AND created_at>?
        AND json_extract(detail_json,'$.record')=? AND json_extract(detail_json,'$.kind')=?)`,
      unlessArgs: [member.workspace_id, member.user_id, now - REPEAT_WINDOW_MS, String(record), kind] }).run();
  } catch (error) { console.error('Could not record a refused own-work decision:', error instanceof Error ? error.message : 'unknown'); }
}

/** Why someone changed their own PIN: 'given' when it had to be replaced because an admin set it (a new person's
 * starting PIN or a reset; the seed's starting PIN too), 'weak' when it had to be replaced because it was on the weak
 * list, 'own' when they chose to. Sign-in marks every PIN that must be replaced as temporary, so the marker decides
 * forced or not; the PIN typed as current is only tested against the weak list and never stored. */
export function pinChangeWhy(user, currentPin) {
  const forced = temporaryPin(user) || (user.created_by === 'system:seed' && !String(user.pin_salt).includes('$'));
  return !forced ? 'own' : weakPin(currentPin) ? 'weak' : 'given';
}

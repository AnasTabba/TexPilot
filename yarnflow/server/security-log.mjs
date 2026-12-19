// The admin's Security view (SECURITY.md 3.12): a read-only list of the security events the server already records in
// the audit trail (erp_audit_events) and who is locked now (users.locked_until). No new table, column or write.
// Admin only (the caller checks it), always the caller's own factory, paged. Never returns a PIN, a PIN hash or salt,
// a session, or a raw detail_json: only the few named fields below, read out of each row's detail.
import { HARD_LOCKED, ROLES } from './auth.mjs';
import { all, fail, json, text } from './erp-utils.mjs';

// Every action the view lists. Wrong PINs and locks are written by pin-check.mjs; PIN changes by inventory.mjs; team
// and limit changes by admin.mjs; tracking settings by tracking.mjs; a checker's refusal and an undone approval by
// governance.mjs. A refused self-approval (maker-checker) is not written anywhere, so it cannot be listed.
const ACTIONS = ['user.pin_failed', 'user.locked', 'user.pin_reset', 'user.pin_changed', 'user.created', 'user.removed',
  'user.restored', 'user.deactivated', 'user.reactivated', 'user.role_changed', 'user.renamed', 'user_threshold.changed',
  'threshold.changed', 'tracking.settings_changed', 'approval.rejected', 'approval.undone'];
const IN_ACTIONS = `e.action IN (${ACTIONS.map(() => '?').join(',')})`;
const WHERE_TYPED = "json_extract(e.detail_json,'$.where')";
// The filters the screen offers. An admin who stepped into another role's work (an intervention) counts as an approval
// matter: the reason they gave is what a checker reads.
const KINDS = {
  all: [`(${IN_ACTIONS} OR e.intervention_reason IS NOT NULL)`, ACTIONS],
  'sign-in': [`(e.action='user.pin_failed' AND ${WHERE_TYPED}='sign-in')`, []],
  locks: ["e.action IN ('user.locked','user.pin_reset')", []],
  approvals: [`((e.action='user.pin_failed' AND ${WHERE_TYPED} IN ('decision','qc-check')) OR e.action IN ('threshold.changed','user_threshold.changed','approval.rejected','approval.undone') OR e.intervention_reason IS NOT NULL)`, []],
  pins: [`(e.action IN ('user.pin_changed','user.pin_reset') OR (e.action='user.pin_failed' AND ${WHERE_TYPED}='pin-change'))`, []],
};
const PAGE = 50, MAX_PAGE = 100;
// Pakistan keeps one offset all year (no daylight saving since 2009): the factory day starts at 00:00 Karachi time.
const KARACHI_MS = 5 * 3600_000, DAY_MS = 86_400_000;
export const factoryDayStart = now => Math.floor((now + KARACHI_MS) / DAY_MS) * DAY_MS - KARACHI_MS;

const WHERE = new Set(['sign-in', 'decision', 'pin-change', 'qc-check']);
const words = value => (typeof value === 'string' && value.trim() ? value.slice(0, 120) : null);
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/** The named, harmless fields of one audit row. Anything else in detail_json stays on the server. */
function eventOf(row, now) {
  let detail = {};
  try { const parsed = JSON.parse(row.detail_json || '{}'); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) detail = parsed; } catch { /* a malformed detail shows as no detail */ }
  const person = row.object_type === 'user' || row.object_type === 'user_threshold';
  const role = value => (typeof value === 'string' && ROLES.includes(value) ? value : null);
  return {
    id: row.id, action: row.action, at: row.created_at,
    actorName: row.actor_name ?? null, actorRole: row.actor_role || null,
    system: !row.actor_name && (row.actor_role === 'system' || String(row.actor_id).startsWith('system:')),
    personId: person ? row.record_id : null,
    personName: person ? words(detail.name) ?? row.person_name ?? null : null,
    // Whether that person is locked now, so the screen offers the reset only where it still helps.
    lockedNow: person && row.person_locked_until > now, lockedUntilReset: person && row.person_locked_until >= HARD_LOCKED,
    where: WHERE.has(detail.where) ? detail.where : null,
    attempts: count(detail.attempts), minutes: count(detail.minutes), untilReset: detail.untilReset === true,
    ...(row.action === 'user.role_changed' ? { fromRole: role(detail.from), toRole: role(detail.to) } : {}),
    ...(row.action === 'user.renamed' ? { fromName: words(detail.from), toName: words(detail.to) } : {}),
    ...(row.action.endsWith('threshold.changed') ? { limit: row.action === 'threshold.changed' ? words(row.record_id) : words(detail.type) } : {}),
    ...(row.action.startsWith('approval.') ? { requestType: words(detail.type) } : {}),
    reason: words(row.reason), interventionReason: words(row.intervention_reason),
  };
}

/** GET /api/erp/admin/security?kind=all|sign-in|locks|approvals|pins&limit=1..100&before=<at>:<id> */
export async function securityLog(request, db, workspaceId, now = Date.now()) {
  const params = new URL(request.url).searchParams;
  const kind = params.get('kind') ?? 'all';
  if (!Object.hasOwn(KINDS, kind)) fail(422, 'Choose a valid filter.');
  let limit = PAGE;
  if (params.has('limit')) {
    const raw = params.get('limit');
    if (!/^\d{1,3}$/.test(raw) || Number(raw) < 1 || Number(raw) > MAX_PAGE) fail(422, `Ask for 1 to ${MAX_PAGE} events at a time.`);
    limit = Number(raw);
  }
  const [filter, filterArgs] = KINDS[kind];
  const where = ['e.workspace_id=?', filter], args = [workspaceId, ...filterArgs];
  if (params.has('before')) {
    const match = /^(\d{1,16}):([^:]{1,100})$/.exec(params.get('before'));
    if (!match) fail(422, 'Use a valid page cursor.');
    const at = Number(match[1]), id = text(match[2], 'Cursor');
    where.push('(e.created_at<? OR (e.created_at=? AND e.id<?))'); args.push(at, at, id);
  }
  // Names come from the same factory only; a record id of another factory can never pick up a name or a lock.
  const rows = await all(db, `SELECT e.id,e.action,e.created_at,e.actor_id,e.actor_role,e.object_type,e.record_id,e.detail_json,e.reason,e.intervention_reason,
      a.name AS actor_name,p.name AS person_name,p.locked_until AS person_locked_until
    FROM erp_audit_events e
    LEFT JOIN users a ON a.id=e.actor_id AND a.workspace_id=e.workspace_id
    LEFT JOIN users p ON p.id=e.record_id AND p.workspace_id=e.workspace_id
    WHERE ${where.join(' AND ')} ORDER BY e.created_at DESC,e.id DESC LIMIT ?`, ...args, limit + 1);
  const page = rows.slice(0, limit), last = page.at(-1);
  const dayStart = factoryDayStart(now);
  const [today] = await all(db, `SELECT
      COALESCE(SUM(e.action='user.pin_failed' AND ${WHERE_TYPED}='sign-in'),0) AS failedSignIns,
      COALESCE(SUM(e.action='user.pin_failed' AND ${WHERE_TYPED} IN ('decision','qc-check')),0) AS wrongDecisionPins,
      COALESCE(SUM(e.action='user.pin_failed' AND ${WHERE_TYPED}='pin-change'),0) AS wrongCurrentPins,
      COALESCE(SUM(e.action='user.locked'),0) AS locks,
      COALESCE(SUM(e.action='user.pin_reset'),0) AS pinResets,
      COALESCE(SUM(e.action='user.pin_changed'),0) AS pinChanges
    FROM erp_audit_events e WHERE e.workspace_id=? AND e.created_at>=? AND e.action IN ('user.pin_failed','user.locked','user.pin_reset','user.pin_changed')`, workspaceId, dayStart);
  const locked = await all(db, 'SELECT id,name,locked_until FROM users WHERE workspace_id=? AND locked_until>? AND removed_at IS NULL ORDER BY name COLLATE NOCASE', workspaceId, now);
  return json({
    events: page.map(row => eventOf(row, now)),
    next: rows.length > limit ? `${last.created_at}:${last.id}` : null,
    summary: {
      dayStart, ...Object.fromEntries(Object.entries(today).map(([key, value]) => [key, Number(value) || 0])),
      lockedNow: locked.map(user => ({ id: user.id, name: user.name, untilReset: user.locked_until >= HARD_LOCKED, minutesLeft: user.locked_until >= HARD_LOCKED ? null : Math.max(1, Math.ceil((user.locked_until - now) / 60000)) })),
    },
  });
}

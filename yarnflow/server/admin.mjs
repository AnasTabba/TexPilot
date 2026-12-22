import { ROLES, userRow, validPin, hashPin, nameKey, weakPin, verifyPin, temporaryPin } from './auth.mjs';
import { all, one, query, json, fail, keys, text, recordId, integer, role, viewer, audit } from './erp-utils.mjs';
import { THRESHOLDS, DEFAULT_SETTINGS, settingsOf, settingValue } from './governance.mjs';
import { notifyRole } from './notify.mjs';
import { reversalReason, replayed, reversalRow } from './governance.mjs';
import { securityLog } from './security-log.mjs';
import { sessionsEnded } from './security-events.mjs';
// A safe retry (SECURITY.md 3.11) is the same id from the same admin with the same values; anything else is 409.
const REUSED = 'This request ID was already used for different values.';
const roleOf = value => { if (!ROLES.includes(value)) fail(422, 'Choose a valid role.'); return value; };
const pinOf = value => {
  if (!validPin(value)) fail(422, 'The PIN must be exactly 4 digits.');
  // Even a starting PIN should not be one an attacker tries first; the person replaces it at first sign-in.
  if (weakPin(value)) fail(422, 'That PIN is too easy to guess. Avoid repeated digits, runs like 1234 and common PINs.');
  return value;
};

export async function adminApi(request, env, member, path, data) {
  const db = env.DB, w = member.workspace_id;
  if (request.method === 'GET') {
    viewer(member);
    if (path === '/api/erp/admin/settings') return json({ settings: await settingsOf(db, w) });
    // Admin only (viewer() above with no other role): wrong PINs, locks, PIN changes and team changes (SECURITY.md 3.12).
    if (path === '/api/erp/admin/security') return securityLog(request, db, w);
    if (path === '/api/erp/admin/thresholds') return json({
      thresholds: await all(db, `SELECT t.type,t.value,t.currency,u.name AS updated_by_name,t.updated_at FROM thresholds t
        LEFT JOIN users u ON u.id=t.updated_by AND u.workspace_id=t.workspace_id WHERE t.workspace_id=? ORDER BY t.type`, w),
      history: await all(db, `SELECT h.type,h.old_value,h.new_value,h.old_currency,h.new_currency,u.name AS changed_by_name,h.changed_at FROM threshold_history h
        LEFT JOIN users u ON u.id=h.changed_by AND u.workspace_id=h.workspace_id WHERE h.workspace_id=? ORDER BY h.changed_at DESC,h.rowid DESC`, w),
    });
    if (path === '/api/erp/admin/audit') {
      const params = new URL(request.url).searchParams, where = ['e.workspace_id=?'], args = [w];
      for (const [key, column] of [['actor','actor_id'],['action','action'],['objectType','object_type'],['objectId','record_id']]) {
        if (params.has(key)) { where.push(`e.${column}=?`); args.push(text(params.get(key), key)); }
      }
      const timestamp = value => {
        if (!/^\d+$/.test(value)) fail(422, 'Use an epoch millisecond timestamp.');
        return integer(Number(value), 'Timestamp', 0, Number.MAX_SAFE_INTEGER);
      };
      for (const [key, operator] of [['from','>='],['to','<=']]) if (params.has(key)) { where.push(`e.created_at${operator}?`); args.push(timestamp(params.get(key))); }
      if (params.get('interventions') === '1') where.push('e.intervention_reason IS NOT NULL');
      if (params.has('before')) {
        const parts = params.get('before').split(':');
        if (parts.length !== 2) fail(422, 'Use a valid audit cursor.');
        const at = timestamp(parts[0]), id = text(parts[1], 'Audit ID');
        where.push('(e.created_at<? OR (e.created_at=? AND e.id<?))'); args.push(at, at, id);
      }
      const rows = await all(db, `SELECT e.id,e.actor_id,u.name AS actor_name,e.actor_role,e.action,e.object_type,e.record_id,e.old_json,e.new_json,e.reason,e.intervention_reason,e.detail_json,e.created_at
        FROM erp_audit_events e LEFT JOIN users u ON u.id=e.actor_id AND u.workspace_id=e.workspace_id
        WHERE ${where.join(' AND ')} ORDER BY e.created_at DESC,e.id DESC LIMIT 101`, ...args);
      const events = rows.slice(0,100), last = events.at(-1);
      return json({ events, next: rows.length > 100 ? `${last.created_at}:${last.id}` : null });
    }
    if (path === '/api/erp/admin/users/thresholds') {
      const target = await one(db, 'SELECT id FROM users WHERE id=? AND workspace_id=? AND removed_at IS NULL', recordId(new URL(request.url).searchParams.get('userId')), w);
      if (!target) fail(404, 'This person was not found.');
      return json({ thresholds: await all(db, 'SELECT type,value,currency,updated_at FROM user_thresholds WHERE workspace_id=? AND user_id=? ORDER BY type', w, target.id) });
    }
    if (path !== '/api/erp/admin/users') fail(404, 'API route not found.');
    // ?removed=1 lists the removed people, who can be restored. A restored person has no PIN (needsPin) until an admin sets one.
    const removed = new URL(request.url).searchParams.get('removed') === '1';
    const users = await all(db, `SELECT id,name,portal_role AS role,status,deactivated_at,created_at,locked_until,removed_at,(pin_hash='') AS no_pin FROM users WHERE workspace_id=? AND removed_at IS ${removed ? 'NOT NULL' : 'NULL'} ORDER BY name COLLATE NOCASE`, w);
    return json({ users: users.map(({ deactivated_at, locked_until, no_pin, ...user }) => ({ ...user, status: deactivated_at === null ? user.status : 'deactivated', locked: locked_until > Date.now(), needsPin: !!no_pin })) });
  }
  role(member, data, 'admin');
  if (path === '/api/erp/admin/thresholds' || path === '/api/erp/admin/settings') {
    const threshold = path.endsWith('/thresholds');
    keys(data, [threshold ? 'type' : 'key','value','interventionReason']);
    const key = threshold ? data.type : data.key;
    if (threshold && !THRESHOLDS.includes(key)) fail(422, 'Choose a valid threshold.');
    const value = threshold ? integer(data.value, 'Threshold', 0, Number.MAX_SAFE_INTEGER) : settingValue(key, data.value);
    const table = threshold ? 'thresholds' : 'settings', column = threshold ? 'type' : 'key';
    const previous = await one(db, `SELECT * FROM ${table} WHERE workspace_id=? AND ${column}=?`, w, key);
    const settings = await settingsOf(db, w), currency = threshold && ['purchase','claim'].includes(key) ? settings.currency : null;
    const before = threshold ? previous?.value ?? null : previous ? JSON.parse(previous.value_json) : DEFAULT_SETTINGS[key];
    const now = Math.max(Date.now(), (previous?.updated_at ?? 0) + 1);
    // A missing-required-value insert aborts the whole batch if our snapshot lost a race.
    const guard = query(db, `INSERT INTO ${table}(workspace_id,${column}) SELECT ?,? WHERE
      (SELECT updated_at FROM ${table} WHERE workspace_id=? AND ${column}=?) IS NOT ?
      OR (SELECT ${threshold ? 'value' : 'value_json'} FROM ${table} WHERE workspace_id=? AND ${column}=?) IS NOT ?
      ${threshold ? "OR (SELECT currency FROM thresholds WHERE workspace_id=? AND type=?) IS NOT ?" : ''}`,
      w, key, w, key, previous?.updated_at ?? null, w, key, threshold ? previous?.value ?? null : previous?.value_json ?? null,
      ...(threshold ? [w,key,previous?.currency ?? null] : []));
    const write = threshold ? query(db, `INSERT INTO thresholds(workspace_id,type,value,currency,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(workspace_id,type) DO UPDATE SET value=excluded.value,currency=excluded.currency,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      w,key,value,currency,member.user_id,now,member.user_id,now)
      : query(db, `INSERT INTO settings(workspace_id,key,value_json,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(workspace_id,key) DO UPDATE SET value_json=excluded.value_json,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
      w,key,JSON.stringify(value),member.user_id,now,member.user_id,now);
    try { await db.batch([guard, write, audit(db, member, threshold ? 'threshold.changed' : 'setting.changed', key,
      threshold ? { old_currency: previous?.currency ?? null, new_currency: currency } : {}, 'staff', { before: { value: before }, after: { value } })]); }
    catch (error) {
      if (/Close open bids/.test(String(error))) fail(409, 'Close open bids and unaccepted quotations and settle unpaid invoices before changing currency.');
      if (/constraint failed|factory currency/i.test(String(error))) fail(409, 'This configuration changed. Refresh and try again.');
      throw error;
    }
    return json({ saved: true });
  }
  if (path === '/api/erp/admin/users/thresholds') {
    // A supervisor's personal limit for one type. value null clears it, so the workspace threshold applies again.
    keys(data, ['userId','type','value','currency','interventionReason']);
    const target = await one(db, 'SELECT id,portal_role FROM users WHERE id=? AND workspace_id=? AND removed_at IS NULL', recordId(data.userId), w);
    if (!target) fail(404, 'This person was not found.');
    if (target.portal_role !== 'supervisor') fail(422, 'Personal limits are set for supervisors only.');
    if (!THRESHOLDS.includes(data.type)) fail(422, 'Choose a valid threshold.');
    const value = data.value === null ? null : integer(data.value, 'Threshold', 0, Number.MAX_SAFE_INTEGER);
    const money = ['purchase','claim'].includes(data.type), settings = await settingsOf(db, w), currency = money ? settings.currency : null;
    if (data.currency !== undefined && data.currency !== currency) {
      if (!money || !['PKR','USD','EUR','GBP'].includes(data.currency)) fail(422, 'Choose a supported currency.');
      fail(409, 'Use the factory currency. Reload to get the current currency.');
    }
    const previous = await one(db, 'SELECT value,currency,updated_at FROM user_thresholds WHERE workspace_id=? AND user_id=? AND type=?', w, target.id, data.type);
    if ((previous?.value ?? null) === value && (previous?.currency ?? null) === currency) return json({ saved: true });
    const now = Math.max(Date.now(), (previous?.updated_at ?? 0) + 1);
    // Same optimistic guard as the workspace thresholds: a stale snapshot aborts the whole batch.
    const guard = query(db, `INSERT INTO user_thresholds(workspace_id,user_id,type) SELECT ?,?,? WHERE
      (SELECT value FROM user_thresholds WHERE user_id=? AND type=?) IS NOT ?
      OR (SELECT currency FROM user_thresholds WHERE user_id=? AND type=?) IS NOT ?`,
      w, target.id, data.type, target.id, data.type, previous?.value ?? null, target.id, data.type, previous?.currency ?? null);
    const write = value === null
      ? query(db, 'DELETE FROM user_thresholds WHERE workspace_id=? AND user_id=? AND type=?', w, target.id, data.type)
      : query(db, `INSERT INTO user_thresholds(workspace_id,user_id,type,value,currency,created_by,created_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(user_id,type) DO UPDATE SET value=excluded.value,currency=excluded.currency,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
        w, target.id, data.type, value, currency, member.user_id, now, member.user_id, now);
    const history = query(db, 'INSERT INTO user_threshold_history(id,workspace_id,user_id,type,old_value,new_value,old_currency,new_currency,changed_by,changed_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      crypto.randomUUID(), w, target.id, data.type, previous?.value ?? null, value, previous?.currency ?? null, currency, member.user_id, now);
    try { await db.batch([guard, write, history, audit(db, member, 'user_threshold.changed', target.id, { type: data.type, old_currency: previous?.currency ?? null, new_currency: currency }, 'staff', { before: { value: previous?.value ?? null }, after: { value } })]); }
    catch (error) {
      if (/constraint failed|factory currency/i.test(String(error))) fail(409, 'This limit changed. Refresh and try again.');
      throw error;
    }
    return json({ saved: true });
  }
  if (path === '/api/erp/admin/users') {
    keys(data, ['id','name','pin','role','interventionReason']);
    // The id is the app's request id (SECURITY.md 3.11): a resend after a lost answer, from the same admin with the same
    // name, role and PIN, gets the person it saved; any other use of the id is 409 and never names that person.
    const id = data.id === undefined ? crypto.randomUUID() : recordId(data.id);
    const name = text(data.name, 'Name', 2, 40), pin = pinOf(data.pin), personRole = roleOf(data.role);
    const replay = async () => {
      const saved = await one(db, 'SELECT * FROM users WHERE id=?', id);
      if (!saved) return null;
      if (saved.workspace_id !== w || saved.created_by !== member.user_id || saved.name !== name.trim() || saved.portal_role !== personRole) fail(409, REUSED);
      // Only while the stored PIN is still the starting one set by this request, checked before any PIN is compared, so
      // a resend can never test a PIN the person chose: theirs (no longer temporary), or one reset since (a reset bumps
      // updated_at and writes user.pin_reset, a restore clears it), even a reset back to the same starting PIN.
      const pinMoved = !temporaryPin(saved) || saved.updated_at !== saved.created_at || await one(db,
        "SELECT 1 FROM erp_audit_events WHERE workspace_id=? AND record_id=? AND action IN ('user.pin_reset','user.pin_changed','user.restored') LIMIT 1", w, id);
      if (pinMoved || !await verifyPin(pin, saved)) fail(409, REUSED);
      return json({ id });
    };
    const done = await replay(); if (done) return done;
    // The admin knows this starting PIN, so it is temporary: the person chooses their own at first sign-in.
    const row = await userRow({ id, workspaceId: w, name, pin, role: personRole, createdBy: member.user_id, temporary: true, env });
    try { await db.batch([query(db, row.sql, ...row.args), notifyRole(db, w, 'admin', 'user.added', 'user', id, name.trim(), member.user_id), audit(db, member, 'user.created', id, { name: name.trim(), role: personRole })]); }
    catch (error) {
      const raced = await replay(); if (raced) return raced;
      if (/UNIQUE constraint failed: users.name_key/.test(String(error))) fail(409, 'That name is already taken.');
      throw error;
    }
    return json({ id }, 201);
  }
  if (path === '/api/erp/admin/users/restore') {
    // Admin-only (checked above). The PIN is cleared, so the person cannot sign in until an admin sets a new PIN.
    keys(data, ['id','userId','reason','interventionReason']);
    const requestId = recordId(data.id), text = reversalReason(data.reason);
    const target = await one(db, 'SELECT * FROM users WHERE id=? AND workspace_id=?', recordId(data.userId), w);
    if (!target) fail(404, 'This person was not found.');
    if (await replayed(db, requestId, 'user.restored', target.id)) return json({ saved: true });
    if (target.removed_at === null) fail(409, 'This person is not removed.');
    const now = Date.now();
    try {
      await db.batch([
        query(db, "UPDATE users SET removed_at=NULL,deactivated_at=NULL,deactivated_by=NULL,status='active',pin_salt='',pin_hash='',failed_attempts=0,locked_until=0,updated_at=? WHERE id=? AND removed_at IS NOT NULL", Math.max(now, (target.updated_at ?? 0) + 1), target.id),
        query(db, "SELECT json('!') WHERE changes()=0"),
        reversalRow(db, member, requestId, 'user.restored', target.id, text, now),
        audit(db, member, 'user.restored', target.id, { name: target.name, role: target.portal_role }, 'staff', { before: { removed: true }, after: { removed: false, pin: 'cleared' }, reason: text }),
      ]);
    } catch (error) {
      if (/constraint failed: users\./i.test(String(error))) fail(409, 'This account changed. Refresh and try again.');
      throw error;
    }
    return json({ saved: true });
  }
  if (path === '/api/erp/admin/users/remove') {
    // Soft delete: history keeps pointing at the row; sessions end now. Admins are never removable.
    keys(data, ['userId']);
    const target = await one(db, 'SELECT * FROM users WHERE id=? AND workspace_id=?', recordId(data.userId), w);
    if (!target) fail(404, 'This person was not found.');
    if (target.id === member.user_id) fail(403, "You can't remove yourself.");
    if (target.portal_role === 'admin' || target.role === 'admin') fail(403, 'Admins cannot be removed.');
    if (target.removed_at !== null) fail(409, 'This person was already removed.');
    const now = Date.now();
    // Abort the batch if another account edit won after our read, as the update path does.
    const guard = query(db, 'INSERT INTO users(id) SELECT ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE id=? AND removed_at IS NULL AND portal_role IS ?)', target.id, target.id, target.portal_role);
    try {
      await db.batch([guard,
        query(db, 'UPDATE users SET deactivated_at=?,deactivated_by=?,removed_at=?,updated_at=? WHERE id=?', now, member.user_id, now, Math.max(now, (target.updated_at ?? 0) + 1), target.id),
        sessionsEnded(db, target, 'removed', { now }),
        query(db, 'DELETE FROM sessions WHERE user_id=?', target.id),
        notifyRole(db, w, 'admin', 'user.removed', 'user', target.id, target.name, member.user_id),
        audit(db, member, 'user.removed', target.id, { name: target.name, role: target.portal_role }, 'staff', { before: { removed: false }, after: { removed: true } })]);
    } catch (error) {
      if (/constraint failed: users\./i.test(String(error))) fail(409, 'This account changed. Refresh and try again.');
      throw error;
    }
    return json({ saved: true });
  }
  if (path !== '/api/erp/admin/users/update') fail(404, 'API route not found.');
  keys(data, ['id','role','pin','active','name','interventionReason']);
  const target = await one(db, 'SELECT * FROM users WHERE id=? AND workspace_id=?', recordId(data.id), w);
  if (!target) fail(404, 'This person was not found.');
  if (data.active !== undefined && typeof data.active !== 'boolean') fail(422, 'Choose active or deactivated.');
  if (data.active === false && target.id === member.user_id) fail(409, "You can't deactivate yourself.");
  // A removed person comes back only through Restore, which clears the old PIN, needs a reason and is reversible on the
  // record (SECURITY.md 3.2). Reactivating here would bring them back with their old PIN and keep them off the Team list.
  if (data.active === true && target.removed_at !== null) fail(409, 'This person was removed. Use Restore in the Removed list to bring them back.');
  // Your own PIN changes only where the current PIN is asked (POST /auth/pin), so someone holding an unlocked admin
  // phone cannot take the account over here (SECURITY.md 3.1). Another admin may still reset it.
  if (data.pin !== undefined && target.id === member.user_id) fail(403, 'Change your own PIN in My profile > Change PIN. It asks for your current PIN.');
  const nextRole = data.role === undefined ? target.portal_role : roleOf(data.role);
  const newName = data.name === undefined ? null : text(data.name, 'Name', 2, 40);
  if (newName !== null && nameKey(newName) !== target.name_key && await one(db, 'SELECT id FROM users WHERE name_key=? AND id!=?', nameKey(newName), target.id)) fail(409, 'That name is already taken.');
  if (data.active === true && !nextRole) fail(422, 'Choose a valid role.');
  const now = Date.now(), changes = [], events = [];
  if (data.role !== undefined && nextRole !== target.portal_role) {
    changes.push(query(db, "UPDATE users SET portal_role=?,role=?,permissions='[]' WHERE id=?", nextRole, nextRole === 'admin' ? 'admin' : 'member', target.id));
    events.push(audit(db, member, 'user.role_changed', target.id, { from: target.portal_role, to: nextRole }, 'staff', { before: { role: target.portal_role }, after: { role: nextRole } }));
  }
  if (data.active === false && target.deactivated_at === null) {
    changes.push(query(db, 'UPDATE users SET deactivated_at=?,deactivated_by=? WHERE id=?', now, member.user_id, target.id));
    events.push(audit(db, member, 'user.deactivated', target.id, {}));
  }
  if (data.active === true && (target.deactivated_at !== null || target.status !== 'active')) {
    changes.push(query(db, "UPDATE users SET deactivated_at=NULL,deactivated_by=NULL,status='active' WHERE id=?", target.id));
    events.push(audit(db, member, 'user.reactivated', target.id, {}));
  }
  if (newName !== null && newName !== target.name) {
    changes.push(query(db, 'UPDATE users SET name=?,name_key=? WHERE id=?', newName, nameKey(newName), target.id));
    events.push(audit(db, member, 'user.renamed', target.id, { from: target.name, to: newName }, 'staff', { before: { name: target.name }, after: { name: newName } }));
  }
  if (data.pin !== undefined) {
    // A reset PIN is temporary too: the person must choose their own at the next sign-in.
    const { salt, hash } = await hashPin(pinOf(data.pin), { temporary: true, env });
    changes.push(query(db, 'UPDATE users SET pin_salt=?,pin_hash=?,failed_attempts=0,locked_until=0 WHERE id=?', salt, hash, target.id));
    events.push(audit(db, member, 'user.pin_reset', target.id, {}));
  }
  // Other devices signed out, counted as their own event just before the sessions go (security-events.mjs).
  if (data.active === false || data.pin !== undefined) changes.push(sessionsEnded(db, target, data.pin !== undefined ? 'pin-reset' : 'deactivated', { now }), query(db, 'DELETE FROM sessions WHERE user_id=?', target.id));
  if (changes.length) {
    // Abort the batch if another account edit won after our read; audit must describe the actual transition.
    const guard = query(db, `INSERT INTO users(id) SELECT ? WHERE NOT EXISTS (
      SELECT 1 FROM users WHERE id=? AND portal_role IS ? AND status=? AND deactivated_at IS ? AND updated_at IS ? AND pin_hash=?)`,
      target.id, target.id, target.portal_role, target.status, target.deactivated_at, target.updated_at, target.pin_hash);
    try { await db.batch([guard, ...changes, query(db, 'UPDATE users SET updated_at=? WHERE id=?', Math.max(now, (target.updated_at ?? 0) + 1), target.id), ...events]); }
    catch (error) {
      if (/Keep at least one admin/.test(String(error))) fail(409, 'Keep at least one admin.');
      if (/UNIQUE constraint failed: users.name_key/.test(String(error))) fail(409, 'That name is already taken.');
      if (/constraint failed: users\./i.test(String(error))) fail(409, 'This account changed. Refresh and try again.');
      throw error;
    }
  }
  return json({ saved: true });
}

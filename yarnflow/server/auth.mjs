// PIN accounts and sessions for the shared Yarnflow database. See SECURITY.md for the threat model.
//
// A 4-digit PIN has only 10,000 values. Online, the protection is the lockout below. Offline (a copy
// of the users table), the protection is a slow salted hash: PBKDF2-SHA256 with 100,000 iterations,
// which is the most Cloudflare Workers' WebCrypto allows. That makes each guess about 100,000 times
// dearer than the old single SHA-256, but it cannot make 10,000 guesses impossible: see SECURITY.md.
//
// Storage needs no schema change. Both columns already exist:
//   pin_salt  "own$<32 hex>"   a PIN the person chose (or a test fixture set)
//             "temp$<32 hex>"  a PIN set by the seed script or an admin: the person must choose their own
//             "<32 hex>"       written by older code (origin unknown)
//   pin_hash  "pbkdf2-sha256$<iterations>$<64 hex>"  current format
//             "<64 hex>"                             legacy SHA-256(salt:PIN), verified and upgraded at sign-in
// Older deployed code still verifies a legacy hash whatever the salt says, because it only
// concatenates the salt; it cannot verify the PBKDF2 format (see PIN_HASH_UPGRADE below).
const legacyPermissions = ['receive', 'produce', 'dispatch', 'catalog', 'inspect', 'qc', 'waste', 'reverse', 'suppliers', 'procure', 'sales', 'production', 'payments'];
export const ROLES = ['admin', 'purchase_manager', 'quality_inspector', 'supervisor', 'sales_manager', 'dispatch'];
export const ROLE_PERMISSIONS = {
  admin: legacyPermissions,
  purchase_manager: ['suppliers', 'procure', 'receive'],
  quality_inspector: ['inspect', 'qc'],
  supervisor: ['receive', 'produce', 'catalog', 'qc', 'waste', 'reverse'],
  sales_manager: ['sales', 'payments'],
  dispatch: ['dispatch'],
};
// Lockout: every 5th consecutive wrong PIN locks the name, for 5 min, then 10, 20, 40, then 60 min
// each time. After 50 consecutive wrong PINs the name stays locked until an admin resets the PIN.
// A correct PIN (or an admin reset) sets the count back to 0.
export const LOCK_AFTER = 5;
export const LOCK_MS = 5 * 60_000;
export const LOCK_MAX_MS = 60 * 60_000;
export const HARD_LOCK_AFTER = 50;
export const HARD_LOCKED = 8_640_000_000_000_000; // the largest JavaScript date: "until an admin resets it"
export const SESSION_MS = 30 * 24 * 3600_000;
export const PIN_ITERATIONS = 100_000;
const COOKIE = 'yf_session';
const PBKDF2 = 'pbkdf2-sha256';
export const TEMPORARY = 'temp$', OWN = 'own$';

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const utf8 = text => new TextEncoder().encode(text);
export const sha256 = async text => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(text))));
export const randomHex = (bytes = 16) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const nameKey = name => name.trim().toLowerCase().replace(/\s+/g, ' ');
export const validPin = pin => typeof pin === 'string' && /^\d{4}$/.test(pin);

/** Compares two strings in time that depends on their length only, not on where they first differ. */
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return difference === 0;
}

// The most common 4-digit PINs in DataGenetics' 2012 analysis of 3.4 million PINs (the top 20 are
// about a quarter of all PINs), plus every PIN of one repeated digit and every straight run (1234, 9876).
const COMMON_PINS = new Set(['1234', '1111', '0000', '1212', '7777', '1004', '2000', '4444', '2222', '6969', '9999', '3333', '5555', '6666', '1122', '1313', '8888', '4321', '2001', '1010']);
export function weakPin(pin) {
  if (!validPin(pin) || COMMON_PINS.has(pin)) return true;
  const steps = new Set([1, 2, 3].map(i => Number(pin[i]) - Number(pin[i - 1])));
  return steps.size === 1 && [0, 1, -1].includes([...steps][0]);
}

/** PIN_HASH_ITERATIONS may lower the work factor (10,000 to 100,000); 100,000 is Workers' ceiling. */
const iterationsOf = env => {
  const value = Number(env?.PIN_HASH_ITERATIONS);
  return Number.isSafeInteger(value) && value >= 10_000 && value <= PIN_ITERATIONS ? value : PIN_ITERATIONS;
};
/**
 * PIN_HASH_UPGRADE=off keeps writing the legacy format. The preview and the live app share one
 * database; while an older version still serves live, a PBKDF2 hash written by the preview would
 * lock that person out of the live app. The preview workflow sets it until live runs this code.
 */
const upgrading = env => env?.PIN_HASH_UPGRADE !== 'off';

async function pbkdf2(pin, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', utf8(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: utf8(salt), iterations }, key, 256)));
}

/** A new salt and hash for a PIN. temporary: set by the seed or an admin, so the person must choose their own. */
export async function hashPin(pin, { temporary = false, env } = {}) {
  if (!validPin(pin)) throw new Error('A PIN is exactly 4 digits.');
  const salt = (temporary ? TEMPORARY : OWN) + randomHex();
  if (!upgrading(env)) return { salt, hash: await sha256(`${salt}:${pin}`) };
  const iterations = iterationsOf(env);
  return { salt, hash: `${PBKDF2}$${iterations}$${await pbkdf2(pin, salt, iterations)}` };
}

/** Whether pin matches the stored salt and hash, in either format. An empty or unknown hash never matches. */
export async function verifyPin(pin, { pin_salt: salt, pin_hash: stored }) {
  if (!validPin(pin) || typeof salt !== 'string' || typeof stored !== 'string' || !salt || !stored) return false;
  const parts = stored.split('$');
  if (parts.length === 3 && parts[0] === PBKDF2) {
    const iterations = Number(parts[1]);
    if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > PIN_ITERATIONS || !/^[a-f\d]{64}$/.test(parts[2])) return false;
    return sameText(await pbkdf2(pin, salt, iterations), parts[2]);
  }
  if (/^[a-f\d]{64}$/.test(stored)) return sameText(await sha256(`${salt}:${pin}`), stored);
  return false;
}
/** A stored hash that sign-in should rewrite: legacy, or fewer iterations than configured now. */
export function staleHash(user, env) {
  if (!upgrading(env)) return false;
  const parts = String(user.pin_hash).split('$');
  return !(parts.length === 3 && parts[0] === PBKDF2 && Number(parts[1]) >= iterationsOf(env));
}
export const temporaryPin = user => typeof user.pin_salt === 'string' && user.pin_salt.startsWith(TEMPORARY);
/** SQL condition for a session that may use the app: not a temporary PIN still waiting to be changed. */
export const CHOSEN_PIN_SQL = `substr(u.pin_salt,1,${TEMPORARY.length})<>'${TEMPORARY}'`;
/**
 * At sign-in: must this person choose a new PIN before anything else? Yes for a temporary PIN, for a
 * seed admin whose PIN was never changed through this code (older code wrote a bare salt, from the seed
 * script or an admin reset), and for a PIN on the weak list.
 */
export const mustChoosePin = (user, pin) => temporaryPin(user) || (user.created_by === 'system:seed' && !String(user.pin_salt).includes('$')) || weakPin(pin);

/**
 * Counts one sign-in attempt before the PIN is checked, in a single statement, so parallel
 * requests cannot share a count. Returns the new count and lock, or null while the name is locked.
 */
export function countAttempt(db, userId, now) {
  return db.prepare(`UPDATE users SET failed_attempts=failed_attempts+1,
    locked_until=CASE WHEN failed_attempts+1>=? THEN ?
      WHEN (failed_attempts+1)%?=0 THEN ?+MIN(?*(1<<((failed_attempts+1)/?-1)),?) ELSE locked_until END
    WHERE id=? AND locked_until<=? RETURNING failed_attempts,locked_until`)
    .bind(HARD_LOCK_AFTER, HARD_LOCKED, LOCK_AFTER, now, LOCK_MS, LOCK_AFTER, LOCK_MAX_MS, userId, now).first();
}
export const lockMessage = (lockedUntil, now) => lockedUntil >= HARD_LOCKED
  ? 'This account is locked after too many wrong PINs. Ask an admin to reset your PIN.'
  : `Too many wrong PINs. Try again in ${Math.max(1, Math.ceil((lockedUntil - now) / 60000))} min.`;

/**
 * Checks a PIN for a user row with the lockout applied. Returns { ok: true } or
 * { ok: false, locked, message } (plus attempts and lockedUntil when a PIN was checked and was wrong).
 * A correct PIN clears the count. Staff checks go through checkStaffPin (pin-check.mjs), which also logs.
 */
export async function checkPin(db, user, pin, now) {
  const attempt = await countAttempt(db, user.id, now);
  if (!attempt) {
    const current = await db.prepare('SELECT locked_until FROM users WHERE id=?').bind(user.id).first();
    return { ok: false, locked: true, message: lockMessage(current?.locked_until ?? now + LOCK_MS, now) };
  }
  if (!await verifyPin(pin, user)) {
    // attempts: wrong PINs in a row, counting this one. locked here means this wrong PIN set the lock.
    const locked = attempt.locked_until > now;
    return { ok: false, locked, attempts: attempt.failed_attempts, lockedUntil: attempt.locked_until, message: locked ? lockMessage(attempt.locked_until, now) : 'That name and PIN do not match.' };
  }
  await db.prepare('UPDATE users SET failed_attempts=0,locked_until=0 WHERE id=?').bind(user.id).run();
  return { ok: true };
}

export function sessionToken(request) {
  return request.headers.get('Cookie')?.match(/(?:^|;\s*)yf_session=([a-f\d]{64})(?:;|$)/)?.[1] || null;
}
export function sessionCookie(request, token) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return token
    ? `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${secure}`
    : `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

/** SQL for one active or pending user; used by the API, the seed script and tests. temporary: the person must choose their own PIN. */
export async function userRow({ id = crypto.randomUUID(), workspaceId, name, pin, role = null, status = 'active', createdBy = null, now = Date.now(), temporary = false, env }) {
  if (role !== null && !ROLES.includes(role)) throw new Error('Unknown role');
  const { salt, hash } = await hashPin(pin, { temporary, env });
  return {
    sql: 'INSERT INTO users(id,workspace_id,name,name_key,pin_hash,pin_salt,role,status,permissions,created_at,created_by,portal_role,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    args: [id, workspaceId, name.trim(), nameKey(name), hash, salt, role === 'admin' ? 'admin' : 'member', status, '[]', now, createdBy, role, now],
  };
}

/**
 * The shared factory workspace and its first admins, all with the same starting PIN.
 * temporary (true for the real seed script) makes each admin choose their own PIN at first sign-in.
 */
export const SEED_ADMINS = ['Anas', 'Fahad', 'Zuhair'];
export async function seedRows(pin, now = Date.now(), { temporary = false } = {}) {
  if (!validPin(pin)) throw new Error('The seed PIN must be exactly 4 digits.');
  const workspaceId = crypto.randomUUID();
  return [
    { sql: 'INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)', args: [workspaceId, 'FAZ Textile Factory', now] },
    ...await Promise.all(SEED_ADMINS.map(name => userRow({ workspaceId, name, pin, role: 'admin', createdBy: 'system:seed', now, temporary }))),
  ];
}

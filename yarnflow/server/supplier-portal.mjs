import { all, one, query, json, fail, text, email, recordId, keys, readJson, audit } from './erp-utils.mjs';
import { randomHex, sha256 } from './auth.mjs';
import { categories, categoryIds, categoryQueries, supplierData, supplierView, supplierOperations } from './procurement.mjs';
import { notifyRole } from './notify.mjs';
import { companyOnFile } from './import-lists.mjs';

const COOKIE = 'yf_supplier_session';
const SESSION_MS = 12 * 3600_000;
const cookie = (request, value) => `${COOKIE}=${value ?? ''}; Path=/api/portal; HttpOnly; SameSite=Strict${new URL(request.url).protocol==='https:'?'; Secure':''}${value?'':'; Max-Age=0'}`;
const tokenOf = request => request.headers.get('Cookie')?.match(/(?:^|;\s*)yf_supplier_session=([a-f\d]{64})(?:;|$)/)?.[1];
const password = value => {
  if (typeof value!=='string'||value.length<12||value.length>128||value.trim().length<12) fail(422,'Use a password with 12–128 characters.');
  return value;
};
export async function passwordHash(value, salt) {
  const material = await crypto.subtle.importKey('raw',new TextEncoder().encode(value),'PBKDF2',false,['deriveBits']);
  const derived = await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new TextEncoder().encode(salt),iterations:100000},material,256);
  return [...new Uint8Array(derived)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
/** A portal sign-up resend may check its password only within 15 minutes of the sign-up, before any sign-in or wrong
 * password and while the account is not locked (SECURITY.md 3.11). Shared with the buyer sign-up. `u` carries the
 * login row and `registered_at`, the company record's created_at: the sign-up writes both with the same time.
 * Only while the login is still the one the sign-up made: a staff reset or a new starting password
 * (server/portal-access.mjs) moves the login's created_at and ends its sessions, and the sign-up resend must not become
 * a way to test that starting password, or the password the company chooses after it, outside the counted lock. */
export const REPLAY_WINDOW_MS = 15 * 60_000;
export const retryable = (u, now) => !u.signed_in && u.failed_attempts === 0 && u.locked_until <= now && now - u.created_at <= REPLAY_WINDOW_MS
  && u.created_at === u.registered_at && !startingPassword(u);
/** Portal sign-in lock: 5 wrong passwords, then 15 minutes. Counts one attempt before the password is compared, in a
 * single statement that also checks the lock, so parallel guesses cannot share a count (as staff `countAttempt`).
 * Returns the new count, or null while the account is locked. A correct password resets the count afterwards.
 * Shared with the buyer sign-in (SECURITY.md 3.2a). */
export const PORTAL_LOCK_AFTER = 5, PORTAL_LOCK_MS = 15 * 60_000;
export function countPortalAttempt(db, table, userId, now) {
  if (table !== 'buyer_users' && table !== 'supplier_users') throw new Error('Unknown portal table');
  return query(db, `UPDATE ${table} SET failed_attempts=failed_attempts+1,
    locked_until=CASE WHEN failed_attempts+1>=? THEN ? ELSE locked_until END
    WHERE id=? AND locked_until<=? RETURNING failed_attempts`, PORTAL_LOCK_AFTER, now + PORTAL_LOCK_MS, userId, now).first();
}
function equal(a,b) { if(a.length!==b.length)return false; let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0; }
export { equal as samePassword };

/** A starting password that the factory gave (server/portal-access.mjs, "Give portal access") is marked by this prefix
 * on the existing password_salt column, as a staff temporary PIN is marked on pin_salt (SECURITY.md 3.1): no schema
 * change. Signing in with it gives a half-session that can only choose the company's own password
 * (changePortalPassword); after STARTING_VALID_MS from when it was given (the login row's created_at, which a new
 * starting password moves) it no longer signs in at all. SECURITY.md 3.2b. */
export const STARTING = 'temp$', STARTING_VALID_MS = 7 * 86400_000;
export const startingPassword = u => typeof u?.password_salt === 'string' && u.password_salt.startsWith(STARTING);
export const startingExpired = (u, now) => startingPassword(u) && now - u.created_at > STARTING_VALID_MS;
/** SQL condition on a portal user `u` for a session that may use the portal: not still on a starting password. */
export const CHOSEN_PASSWORD_SQL = `substr(u.password_salt,1,${STARTING.length})<>'${STARTING}'`;
export const STARTING_EXPIRED = 'This starting password has expired. Ask the factory for a new one.';

/**
 * Choose your own portal password (POST /api/buyer/password, /api/portal/password): the forced change after signing in
 * with a starting password, and open to any signed-in portal user. The current password is checked through the same
 * counted lock as sign-in (countPortalAttempt), so it is no way around the lock. Every other session of that login ends;
 * this one stays. The audit row says why (a starting password, or the company's own); no password is written anywhere.
 */
export async function changePortalPassword(db, request, kind, session, data, now) {
  if (kind !== 'buyer' && kind !== 'supplier') throw new Error('Unknown portal');
  const users = `${kind}_users`, sessions = `${kind}_sessions`, owners = kind === 'buyer' ? 'buyers' : 'suppliers', ownerColumn = `${kind}_id`;
  keys(data, ['currentPassword', 'newPassword']);
  await throttle(db, request, `${kind}-password`, 30, 15 * 60_000);
  const current = password(data.currentPassword), next = password(data.newPassword);
  // Not the current password, and not it in other capitals or with spaces or dashes added (25 Dec review): a starting
  // password someone else saw must not live on inside the new one.
  const squash = value => value.toLowerCase().replace(/[\s_-]/g, '');
  if (next === current || squash(next).includes(squash(current))) fail(422, 'Choose a password that is different from your current one.');
  const u = await one(db, `SELECT u.*,o.workspace_id FROM ${users} u JOIN ${owners} o ON o.id=u.${ownerColumn} WHERE u.id=?`, session.user_id);
  if (!u) fail(401, kind === 'buyer' ? 'Sign in to the buyer portal.' : 'Sign in to the supplier portal.');
  if (!await countPortalAttempt(db, users, u.id, now)) fail(429, 'Too many incorrect passwords. Try again in 15 minutes.');
  if (!equal(await passwordHash(current, u.password_salt), u.password_hash)) fail(403, 'Your current password is not right.');
  if (startingExpired(u, now)) {
    await db.batch([query(db, `UPDATE ${users} SET failed_attempts=0 WHERE id=?`, u.id), query(db, `DELETE FROM ${sessions} WHERE user_id=?`, u.id)]);
    fail(403, STARTING_EXPIRED);
  }
  const salt = randomHex(16), hash = await passwordHash(next, salt);
  try {
    await db.batch([
      query(db, `UPDATE ${users} SET password_hash=?,password_salt=?,failed_attempts=0,locked_until=0 WHERE id=? AND password_hash=?`, hash, salt, u.id, u.password_hash),
      query(db, "SELECT json('!') WHERE changes()=0"),
      query(db, `DELETE FROM ${sessions} WHERE user_id=? AND token_hash<>?`, u.id, session.token_hash),
      audit(db, { workspace_id: u.workspace_id, user_id: u.id }, `${kind}.password_changed`, u[ownerColumn], { why: startingPassword(u) ? 'starting' : 'own' }, kind, { objectType: kind }),
    ]);
  } catch { fail(409, 'Your password was changed somewhere else. Sign in again.'); }
  return json({ changed: true });
}
export async function throttle(db,request,kind,limit,windowMs) {
  const now=Date.now(); const key=await sha256(`${kind}:${request.headers.get('CF-Connecting-IP')??'local'}`);
  await query(db,'INSERT INTO portal_rate_limits(key,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,expires_at=CASE WHEN expires_at<=? THEN ? ELSE expires_at END',key,now+windowMs,now,now,now+windowMs).run();
  if((await one(db,'SELECT attempts FROM portal_rate_limits WHERE key=?',key)).attempts>limit) fail(429,'Too many attempts. Please wait before trying again.');
}
// chosen: false only for choosing a password; every other route needs a login that is not on a starting password.
async function supplierSession(db,request,{chosen=true}={}) {
  const token=tokenOf(request); if(!token)return null;
  return one(db,`SELECT u.id AS user_id,u.name AS user_name,u.email AS user_email,u.supplier_id,s.workspace_id,s.status,x.token_hash FROM supplier_sessions x JOIN supplier_users u ON u.id=x.user_id JOIN suppliers s ON s.id=u.supplier_id WHERE x.token_hash=? AND x.expires_at>?${chosen?` AND ${CHOSEN_PASSWORD_SQL}`:''}`,await sha256(token),Date.now());
}
export async function supplierPortal(request,env,path) {
  const db=env.DB;const now=Date.now();const data=request.method==='POST'?await readJson(request):null;
  if(path==='/api/portal/config'&&!data) {
    const factories=await all(db,'SELECT name FROM workspaces ORDER BY created_at LIMIT 2');
    return json({factory:factories.length===1?factories[0].name:null,registrationAvailable:factories.length===1,categories:await categories(db)});
  }
  if(path==='/api/portal/register'&&data) {
    keys(data,['id','company','contactName','email','phone','city','categories','password']);
    await throttle(db,request,'register',10,3600_000);
    const factories=await all(db,'SELECT id FROM workspaces ORDER BY created_at LIMIT 2');
    if(factories.length!==1)fail(503,'Supplier registration needs a factory-specific setup. Contact the factory admin.');
    const s=supplierData({name:data.company,...data});const pw=password(data.password);const ids=await categoryIds(db,data.categories);
    // The id is the app's request id (SECURITY.md 3.11). A resend after a lost answer with the same details and the same
    // password (only the person who registered knows it) gets the same answer; any other use of the id is 409.
    const id=data.id===undefined?crypto.randomUUID():recordId(data.id),requestHash=await sha256(JSON.stringify({...s,categories:[...ids].sort()}));
    const saved={pending:true,message:'Registration saved. Sign in to check its status. An admin must approve your company before you can bid.'};
    const replay=async()=>{
      const previous=await one(db,`SELECT s.workspace_id,s.request_hash,s.created_at AS registered_at,u.password_hash,u.password_salt,u.failed_attempts,u.locked_until,u.created_at,
        EXISTS(SELECT 1 FROM supplier_sessions x WHERE x.user_id=u.id) AS signed_in FROM suppliers s LEFT JOIN supplier_users u ON u.supplier_id=s.id WHERE s.id=?`,id);
      if(!previous)return null;
      // As the buyer sign-up: the password is compared only while this can still be the lost answer's retry.
      const same=previous.workspace_id===factories[0].id&&previous.request_hash===requestHash&&previous.password_salt&&retryable(previous,now)&&equal(await passwordHash(pw,previous.password_salt),previous.password_hash);
      if(!same)fail(409,'This registration ID was used for different values.');
      return json(saved);
    };
    const done=await replay();if(done)return done;
    // A company the factory already approved (brought in from a list, or approved before) is not registered again as a
    // second, pending record: the factory gives that company its login (server/portal-access.mjs). SECURITY.md 3.2b.
    if(await companyOnFile(db,factories[0].id,'supplier',s.name))fail(409,'This company is already set up with the factory. Ask the factory purchase team for your portal login.');
    const existing=await one(db,'SELECT id FROM supplier_users WHERE email=?',s.email);
    if(existing)fail(409,'This email is already registered. Sign in or contact the factory admin.');
    if((await one(db,"SELECT COUNT(*) AS n FROM suppliers WHERE workspace_id=? AND status='pending'",factories[0].id)).n>=500)fail(429,'The factory must review waiting registrations before accepting more.');
    const userId=crypto.randomUUID(),salt=randomHex(16),hash=await passwordHash(pw,salt);
    try {await db.batch([query(db,"INSERT INTO suppliers(id,workspace_id,name,contact_name,email,phone,city,website,source_url,status,request_hash,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'','','pending',?,?,?,?)",id,factories[0].id,s.name,s.contact,s.email,s.phone,s.city,requestHash,'supplier:'+userId,now,now),
      ...categoryQueries(db,id,ids),query(db,'INSERT INTO supplier_users(id,supplier_id,email,name,password_hash,password_salt,created_at) VALUES(?,?,?,?,?,?,?)',userId,id,s.email,s.contact,hash,salt,now),
      audit(db,{workspace_id:factories[0].id,user_id:userId},'supplier.registered',id,{categories:ids},'supplier'),
      // The purchase manager approves suppliers, so they are told, as the intake route and a buyer's sign-up do.
      notifyRole(db,factories[0].id,'purchase_manager','supplier.pending','supplier',id,s.name)]);}
    catch {const raced=await replay();if(raced)return raced;fail(409,'The registration could not be saved. This email may already be registered.');}
    return json(saved,201);
  }
  if(path==='/api/portal/login'&&data) {
    keys(data,['email','password']);await throttle(db,request,'login',30,15*60_000);
    const address=email(data.email);const pw=password(data.password);
    const u=await one(db,'SELECT * FROM supplier_users WHERE email=?',address);
    // Counted before the password is compared, atomically with the lock check (SECURITY.md 3.2a); reset only on success.
    if(u&&!await countPortalAttempt(db,'supplier_users',u.id,now))fail(429,'Too many incorrect passwords. Try again in 15 minutes.');
    // Derive even for unknown emails to avoid a cheap timing-based user lookup.
    const derived=await passwordHash(pw,u?.password_salt??'unregistered-supplier');
    if(!u||!equal(derived,u.password_hash))fail(401,'Email and password do not match.');
    // A starting password from the factory: refused once expired (the right password, so the count is cleared), else a
    // half-session that can only choose the company's own password (POST /api/portal/password).
    if(startingExpired(u,now)){await query(db,'UPDATE supplier_users SET failed_attempts=0 WHERE id=?',u.id).run();fail(403,STARTING_EXPIRED);}
    const token=randomHex(32);
    const old=tokenOf(request);
    await db.batch([query(db,'UPDATE supplier_users SET failed_attempts=0,locked_until=0 WHERE id=?',u.id),
      query(db,'DELETE FROM supplier_sessions WHERE expires_at<=? OR token_hash=?',now,old?await sha256(old):''),
      query(db,'INSERT INTO supplier_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)',await sha256(token),u.id,now,now+SESSION_MS)]);
    return json({signedIn:true,...(startingPassword(u)?{mustChangePassword:true}:{})},200,{'Set-Cookie':cookie(request,token)});
  }
  if(path==='/api/portal/logout'&&data) {
    keys(data,[]);const token=tokenOf(request);if(token)await query(db,'DELETE FROM supplier_sessions WHERE token_hash=?',await sha256(token)).run();
    return json({signedOut:true},200,{'Set-Cookie':cookie(request,null)});
  }
  if(path==='/api/portal/password'&&data) {
    const session=await supplierSession(db,request,{chosen:false});
    if(!session)fail(401,'Sign in to the supplier portal.');
    return changePortalPassword(db,request,'supplier',session,data,now);
  }
  const user=await supplierSession(db,request);
  if(!user)fail(401,'Sign in to the supplier portal.');
  if(path==='/api/portal/me'&&!data) {
    const supplier=await supplierView(db,await one(db,'SELECT id,name,contact_name,email,phone,city,status FROM suppliers WHERE id=?',user.supplier_id));
    return json({user:{id:user.user_id,name:user.user_name,email:user.user_email},supplier});
  }
  return supplierOperations(request,env,user,path,data);
}

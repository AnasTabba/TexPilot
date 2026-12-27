import { handleQC, isQCPath, qcErrorBoundary } from './qc.mjs';
import { integrationApi } from './integration.mjs';
/** Shared inventory API: PIN sessions (server/auth.mjs) give identity, D1 supplies durable SQL. */
import { CHOSEN_PIN_SQL, ROLE_PERMISSIONS, SESSION_MS, hashPin, mustChoosePin, nameKey, randomHex, sessionCookie, sessionToken, sha256, staleHash, temporaryPin, validPin, weakPin } from './auth.mjs';
import { adminApi } from './admin.mjs';
import { ErpProblem, audit, role } from './erp-utils.mjs';
import { checkStaffPin } from './pin-check.mjs';
import { deviceHint, pinChangeWhy, sessionsEnded, signInRecord } from './security-events.mjs';
import { supplierPortal } from './supplier-portal.mjs';
import { staffProcurement, approvalHandlers } from './procurement.mjs';
import { receiving } from './receiving.mjs';
import { salesApi } from './sales.mjs';
import { buyerPortalApi } from './buyer-portal.mjs';
import { notificationsApi } from './notify.mjs';
import { approvalsApi } from './governance.mjs';
import { trackingApi } from './tracking.mjs';
import { d1Bucket } from './d1-bucket.mjs';
import { qualityApi, approvalHandlers as qualityHandlers } from './quality.mjs';
import { stockApi, approvalHandlers as stockHandlers } from './stock.mjs';
import { readPhoto } from './photos.mjs';
import { analyticsApi } from './analytics.mjs';
import { dispatchApi, approvalHandlers as dispatchHandlers } from './dispatch.mjs';
import { buyerRatingsApi } from './buyer-ratings.mjs';
import { chatApi } from './chat.mjs';
import { rollsApi } from './rolls.mjs';
import { importApi } from './import-lists.mjs';
import { portalAccessApi } from './portal-access.mjs';
const erp = { admin: adminApi, analytics: analyticsApi, notifications: notificationsApi, sales: salesApi, products: salesApi, shipments: trackingApi, tracking: trackingApi, qc: qualityApi, stock: stockApi, dispatch: dispatchApi, 'buyer-ratings': buyerRatingsApi, chat: chatApi, import: importApi, 'portal-access': portalAccessApi };
erp.approvals = (rq, env, m, p, d) => approvalsApi(rq, env, m, p, d, { ...approvalHandlers, ...qualityHandlers, ...stockHandlers, ...dispatchHandlers });
const STAGES = ['raw', 'wip', 'finished', 'cops'];
const uuid = () => crypto.randomUUID();
class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new Problem(status, message); };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
});
function text(value, label, min = 1, max = 200) {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max || /[\u0000-\u0008]/.test(value)) fail(422, `${label} must contain ${min}–${max} characters.`);
  return value.trim();
}
function id(value) {
  const result = text(value, 'Record ID', 36, 36);
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(result)) fail(422, 'Use a valid record ID.');
  return result;
}
function keys(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) fail(422, 'Unexpected request fields. Refresh the app and try again.');
}
async function body(request) {
  if (!request.headers.get('Content-Type')?.includes('application/json')) fail(415, 'Send JSON.');
  const reader = request.body?.getReader();
  const chunks = []; let length = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 65536) { await reader.cancel(); fail(413, 'The request is too large.'); }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(length); let position = 0;
  for (const chunk of chunks) { bytes.set(chunk, position); position += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { fail(400, 'The request is not valid JSON.'); }
}
const rows = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
const statement = (db, sql, ...args) => db.prepare(sql).bind(...args);
// Admins can do everything; everyone else needs the permission an admin gave them. Scanning needs none.
const allow = (member, permission, what) => { if (!member.admin && !member.permissions.includes(permission)) fail(403, `You don't have permission to ${what}. Ask an admin.`); };
// Quality inspectors record inspections, photos and issues through /api/erp/qc/*, and the purchase manager registers arrivals as QC lots; the old stock writes stay for admins and supervisors.
const useQc = (member, role, what) => { if (member.role === role) fail(403, `${what} now goes through the lot inspection flow. The old stock record is read-only for your role.`); };
const adminOnly = member => { if (!member.admin) fail(403, 'Only an admin can do this.'); };

async function snapshot(db, member) {
  const w = member.workspace_id;
  const [workspace, products, lots, balances, movements, members, inspections, qualityEvents, photos, pending, qcArrivals, arrivals] = await Promise.all([
    first(db, 'SELECT * FROM workspaces WHERE id=?', w),
    rows(db, 'SELECT * FROM products WHERE workspace_id=? ORDER BY name', w),
    // Opening stock (server/opening-stock.mjs) is marked on its batch, with when and by whom it came in: the batch page
    // and Analytics' stock age must know it even when its movement is older than the latest 100. The import writes the
    // lot and its one movement with the same time, so the join finds that movement through the workspace-time index.
    rows(db, `SELECT l.*,m.created_at AS opening_at,m.actor_name AS opening_by FROM lots l
      LEFT JOIN movements m ON m.workspace_id=l.workspace_id AND m.created_at=l.created_at AND m.lot_id=l.id AND m.request_hash LIKE 'source:opening:%'
      WHERE l.workspace_id=? ORDER BY l.created_at DESC,l.id DESC`, w),
    rows(db, 'SELECT b.* FROM balances b JOIN lots l ON l.id=b.lot_id WHERE l.workspace_id=?', w),
    rows(db, 'SELECT * FROM movements WHERE workspace_id=? ORDER BY created_at DESC,id DESC LIMIT 100', w),
    rows(db, "SELECT name,portal_role AS role,created_at AS joined_at FROM users WHERE workspace_id=? AND status='active' AND deactivated_at IS NULL AND portal_role IS NOT NULL ORDER BY created_at", w),
    rows(db, 'SELECT * FROM inspections WHERE workspace_id=? ORDER BY created_at DESC LIMIT 100', w),
    rows(db, 'SELECT * FROM quality_events WHERE workspace_id=? ORDER BY created_at DESC LIMIT 100', w),
    rows(db, 'SELECT id,lot_id,content_type,size,actor_name,created_at FROM inspection_photos WHERE workspace_id=? ORDER BY created_at DESC LIMIT 100', w),
    // Admins see how many account requests are waiting for them.
    member.admin ? first(db, "SELECT COUNT(*) AS n FROM users WHERE workspace_id=? AND status='pending' AND deactivated_at IS NULL", w).then(row => row.n) : 0,
    // Arrivals registered from Incoming stock wait for QC before they become stock; Stock lists them under Needs QC.
    // An unfinished draft (e.g. its photo failed) keeps the arrival listed so the inspection can be resumed.
    rows(db, `SELECT l.id,l.product_id,l.reference,l.unit,l.arrived_at,o.open_milli+COALESCE(d.accepted_milli+d.rejected_milli,0) AS open_milli,s.name AS supplier_name,
      d.id AS draft_id,d.accepted_milli AS draft_accepted,d.rejected_milli AS draft_rejected
      FROM qc_lots l JOIN qc_lot_open o ON o.lot_id=l.id JOIN suppliers s ON s.id=l.supplier_id
      LEFT JOIN qc_inspections d ON d.id=(SELECT id FROM qc_inspections WHERE lot_id=l.id AND status='draft' ORDER BY created_at DESC LIMIT 1)
      WHERE l.workspace_id=? AND (l.status='awaiting_inspection' OR d.id IS NOT NULL) ORDER BY l.arrived_at DESC LIMIT 200`, w),
    // What arrived at the gate in the last eight days, decided or not: Home's "Last 7 days" (src/home-week.ts).
    rows(db, 'SELECT quantity_milli,unit,arrived_at FROM qc_lots WHERE workspace_id=? AND arrived_at>=? ORDER BY arrived_at DESC LIMIT 500', w, Date.now() - 8 * 86_400_000),
  ]);
  return { workspace, member, products, lots, balances, movements, members, inspections, qualityEvents, photos, pending, qcArrivals, arrivals, serverTime: Date.now(), backend: 'Yarnflow / Cloudflare D1' };
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const db = env.DB;
  if (!db) fail(503, 'The shared database is not connected. No stock was saved.');
  if (!['GET', 'POST'].includes(request.method)) fail(405, 'Method not allowed.');
  if (path.startsWith('/api/integration/v1/')) return integrationApi(request, env, path);
  if (request.method === 'POST') {
    const origin = request.headers.get('Origin');
    if (origin !== url.origin || request.headers.get('Sec-Fetch-Site') === 'cross-site') fail(403, 'Open Yarnflow directly before saving.');
  }
  if (path.startsWith('/api/auth/')) return authRoute(request, env, path);
  if (path.startsWith('/api/portal/')) return supplierPortal(request, env, path);
  if (path.startsWith('/api/buyer/')) return buyerPortalApi(request, env, path);
  const member = await currentMember(db, request);
  if (!member) fail(401, 'Sign in with your name and PIN.');
  const userId = member.user_id;
  if (request.method === 'GET' && path === '/api/workspace') return json(await snapshot(db, member));
  if (path.startsWith('/api/photos/')) {
    if (request.method !== 'GET') fail(405, 'Method not allowed.');
    const photo = await first(db, 'SELECT * FROM inspection_photos WHERE id=? AND workspace_id=?', id(path.slice('/api/photos/'.length)), member.workspace_id);
    if (!photo) fail(404, 'This photo was not found in your workspace.');
    if (!env.BUCKET) fail(503, 'Photo storage is unavailable.');
    const object = await env.BUCKET.get(photo.object_key);
    if (!object) fail(404, 'The photo object could not be found.');
    return new Response(object.body, { headers: { 'Content-Type': photo.content_type, 'Cache-Control': 'private,no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  if (path === '/api/photos' && request.method === 'POST') {
    allow(member, 'inspect', 'record inspections'); useQc(member, 'quality_inspector', 'Inspection photos');
    if (!env.BUCKET) fail(503, 'Photo storage is unavailable. The inspection note is saved; retry the photo after reconnecting.');
    const { form, bytes, type, digest } = await readPhoto(request);
    const inspectionId = id(form.get('inspectionId'));
    const inspection = await first(db, 'SELECT * FROM inspections WHERE id=? AND workspace_id=?', inspectionId, member.workspace_id);
    if (!inspection) fail(404, 'Save an inspection in your workspace before attaching a photo.');
    const previous = await first(db, 'SELECT * FROM inspection_photos WHERE id=?', inspectionId);
    if (previous) { if (previous.content_hash !== digest) fail(409, 'This inspection already has a different photo. Create another inspection to preserve the evidence.'); return json({ id: inspectionId }); }
    const key = `${member.workspace_id}/${inspectionId}/${digest}`;
    await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: type } });
    try { await statement(db, 'INSERT INTO inspection_photos(id,workspace_id,lot_id,object_key,content_type,content_hash,size,actor_name,created_at) VALUES(?,?,?,?,?,?,?,?,?)', inspectionId, member.workspace_id, inspection.lot_id, key, type, digest, bytes.length, member.name, Date.now()).run(); }
    catch (error) {
      const raced = await first(db, 'SELECT * FROM inspection_photos WHERE id=?', inspectionId);
      if (raced?.content_hash === digest) return json({ id: inspectionId });
      await env.BUCKET.delete(key);
      fail(409, 'Another photo was attached first. Create another inspection to preserve both photos.');
    }
    return json({ id: inspectionId }, 201);
  }
  if (path === '/api/erp/qc/photos' && request.method === 'POST') return qualityApi(request, env, member, path, null);
  if (path === '/api/erp/chat/photos' && request.method === 'POST') return chatApi(request, env, member, path, null);
  // Roll inspections read their own larger body (thumbnails), so they are routed before the 64 KB JSON read.
  if (path === '/api/rolls' || path.startsWith('/api/rolls/')) return rollsApi(request, env, member, path, url);
  const data = request.method === 'POST' ? await body(request) : null;
  const w = member.workspace_id;
  if (path === '/api/erp/inbound' || path.startsWith('/api/erp/receipts')) return receiving(request, env, member, path, data);
  if (path.startsWith('/api/erp/')) return (Object.hasOwn(erp, path.split('/')[3]) ? erp[path.split('/')[3]] : staffProcurement)(request, env, member, path, data);
  if (/^\/api\/lots\/[^/]+\/evidence$/.test(path) && request.method === 'GET') {
    const lotId = id(path.split('/')[3]);
    if (!await first(db, 'SELECT id FROM lots WHERE id=? AND workspace_id=?', lotId, w)) fail(404, 'This batch was not found in your workspace.');
    const offset = Math.max(0, Math.min(1000000, Math.floor(Number(url.searchParams.get('offset')) || 0)));
    const [inspections, qualityEvents, photos] = await Promise.all([
      rows(db, 'SELECT * FROM inspections WHERE workspace_id=? AND lot_id=? ORDER BY created_at DESC,id DESC LIMIT 100 OFFSET ?', w, lotId, offset),
      rows(db, 'SELECT * FROM quality_events WHERE workspace_id=? AND lot_id=? ORDER BY created_at DESC,id DESC LIMIT 100 OFFSET ?', w, lotId, offset),
      rows(db, 'SELECT id,lot_id,content_type,size,actor_name,created_at FROM inspection_photos WHERE workspace_id=? AND lot_id=? ORDER BY created_at DESC,id DESC LIMIT 100 OFFSET ?', w, lotId, offset),
    ]);
    return json({ inspections, qualityEvents, photos, nextOffset: [inspections, qualityEvents, photos].some(items => items.length === 100) ? offset + 100 : null });
  }
  if (path === '/api/products' && data) {
    const intervention = role(member, data, 'supervisor', 'purchase_manager'); keys(data, ['id', 'sku', 'name', 'barcode', 'productType', 'interventionReason']);
    const item = { id: data.id === undefined ? uuid() : id(data.id), sku: text(data.sku, 'SKU', 1, 80), name: text(data.name, 'Material name', 2, 160), barcode: data.barcode ? text(data.barcode, 'Barcode', 1, 120) : null, product_type: data.productType == null ? null : text(data.productType, 'Product type', 1, 60) };
    // The id is the app's request id (SECURITY.md 3.11). products has no creator column, so who added it is read from
    // its product.created audit row, written in the same batch: the same person's resend with the same values gets
    // the saved material back; any other use of the id is 409 and never names it.
    const replay = async () => {
      const saved = await first(db, 'SELECT * FROM products WHERE id=?', item.id);
      if (!saved) return null;
      const mine = saved.workspace_id === w && await first(db, "SELECT 1 AS ok FROM erp_audit_events WHERE workspace_id=? AND action='product.created' AND record_id=? AND actor_id=?", w, item.id, userId);
      if (!mine || saved.sku !== item.sku || saved.name !== item.name || saved.barcode !== item.barcode || saved.product_type !== item.product_type) fail(409, 'This request ID was already used for different values.');
      return json(item);
    };
    const done = await replay(); if (done) return done;
    try {
      await db.batch([statement(db, 'INSERT INTO products(id,workspace_id,sku,name,barcode,product_type,created_at) VALUES(?,?,?,?,?,?,?)', item.id, w, item.sku, item.name, item.barcode, item.product_type, Date.now()),
        audit(db, member, 'product.created', item.id, { name: item.name, sku: item.sku }, 'staff', { objectType: 'product', intervention })]);
    } catch { const raced = await replay(); if (raced) return raced; fail(409, 'That SKU or barcode already exists in this workspace.'); }
    return json(item, 201);
  }
  if (path === '/api/lots' && data) fail(410, 'Batches are created when the supervisor records finished goods or accepts an inspection report. Use POST /api/erp/stock/finished.');
  if (path === '/api/movements' && data?.action === 'receive') fail(410, 'Raw stock is received when the supervisor accepts an inspection report. Use POST /api/erp/qc/reports/decide.');
  // Dispatch is no longer a movement write: POST /api/erp/dispatch/request, then a dispatched status deducts stock (spec 4.10.6). A dispatch posted here falls through to 404.
  if (path === '/api/movements' && data && data.action !== 'dispatch') fail(410, 'Stock changes now go through the supervisor: POST /api/erp/stock/finished or /api/erp/stock/adjustments. Raw stock is received when the supervisor accepts an inspection report.');
  if (path === '/api/reversals' && data) fail(410, 'Reversals are closed. Record a reasoned stock adjustment with POST /api/erp/stock/adjustments.');
  if (path === '/api/quality' && data) fail(410, 'QC decisions are made on the inspection report. Use POST /api/erp/qc/reports/decide or /api/erp/qc/rejections/decide.');
  if (path === '/api/inspections' && data) {
    allow(member, 'inspect', 'record inspections'); useQc(member, 'quality_inspector', 'Inspections'); keys(data, ['id', 'lotId', 'labelText', 'note', 'result']);
    const inspectionId = id(data.id); const lotId = id(data.lotId);
    if (!await first(db, 'SELECT id FROM lots WHERE id=? AND workspace_id=?', lotId, w)) fail(404, 'Lot not found.');
    const labelText = text(data.labelText ?? '', 'Care label', 0, 4000);
    const note = text(data.note, 'Inspection note', 3, 2000);
    const result = data.result ?? null;
    if (result && (typeof result !== 'object' || !['PASS', 'FLAG', 'INSUFFICIENT_EVIDENCE'].includes(result.verdict) || typeof result.scan_id !== 'string' || typeof result.model_version !== 'string' || /stub/i.test(result.model_version))) fail(422, 'A real TexPilot result is required. Manual inspection is also available.');
    // A retry (an answer lost, the note sent again) returns the saved note: same id, same person, same workspace and values.
    // Anything else with that id is 409, and never names the saved note. The id is a global key, so another factory's id is 409 too.
    const resultJson = result ? JSON.stringify(result) : null;
    const replay = async () => {
      const saved = await first(db, 'SELECT * FROM inspections WHERE id=?', inspectionId);
      if (!saved) return null;
      if (saved.workspace_id !== w || saved.actor !== userId || saved.lot_id !== lotId || saved.label_text !== labelText || saved.note !== note || saved.result_json !== resultJson)
        fail(409, 'This request ID was already used for a different inspection note.');
      return json({ id: inspectionId, qualityChanged: false });
    };
    const done = await replay(); if (done) return done;
    try {
      await statement(db, 'INSERT INTO inspections(id,workspace_id,lot_id,label_text,note,source,result_json,actor,actor_name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        inspectionId, w, lotId, labelText, note, result ? 'client-texpilot' : 'manual', resultJson, userId, member.name, Date.now()).run();
    } catch (error) { const raced = await replay(); if (raced) return raced; throw error; }
    return json({ id: inspectionId, qualityChanged: false }, 201);
  }
  if (path === '/api/lookup' && request.method === 'GET') {
    const code = text(url.searchParams.get('code'), 'Barcode', 1, 200);
    const lotCode = code.startsWith('YF:') ? code.slice(3) : code;
    const exact = await first(db, 'SELECT id FROM lots WHERE workspace_id=? AND (id=? OR batch=?)', w, lotCode, code);
    if (code.startsWith('YF:') && !exact) fail(404, 'This lot is not in your workspace.');
    if (exact && code.startsWith('YF:')) return json({ lotId: exact.id });
    const matches = await rows(db, `SELECT l.id,l.batch,p.name,p.sku,l.quality FROM lots l JOIN products p ON p.id=l.product_id WHERE l.workspace_id=? AND (p.barcode=? OR p.sku=? OR l.batch=?) ORDER BY l.created_at DESC LIMIT 100`, w, code, code, code);
    if (!matches.length) fail(404, 'No matching lot. Add the material and batch first, or check the code.');
    return json(matches.length === 1 ? { lotId: matches[0].id } : { lots: matches });
  }
  if (path === '/api/movements' && request.method === 'GET') {
    const offset = Math.max(0, Math.min(1000000, Number(url.searchParams.get('offset')) || 0));
    return json({ movements: await rows(db, 'SELECT * FROM movements WHERE workspace_id=? ORDER BY created_at DESC,id DESC LIMIT 100 OFFSET ?', w, offset) });
  }
  if (path === '/api/export' && request.method === 'GET') {
    adminOnly(member);
    const state = await snapshot(db, member);
    const offset = Math.max(0, Math.min(1000000, Number(url.searchParams.get('offset')) || 0));
    const [history, inspections, qualityEvents, photos] = await Promise.all([
      rows(db, 'SELECT * FROM movements WHERE workspace_id=? ORDER BY created_at ASC,id ASC LIMIT 1000 OFFSET ?', w, offset),
      rows(db, 'SELECT * FROM inspections WHERE workspace_id=? ORDER BY created_at ASC,id ASC LIMIT 1000 OFFSET ?', w, offset),
      rows(db, 'SELECT * FROM quality_events WHERE workspace_id=? ORDER BY created_at ASC,id ASC LIMIT 1000 OFFSET ?', w, offset),
      rows(db, 'SELECT * FROM inspection_photos WHERE workspace_id=? ORDER BY created_at ASC,id ASC LIMIT 1000 OFFSET ?', w, offset),
    ]);
    return json({ ...state, movements: history, inspections, qualityEvents, photos, exportedAt: new Date().toISOString(), nextOffset: [history, inspections, qualityEvents, photos].some(items => items.length === 1000) ? offset + 1000 : null });
  }
  if (path === '/api/model' && request.method === 'GET') {
    if (!env.TEXPILOT_API_URL) return json({ ready: false, reason: 'The trained TexPilot model is not deployed. Barcode scanning and manual inspection work independently.' });
    try {
      // Workers accept only redirect 'follow' or 'manual'; 'error' throws there, so every check read "could not be reached".
      const response = await fetch(new URL('/api/v1/model', env.TEXPILOT_API_URL), { signal: AbortSignal.timeout(8000), redirect: 'manual' });
      if (!response.ok) fail(503, 'The model server is unavailable.');
      return json(await response.json());
    } catch { return json({ ready: false, reason: 'The configured model server could not be reached.' }); }
  }
  if (path === '/api/integrations/inventree' && request.method === 'GET') {
    adminOnly(member);
    if (!env.INVENTREE_URL || !env.INVENTREE_TOKEN) return json({ connected: false, reason: 'InvenTree is not deployed or connected. This workspace currently uses the Yarnflow shared ledger.' });
    try {
      const endpoint = new URL('/api/part/?limit=1', env.INVENTREE_URL);
      if (endpoint.protocol !== 'https:') fail(503, 'InvenTree needs an HTTPS origin.');
      const response = await fetch(endpoint, { headers: { Authorization: `Token ${env.INVENTREE_TOKEN}` }, redirect: 'error', signal: AbortSignal.timeout(8000) });
      return json({ connected: response.ok, status: response.status, mode: 'connection-check-only', stockAuthority: 'Yarnflow shared ledger' });
    } catch { return json({ connected: false, reason: 'The configured InvenTree API could not be reached.' }); }
  }
  fail(404, 'API route not found.');
}


// A session row for a person who may still be signing in; chosenPin limits it to people who are not
// waiting to replace a temporary PIN. Such a session can only change its PIN or sign out (POST /api/auth/pin).
async function sessionUser(db, request, { chosenPin = true } = {}) {
  const token = sessionToken(request);
  if (!token) return null;
  const hash = await sha256(token);
  const user = await first(db, `SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.status='active' AND u.deactivated_at IS NULL AND u.removed_at IS NULL AND u.portal_role IS NOT NULL${chosenPin ? ` AND ${CHOSEN_PIN_SQL}` : ''}`, hash, Date.now());
  return user ? { user, hash } : null;
}
async function currentMember(db, request) {
  const user = (await sessionUser(db, request))?.user;
  if (!user) return null;
  return { user_id: user.id, workspace_id: user.workspace_id, name: user.name, role: user.portal_role, admin: user.portal_role === 'admin', permissions: ROLE_PERMISSIONS[user.portal_role] };
}
const LOGIN_FAILURES = 30, LOGIN_WINDOW_MS = 15 * 60_000;
const pinOf = (value, label = 'The PIN') => { if (!validPin(value)) fail(422, `${label} must be exactly 4 digits.`); return value; };
/** Sign in, sign out, change your own PIN, and the names shown on the sign-in screen. */
async function authRoute(request, env, path) {
  const db = env.DB;
  if (path === '/api/auth/session' && request.method === 'GET') {
    const member = await currentMember(db, request);
    if (!member) fail(401, 'Sign in with your name and PIN.');
    return json({ name: member.name, role: member.role });
  }
  if (path === '/api/auth/people' && request.method === 'GET') {
    const [workspace, people] = await Promise.all([first(db, 'SELECT name FROM workspaces ORDER BY created_at LIMIT 1'), rows(db, "SELECT name,portal_role AS role FROM users WHERE status='active' AND deactivated_at IS NULL AND removed_at IS NULL AND portal_role IS NOT NULL ORDER BY name COLLATE NOCASE")]);
    return json({ workspace: workspace?.name ?? 'Yarnflow', people });
  }
  if (path === '/api/auth/logout' && request.method === 'POST') {
    const token = sessionToken(request);
    if (token) await statement(db, 'DELETE FROM sessions WHERE token_hash=?', await sha256(token)).run();
    return json({ signedOut: true }, 200, { 'Set-Cookie': sessionCookie(request, null) });
  }
  const data = request.method === 'POST' ? await body(request) : null;
  if (path === '/api/auth/login' && data) {
    keys(data, ['name', 'pin']);
    const pin = pinOf(data.pin);
    // Name variants ("  ANAS ") resolve to the same row, so they share one lockout count.
    const name = nameKey(text(data.name, 'Name', 1, 60)), now = Date.now();
    // One network address may fail 30 times in 15 minutes, across all names (a guess at every name
    // in turn would otherwise get 4 tries per name per lock). Only failures count, so a whole shift
    // signing in from the factory's one address is never held up.
    const address = await sha256(`staff-login:${request.headers.get('CF-Connecting-IP') ?? 'local'}`);
    const seen = await first(db, 'SELECT attempts,expires_at FROM portal_rate_limits WHERE key=?', address);
    if (seen && seen.expires_at > now && seen.attempts >= LOGIN_FAILURES) fail(429, 'Too many attempts. Please wait before trying again.');
    const failed = () => statement(db, 'INSERT INTO portal_rate_limits(key,attempts,expires_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,expires_at=CASE WHEN expires_at<=? THEN ? ELSE expires_at END',
      address, now + LOGIN_WINDOW_MS, now, now, now + LOGIN_WINDOW_MS).run();
    const user = await first(db, 'SELECT * FROM users WHERE name_key=?', name);
    if (!user) { await failed(); fail(401, 'That name and PIN do not match.'); }
    // The wrong PIN's row carries the coarse device hint (phone or computer, browser family), never the address.
    const check = await checkStaffPin(db, user, pin, now, 'sign-in', deviceHint(request));
    if (!check.ok) { await failed(); fail(check.locked ? 429 : 401, check.message); }
    if (user.removed_at !== null) fail(403, 'This account was removed. Ask an admin to restore it.');
    if (user.deactivated_at !== null) fail(403, 'This account is deactivated. Ask an admin.');
    if (user.portal_role === null) fail(403, 'An admin must assign your role first.');
    if (user.status !== 'active') fail(403, 'An admin still needs to approve your account.');
    // A PIN that must be replaced is kept but marked temporary; a stale hash is rewritten as PBKDF2.
    // Both rewrites are guarded by the old hash, so a concurrent admin reset wins.
    const mustChange = mustChoosePin(user, pin);
    const rewrite = mustChange && !temporaryPin(user) ? await hashPin(pin, { temporary: true, env })
      : staleHash(user, env) ? await hashPin(pin, { temporary: temporaryPin(user), env }) : null;
    const token = randomHex(32);
    await db.batch([
      ...(rewrite ? [statement(db, 'UPDATE users SET pin_salt=?,pin_hash=? WHERE id=? AND pin_hash=?', rewrite.salt, rewrite.hash, user.id, user.pin_hash)] : []),
      statement(db, 'DELETE FROM sessions WHERE expires_at<?', now),
      statement(db, 'INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)', await sha256(token), user.id, now + SESSION_MS, now),
      signInRecord(db, user, request, { mustChangePin: mustChange, now }),
    ]);
    return json({ name: user.name, mustChangePin: mustChange }, 200, { 'Set-Cookie': sessionCookie(request, token) });
  }
  if (path === '/api/auth/pin' && data) {
    // Your own new PIN. Works for a session that is waiting to replace a temporary PIN, and for anyone signed in.
    keys(data, ['currentPin', 'newPin']);
    const session = await sessionUser(db, request, { chosenPin: false });
    if (!session) fail(401, 'Sign in with your name and PIN.');
    const currentPin = pinOf(data.currentPin, 'Your current PIN'), newPin = pinOf(data.newPin, 'The new PIN');
    const now = Date.now(), check = await checkStaffPin(db, session.user, currentPin, now, 'pin-change', deviceHint(request));
    if (!check.ok) fail(check.locked ? 429 : 403, check.locked ? check.message : 'Your current PIN is not right.');
    if (newPin === currentPin) fail(422, 'Choose a PIN that is different from your current one.');
    if (weakPin(newPin)) fail(422, 'That PIN is too easy to guess. Avoid repeated digits, runs like 1234 and common PINs.');
    const { salt, hash } = await hashPin(newPin, { env });
    const user = session.user, member = { workspace_id: user.workspace_id, user_id: user.id, role: user.portal_role };
    try {
      await db.batch([
        statement(db, 'UPDATE users SET pin_salt=?,pin_hash=?,failed_attempts=0,locked_until=0 WHERE id=? AND pin_hash=?', salt, hash, user.id, user.pin_hash),
        statement(db, "SELECT json('!') WHERE changes()=0"),
        // Every other device signs in again with the new PIN; this one stays signed in (counted first, as its own event).
        sessionsEnded(db, user, 'pin-change', { keep: session.hash, now }),
        statement(db, 'DELETE FROM sessions WHERE user_id=? AND token_hash<>?', user.id, session.hash),
        // Forced (a PIN set by an admin, the seed's starting PIN, or one on the weak list) or chosen freely.
        audit(db, member, 'user.pin_changed', user.id, { why: pinChangeWhy(user, currentPin) }),
      ]);
    } catch { fail(409, 'Your PIN was changed somewhere else. Sign in again.'); }
    return json({ changed: true });
  }
  fail(404, 'API route not found.');
}

/** Whether this request comes from a signed-in person (the scanner pass-through asks before forwarding). */
export async function signedIn(request, env) {
  return !!env.DB && !!await currentMember(env.DB, request);
}

export async function inventoryApi(request, env) {
  // QC owns its boundary before DB, session lookup and any generic parser.
  if (isQCPath(new URL(request.url).pathname)) return qcErrorBoundary(request, async () => {
    if (!env.DB) throw Object.assign(new Error('QC unavailable'), { code: 'SERVICE_UNAVAILABLE' });
    const token = sessionToken(request), sessionHash = token ? await sha256(token) : null;
    const now = typeof env.QC_NOW === 'function' ? env.QC_NOW() : Date.now();
    const row = sessionHash ? await first(env.DB, `SELECT u.*,s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.status='active' AND u.deactivated_at IS NULL AND u.removed_at IS NULL AND u.portal_role IS NOT NULL AND ${CHOSEN_PIN_SQL}`, sessionHash, now) : null;
    const auth = row ? { user_id: row.id, workspace_id: row.workspace_id, name: row.name, role: row.portal_role, session_hash: sessionHash, session_expires_at: row.session_expires_at, auth_epoch: row.pin_hash } : null;
    const qcEnv = !env.BUCKET ? { ...env, BUCKET: d1Bucket(env.DB) } : env;
    return handleQC(request, qcEnv, auth);
  });
  // Without an R2 binding, photos live in D1 (server/d1-bucket.mjs).
  if (!env.BUCKET && env.DB) env = { ...env, BUCKET: d1Bucket(env.DB) };
  try { return await route(request, env); } catch (error) {
    if (error instanceof Problem || error instanceof ErpProblem) return json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, error.status);
    console.error('Inventory request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'The server could not complete this request. No success was confirmed. Refresh and try again.' }, 500);
  }
}

## P1 / B2 — Inspection required before production or dispatch

**Current behaviour**

There is **no universal inspection gate**. `POST /api/erp/stock/finished` creates finished stock with `quality='approved'` without an inspection record. It can subsequently enter the dispatch workflow.

The raw QC intake flow does require an existing, pending inspection report before acceptance creates approved raw stock. Production and dispatch check the lot’s approval flag and stock balance, rather than independently requiring inspection evidence. The newer `qc-store.mjs` workflow does not write inventory approval or stock.

**Evidence**

- `server/stock.mjs:220` — `"VALUES(?,?,?,?,'','approved',?,'finished','production')"` — finished-goods entry directly creates an approved lot.
- `server/quality.mjs:336` — `"if (!inspection) fail(404, 'Inspection not found.');"` — report acceptance requires an inspection.
- `server/quality.mjs:337` — `"if (inspection.report_status !== 'pending') fail(409, 'This report was already decided or has nothing to accept.');"`
- `server/quality.mjs:53` — `"VALUES(?,?,?,?,?,'approved',?,'raw','qc_lot')"` — accepting the report creates approved raw inventory.
- `server/stock.mjs:244` — `"if (lot.quality !== 'approved') fail(409, 'Only QC-approved stock can go to production.');"`
- `server/dispatch.mjs:97` — `"if (lot.quality !== 'approved') fail(409, 'A batch may be dispatched only after QC approves it.');"`
- `drizzle/0000_inventory.sql:94` — `"SELECT 1 FROM lots WHERE id=NEW.lot_id AND quality='approved'"` — original dispatch trigger checks approval, not inspections.
- `drizzle/0003_purchase_receipts.sql:30` — `"WHERE (NEW.action='dispatch' OR (NEW.action='transfer' AND NEW.from_stage='raw'))"` — the replacement trigger extends that approval check to raw production transfers.
- `server/qc-store.mjs:102` — `"No stock/receipts/claims/v1 writes."`

**Audit finding: Partially** — finished stock can be approved and dispatched without inspection; raw stock received through report acceptance already requires one.

## P2 / B3 — Stock movement reversals and downstream checks

**Current behaviour**

Reversals create compensating ledger entries. Checks differ by route; there is no general downstream dispatch/invoice dependency gate.

| POST route | Current checks |
|---|---|
| `/api/erp/stock/transfers/reverse` | Supervisor/reverse permission or admin intervention; workspace, supported transfer type, replay and duplicate checks. Destination must still hold sufficient grams. No explicit dispatch or invoice lookup. |
| `/api/erp/stock/batches/reverse` | Same authorization and replay checks; accepts finished-entry receipts only. Rejects any other movement on that lot with `reverses IS NULL`; requires sufficient finished grams/cartons/cones. |
| `/api/erp/receipts/reverse` | Supervisor or admin intervention; receipt workspace and duplicate/replay checks. Deducts raw stock; database balance constraints reject insufficient stock. No downstream dispatch/invoice lookup. |
| `/api/erp/qc/reports/undo` | Reverses stock when undoing an accepted report. Refuses if **any later ledger movement** exists for the lot. |
| `/api/erp/qc/rejections/undo` | Reverses stock for a dismissed rejection accepted with deviation, using the same later-movement check. Confirmed rejection undo also checks for claims. |
| `/api/erp/dispatch/dispatched/reverse` | Dispatcher or admin intervention; must be dispatched, not delivered, with a matching sale dispatch and no previous reversal. Restores finished stock and recounts the order. No invoice lookup. |

`/api/erp/stock/adjustments` also supports compensating an applied adjustment. It checks the same lot/stage, duplicate full compensation, available balance and approval threshold, but creates a new adjustment rather than a movement linked through `movements.reverses`. Legacy `/api/reversals` is closed.

**Evidence**

- `server/stock-ledger.mjs:19` — `"VALUES(?,?,?,'reverse',?,?,?,?,?,?,?,?,?,?,?)"` — inserts a new reversal movement.
- `server/stock-ledger.mjs:26` — `"return member.permissions?.includes('reverse') && !member.admin ? null : role(member, data, roleName);"`
- `server/stock.mjs:146` — `"Only a production or finishing transfer can be reversed here."`
- `server/stock.mjs:149` — `"SELECT id FROM movements WHERE lot_id=? AND id!=? AND reverses IS NULL"` — batch reversal’s movement-history check.
- `server/stock.mjs:158` — `"grams>=? AND cartons>=? AND cones>=?"` — transactional destination-balance guard.
- `server/receiving.mjs:7` — `"lotId,-grams,-cartons,-cones"` — receipt reversal deducts the original raw quantities.
- `drizzle/0000_inventory.sql:45` — `"grams INTEGER NOT NULL DEFAULT 0 CHECK(grams >= 0 AND grams <= 9000000000000)"` — negative balances abort.
- `server/quality.mjs:141` — `"SELECT 1 AS moved FROM movements WHERE lot_id=? AND rowid>? LIMIT 1"` — QC undo checks later ledger movements.
- `server/quality.mjs:519` — `"inspection.dismiss_outcome === 'accept_with_deviation') stock = await receiptReversal"` — deviation undo uses that guard.
- `server/dispatch.mjs:309` — `"if (row.status === 'delivered') fail(409, 'A delivered dispatch cannot be undone.');"`
- `server/dispatch.mjs:320` — `"deltas: [{ stage: 'finished', grams: sale.grams, cartons: sale.cartons, cones: sale.cones }]"` — dispatch reversal restores stock.
- `server/stock.mjs:321` — `"A reversal must target the same batch and stage."`
- `server/stock.mjs:325` — `"if (deltaGrams < 0 && await balanceOf(db, lotId, data.stage) + deltaGrams < 0) fail(409, NEGATIVE);"`
- `server/inventory.mjs:172` — `"Reversals are closed. Record a reasoned stock adjustment with POST /api/erp/stock/adjustments."`

**Audit finding: Partially** — some routes already block later movements; others rely on aggregate balances or delivery status. Invoice existence is not a general reversal blocker.

## P3 / B4 — Same person submitting and accepting a report

**Current behaviour**

**Yes, an admin can submit and accept the same inspection**, supplying `interventionReason` for each action. There is no submitter/creator-versus-acceptor identity check.

An unchanged ordinary role cannot perform both actions: submission requires `quality_inspector`, while acceptance requires `supervisor`. These are role checks, not maker-checker checks.

For these report routes, an intervention reason is free text with **5–1,000 characters after trimming**. It is not restricted to a predefined list.

**Evidence**

- `server/quality.mjs:277` — `"const intervention = role(member, data, 'quality_inspector');"` — submission authorization.
- `server/quality.mjs:330` — `"const intervention = role(member, data, 'supervisor');"` — acceptance authorization.
- `server/erp-utils.mjs:55` — `"if (member.role !== 'admin') fail(403, 'Your role cannot do this. Ask an admin.');"`
- `server/erp-utils.mjs:56` — `"return reason(data?.interventionReason, 'Intervention reason');"` — admin override.
- `server/erp-utils.mjs:52` — `"export const reason = (value, label = 'Reason') => multiline(value, label, 5, 1000);"`
- `server/quality.mjs:39` — `"decided_by=?,decided_at=?,updated_at=? WHERE id=?"` — decision update records the acceptor without an author-inequality condition.
- `drizzle/0030_qc_corrections.sql:102` — `"OLD.report_status = 'pending' AND NEW.report_status IN ('accepted','returned')"` — database transition permits acceptance without comparing identities.

**Audit finding: Confirmed** — admins can perform both steps; maker-checker separation is absent.

## P4 / R1 — PIN storage, uniqueness and lockout

**Current behaviour**

PINs must be exactly four digits. Each user gets a random 16-byte salt; the database stores the salt and a SHA-256 hash of `salt:PIN`. Login selects the user by normalized name and hashes the supplied PIN with that user’s salt.

There is **no cross-user PIN uniqueness rule**. Seed admins explicitly receive the same starting PIN.

Five wrong PINs lock that account for five minutes. The fifth failure resets the failure counter to zero and sets `locked_until`; attempts during the lock are rejected before verification. Successful login clears both fields. Admin PIN reset also clears lockout and deletes existing sessions.

**Evidence**

- `server/auth.mjs:22` — `"export const randomHex = (bytes = 16)"` — default salt length.
- `server/auth.mjs:23` — `"export const pinHash = (pin, salt) => sha256(\`${salt}:${pin}\`);"`
- `server/auth.mjs:25` — `"typeof pin === 'string' && /^\\d{4}$/.test(pin)"` — PIN format.
- `drizzle/0001_users.sql:12` — `"pin_hash TEXT NOT NULL, pin_salt TEXT NOT NULL,"` — neither field has a uniqueness constraint.
- `server/auth.mjs:54` — `"SEED_ADMINS.map(name => userRow({ workspaceId, name, pin, role: 'admin'"` — same supplied PIN for all seed admins.
- `server/inventory.mjs:264` — `"if (await pinHash(pin, user.pin_salt) !== user.pin_hash) {"`
- `server/auth.mjs:15` — `"export const LOCK_AFTER = 5;"`
- `server/auth.mjs:16` — `"export const LOCK_MS = 5 * 60_000;"`
- `server/inventory.mjs:263` — `"if (user.locked_until > now) fail(429,"` — blocks login during lockout.
- `server/inventory.mjs:267` — `"locked ? 0 : attempts, locked ? now + LOCK_MS : 0"` — failure-counter and lock update.
- `server/admin.mjs:204` — `"SET pin_salt=?,pin_hash=?,failed_attempts=0,locked_until=0"`
- `server/admin.mjs:207` — `"DELETE FROM sessions WHERE user_id=?"` — PIN reset invalidates sessions.

**Audit finding: Confirmed** — shared PINs are permitted. Salted hashing and account lockout already exist.

## P5 / R2 — Role changes and auditing

**Current behaviour**

An admin changes a role through `POST /api/erp/admin/users/update`. The server validates the role and target workspace, then updates `portal_role`, maps the legacy role to `admin` or `member`, and clears legacy permissions.

There is **no separate server confirmation step**, but role changes **are audited** with old/new roles, actor and timestamp. A concurrency guard keeps the audit consistent with the actual transition; the database prevents removing the last active admin. Name changes are separate operations.

**Evidence**

- `server/admin.mjs:54` — `"role(member, data, 'admin');"` — admin-only mutation.
- `server/admin.mjs:176` — `"keys(data, ['id','role','pin','active','name','interventionReason']);"` — no confirmation field.
- `server/admin.mjs:187` — `"UPDATE users SET portal_role=?,role=?,permissions='[]' WHERE id=?"`
- `server/admin.mjs:188` — `"events.push(audit(db, member, 'user.role_changed', target.id, { from: target.portal_role, to: nextRole }"` — records role history.
- `server/admin.mjs:213` — `"await db.batch([guard, ...changes, query(db, 'UPDATE users SET updated_at=? WHERE id=?' ...), ...events]);"` — changes and audit commit together.
- `server/erp-utils.mjs:66` — `"actor_id,actor_type,action,record_id,detail_json,created_at,actor_role,object_type,old_json,new_json"` — audit captures identity, time and before/after state.
- `drizzle/0005_roles.sql:33` — `"SELECT RAISE(ABORT,'Keep at least one admin.')"`
- `server/admin.mjs:199` — `"UPDATE users SET name=?,name_key=? WHERE id=?"` — display-name changes are handled separately.

**Audit finding: Partially** — server confirmation is absent; role-change auditing and history already exist.
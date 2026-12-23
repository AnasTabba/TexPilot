# Cancel a dispatch nobody has approved yet (branch `work/dispatchcancel`, 22 Dec 2026)

## The problem

A dispatch that is waiting for approval or on hold reserves its batch's finished stock (and its sale order's
quantity) until it ships, and there was no way to cancel it. A load held for an overdue buyer blocked that stock for
every other buyer (SECURITY.md, "Known limit: open dispatches hold stock").

## What it does

- **Server** (`yarnflow/server/dispatch.mjs`, new `server/dispatch-cancel.mjs`): `POST /api/erp/dispatch/cancel`
  `{ id, dispatchId, reason, pin }`.
  - Only a dispatch in `pending_approval` or `on_hold`. Approved, dispatched and delivered are refused (409); for an
    approved one the message says to send a hold notice instead.
  - Sales manager, or an admin with an intervention reason. PIN asked again (`decisionPin`, a wrong PIN counts toward
    the lock). Reason of 5 to 1000 characters.
  - Idempotent by request id: the same id, dispatch, reason and person returns the first cancellation (200); any other
    use of the id is 409. Audited as `dispatch.cancelled` with the reason; every dispatch clerk gets a
    `dispatch.cancelled` notice.
  - The dispatch row keeps its status (the `dispatches` CHECK and status trigger are not touched). A row in the new
    table says it is cancelled. From then on it is left out of the open-stock reservation (the request check and the
    in-batch guard), of the order's remaining quantity, of reminders and "still waiting" notices, and of the admin
    dispatch counts. Approve, hold, floor hold, hold notice, re-request and load all refuse it (409
    `DISPATCH_CANCELLED`), and the approve/hold batches carry a guard, so a cancel and an approval sent at the same
    moment cannot both succeed.
  - `GET /api/erp/dispatch` lists it as `status: "cancelled"` with `cancel_reason`, `cancelled_at`, `cancelled_by`;
    `?status=cancelled` filters to them.
- **Front end**: on the sales manager's dispatch request (`SalesScreens.tsx`), "Cancel load" beside Approve (pending) or
  under the hold note (held). It opens reason chips, a reason box, a "You are cancelling" summary (load, batch, buyer,
  sale, and that the stock is freed and this cannot be undone), then the PIN sheet (`/erp/dispatch/cancel` is in
  `PIN_DECISIONS`). "Keep the load" closes it. A Cancelled badge in the sales and loading-bay lists, and a "do not load
  it" note for the dispatch clerk. Urdu for every string, including the new server messages (`server-urdu.ts`).

## The migration

`yarnflow/drizzle/0036_dispatch_cancellations.sql`: one new table `dispatch_cancellations(id,
workspace_id, dispatch_id UNIQUE, reason (5 to 1000 characters), cancelled_by, created_at)`, one index, an insert trigger
(only a pending or held dispatch of the same factory) and no-update / no-delete triggers, all `IF NOT EXISTS`.

It also **replaces one existing trigger**, `validate_invoice_void` (from `0028_sales_corrections.sql`): `DROP TRIGGER IF
EXISTS` and `CREATE TRIGGER` with the same rule, word for word, except that a dispatch with a cancellation row no longer
counts as goods dispatched. Without this, an invoice could never be voided once its load was cancelled (review of
23 Dec): the sales manager cancels the load ("Buyer cancelled the order"), then the void is refused with "Goods were
dispatched for this order" and the order stays confirmed. The void route in `server/sales.mjs` leaves cancelled
dispatches out the same way, only when the table exists. Running the file twice still changes nothing (the trigger is
dropped and created again identically). No table or CHECK changes; nothing is rebuilt.

**Without the table** (the live D1 today) the new code checks `sqlite_master` once per request (a yes is remembered),
leaves every cancellation clause out of its SQL (the invoice void included, which then still counts every dispatch), and
works exactly as before; only the cancel route answers 503
`CANCEL_NOT_READY` ("Cancelling a dispatch is not switched on yet...", with Urdu). Tested in
`tests/dispatch-cancel.test.mjs` by dropping the table.

## Order of steps for the owner

The apply workflow (`.github/workflows/apply-dispatch-cancellations.yml`, `workflow_dispatch`, runs on `main` only) can
only be run once the file is on `main`: GitHub offers "Run workflow" only for workflow files on the default branch.
So "run the workflow, then merge" works only if the workflow file goes to `main` first. Two safe ways:

1. **Recommended: merge, then run.** Merge `work/dispatchcancel` into `main` (this deploys). Until step 2 the Cancel
   load button answers with the "not switched on yet" message and nothing else changes. Then Actions > "Add the
   dispatch cancellations table to the live database" > Run workflow on `main`. The last step lists the table, its
   index and its three triggers. Cancel works at once, with no redeploy.
2. **Table first:** commit only the workflow file and the migration to `main` (a deploy of unchanged app code), run
   the workflow, then merge the rest.

Either way, the yes to add the table to the shared live D1 is Anas's, and nothing here has run it.

## Risk

- New table; code from before this change never reads it, so applying it changes nothing for the running app.
- **Replaced trigger** `validate_invoice_void`: the file drops it and creates it again in the same run. With old code
  running, the only difference is that an invoice whose loads are all cancelled can be voided, which old code cannot
  cause (it cannot cancel a load). If the run stopped between the drop and the create, voids would go unchecked by the
  database (the route's own checks still run); the apply workflow's last step lists the trigger, so check it is there.
- A cancel is final (no undo route); the summary says so and asks for the PIN.
- **Rollback after cancellations exist:** if the app is rolled back to code from before this change, that code does not
  know the table, so a cancelled dispatch shows again as waiting or on hold, reserves its stock again and could be
  approved and loaded. Before rolling back, check `SELECT COUNT(*) FROM dispatch_cancellations`; if it is not zero, tell
  the dispatch clerk and sales manager which loads were cancelled (the audit log lists `dispatch.cancelled`).

## Rollback

- Code: the usual "Roll back live app" workflow (`rollback.yml`); see the rollback risk above.
- Table: leave it. It is inert for old code. Dropping it would lose the cancellation record (the audit rows stay);
  if it must go, do it only after the code that reads it is gone (new code with the table gone just falls back to the
  503 path), and **first put back the 0028 `validate_invoice_void`**: `DROP TRIGGER validate_invoice_void;` then its
  `CREATE TRIGGER` statement copied from `0028_sales_corrections.sql`. The 0036 version reads `dispatch_cancellations`,
  and `DROP TABLE` does not remove a trigger that is on another table, so without this every invoice void would fail
  with "no such table". Then `DROP TABLE dispatch_cancellations` (drops its own three triggers too).
- Trigger alone: leaving the 0036 `validate_invoice_void` in place under old code is safe (see Risk); to undo it, the
  same two statements from 0028.

## Tests

- `tests/dispatch-cancel.test.mjs` (node --test): held cancel frees stock and the order quantity, lists as cancelled,
  audited and notified; pending cancel then approve/hold/re-request/notice/load refused, no reminders; approved,
  dispatched, delivered refused (route and trigger); PIN, reason and role checks; replay by request id; another factory
  refused; table absent: 503 and everything else unchanged; approve and cancel at the same moment: one wins; an
  invoice voids once its loads are all cancelled, a live load still blocks it (route and trigger); the 0036 trigger is
  the 0028 one plus the cancellation clause; without the table, any dispatch still blocks a void.
- `e2e/dispatch-cancel.spec.ts`: the phone flow with chip, summary, wrong then right PIN, Cancelled badge; Cancel beside
  Approve and not on an approved load; Urdu.

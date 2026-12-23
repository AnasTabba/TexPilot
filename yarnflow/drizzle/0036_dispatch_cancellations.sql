-- Reasoned cancellation of a dispatch that has not been approved (plan: .orca/DISPATCH_CANCEL_PLAN.md). One new table,
-- its index and guards, plus one replaced trigger: validate_invoice_void (from 0028) is dropped and created again with
-- the same rule, except that a cancelled dispatch no longer blocks voiding the invoice. No table or CHECK is altered and
-- nothing is rebuilt; code from before this change never reads the new table. Replaying this file changes nothing
-- (IF NOT EXISTS on the new objects; the trigger is dropped and created again identically).
-- A cancelled dispatch keeps its own row and status (pending_approval or on_hold; the dispatches CHECK and status trigger
-- are untouched). This row is what says it is cancelled: from then on it no longer reserves its batch's finished stock or
-- its sale order's quantity, and it can never be approved, held, re-requested or loaded (server/dispatch.mjs).
CREATE TABLE IF NOT EXISTS dispatch_cancellations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  dispatch_id TEXT NOT NULL UNIQUE REFERENCES dispatches(id),
  reason TEXT NOT NULL CHECK(length(trim(reason)) >= 5 AND length(reason) <= 1000),
  cancelled_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS dispatch_cancellations_workspace ON dispatch_cancellations(workspace_id, created_at);
-- Only a dispatch of the same factory that is still waiting for approval or on hold can be cancelled.
CREATE TRIGGER IF NOT EXISTS dispatch_cancellation_entered BEFORE INSERT ON dispatch_cancellations BEGIN
  SELECT RAISE(ABORT, 'Only a dispatch of this factory that waits for approval or is on hold can be cancelled.') WHERE NOT EXISTS (
    SELECT 1 FROM dispatches WHERE id = NEW.dispatch_id AND workspace_id = NEW.workspace_id AND status IN ('pending_approval','on_hold'));
END;
-- A cancellation is a record: never rewritten, never deleted.
CREATE TRIGGER IF NOT EXISTS dispatch_cancellations_no_update BEFORE UPDATE ON dispatch_cancellations BEGIN SELECT RAISE(ABORT, 'immutable dispatch cancellation'); END;
CREATE TRIGGER IF NOT EXISTS dispatch_cancellations_no_delete BEFORE DELETE ON dispatch_cancellations BEGIN SELECT RAISE(ABORT, 'immutable dispatch cancellation'); END;
-- Voiding an invoice: the rule from 0028_sales_corrections.sql, unchanged except that a dispatch with a cancellation row
-- does not count (a cancelled load was never dispatched). Server: the void route in server/sales.mjs.
-- Rollback: before dropping dispatch_cancellations, create this trigger again from 0028, since this one reads that table.
DROP TRIGGER IF EXISTS validate_invoice_void;
CREATE TRIGGER validate_invoice_void BEFORE INSERT ON invoice_voids BEGIN
 SELECT RAISE(ABORT,'This invoice has a payment, credit note or dispatch, so it cannot be voided. Use a credit note.') WHERE
  NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id=NEW.invoice_id AND i.workspace_id=NEW.workspace_id AND i.sales_order_id=NEW.sales_order_id)
  OR EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id=NEW.invoice_id AND NOT EXISTS (SELECT 1 FROM payment_reversals r WHERE r.payment_id=p.id))
  OR EXISTS (SELECT 1 FROM sales_payments p WHERE p.invoice_id=NEW.invoice_id)
  OR EXISTS (SELECT 1 FROM credit_notes c WHERE c.invoice_id=NEW.invoice_id)
  OR EXISTS (SELECT 1 FROM receivables r WHERE r.invoice_id=NEW.invoice_id)
  OR EXISTS (SELECT 1 FROM dispatches d WHERE d.sales_order_id=NEW.sales_order_id
   AND NOT EXISTS (SELECT 1 FROM dispatch_cancellations c WHERE c.dispatch_id=d.id))
  OR EXISTS (SELECT 1 FROM sales_dispatches d WHERE d.sales_order_id=NEW.sales_order_id)
  OR NOT EXISTS (SELECT 1 FROM sales_orders o WHERE o.id=NEW.sales_order_id AND o.workspace_id=NEW.workspace_id AND o.status='confirmed');
END;

-- Reasoned cancellation of a dispatch that has not been approved (plan: .orca/DISPATCH_CANCEL_PLAN.md). Additive only:
-- one new table, its index and guards; no existing table, CHECK or trigger is altered, nothing is rebuilt or dropped,
-- and code from before this change never reads it, so a rollback stays safe on the shared D1. IF NOT EXISTS throughout:
-- replaying this file changes nothing.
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

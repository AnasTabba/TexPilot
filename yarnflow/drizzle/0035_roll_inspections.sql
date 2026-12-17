-- Finished roll inspections saved from the phone to the factory (plan: .orca/plans/roll-sync.md). Additive only: one
-- new table, its indexes and guards; nothing existing is altered or dropped, and code from before this change never
-- reads it, so a rollback stays safe on the shared D1. IF NOT EXISTS throughout: replaying this file changes nothing.
-- id is the roll's own id from the phone (a correction adds ".<finished time>"), so a retried upload finds its row.
-- Photos are not in the row: each stop's thumbnail is one object in photo storage (R2, or photo_chunks), and the body
-- keeps only its key. Two columns beyond the plan's sketch, for the batch page and Home: points_per_100yd2 and flagged_m.
CREATE TABLE IF NOT EXISTS roll_inspections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  lot_id TEXT,
  lot_code TEXT NOT NULL DEFAULT '',
  roll_no TEXT NOT NULL,
  fabric TEXT NOT NULL DEFAULT '',
  length_m REAL NOT NULL,
  inspected_m REAL,
  points_per_100m2 REAL,
  points_per_100yd2 REAL,
  grade TEXT CHECK(grade IS NULL OR grade IN ('A','B','C','R')),
  defect_count INTEGER NOT NULL DEFAULT 0,
  flagged_m REAL NOT NULL DEFAULT 0,
  body TEXT NOT NULL CHECK(json_valid(body)),
  inspector_user_id TEXT NOT NULL,
  finished_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  supersedes TEXT,
  superseded_by TEXT
);
CREATE INDEX IF NOT EXISTS roll_inspections_lot ON roll_inspections(workspace_id, lot_id);
CREATE INDEX IF NOT EXISTS roll_inspections_finished ON roll_inspections(workspace_id, finished_at);
-- A saved roll is a record: never deleted, never rewritten. The one change allowed is marking it replaced by a
-- correction, once (superseded_by from empty to an id).
CREATE TRIGGER IF NOT EXISTS roll_inspections_no_delete BEFORE DELETE ON roll_inspections
BEGIN SELECT RAISE(ABORT, 'Saved roll inspections are kept; finish a corrected copy instead.'); END;
CREATE TRIGGER IF NOT EXISTS roll_inspections_no_rewrite BEFORE UPDATE ON roll_inspections
WHEN OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL
  OR NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id OR NEW.lot_id IS NOT OLD.lot_id OR NEW.lot_code IS NOT OLD.lot_code
  OR NEW.roll_no IS NOT OLD.roll_no OR NEW.fabric IS NOT OLD.fabric OR NEW.length_m IS NOT OLD.length_m OR NEW.inspected_m IS NOT OLD.inspected_m
  OR NEW.points_per_100m2 IS NOT OLD.points_per_100m2 OR NEW.points_per_100yd2 IS NOT OLD.points_per_100yd2 OR NEW.grade IS NOT OLD.grade
  OR NEW.defect_count IS NOT OLD.defect_count OR NEW.flagged_m IS NOT OLD.flagged_m OR NEW.body IS NOT OLD.body
  OR NEW.inspector_user_id IS NOT OLD.inspector_user_id OR NEW.finished_at IS NOT OLD.finished_at OR NEW.created_at IS NOT OLD.created_at
  OR NEW.supersedes IS NOT OLD.supersedes
BEGIN SELECT RAISE(ABORT, 'Saved roll inspections are kept; finish a corrected copy instead.'); END;

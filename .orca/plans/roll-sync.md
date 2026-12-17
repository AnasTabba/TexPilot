# Plan: save roll inspections to the factory account (17 Dec 2026)

Status (17 Dec 2026): built on branch `work/rollsync`, not deployed, migration NOT applied to the live D1. Built: migration
`0035_roll_inspections.sql` (the table, two indexes, and triggers that stop a delete or a rewrite), `server/rolls.mjs`
(POST, the two lists, one roll, one photo; audit `roll.saved` / `roll.corrected`), the phone's uploader
(`roll-sync-core.ts`, `roll-sync.ts`), the report line, the read-only report from another device, and the batch page and
Home card reading the factory's rolls (`roll-factory.ts`). Until 0035 is applied, every roll route answers 503
`ROLLS_NOT_READY` and the app works as before (rolls wait on the phone with one quiet line). Differences from this plan:
the phone keeps its sync state in a small localStorage book (`tp-roll-sync`) instead of `syncedAt` on the roll, so the
uploader never writes a roll that roll-keeper may be editing; the table has two more columns (`points_per_100yd2`,
`flagged_m`) for the batch page and Home; a correction's id is `<roll id>.<finished time>`; only the signed-in person's
own rolls are sent from a shared phone. Anas still decides when 0035 runs on the live database.

## Why

Roll inspections live only on the phone that made them (IndexedDB `texpilot-rolls`, see
`yarnflow/src/scanner/roll/roll-store.ts`). So today:

- A supervisor on another phone or the office computer can't see a roll's report.
- The batch page's "Rolls inspected" lists only this phone's rolls (`src/lot-rolls.tsx`).
- The Home "Caught before cutting" card counts only this phone's rolls.
- A lost, reset or shared phone loses its rolls.

For a factory to rely on roll grading, a finished roll has to belong to the factory, not the phone.

## Scope (first version)

- Save **finished** rolls (`status: 'done'`) only. Open rolls stay on the phone while being inspected.
- Keep the phone as the place of work: offline first, upload when there is signal, retry later.
- Read-only on the server: a saved roll is a record. Correcting it means finishing an edited copy that
  replaces it (same pattern as stock report corrections, `supersedes`).
- Sample rolls (`sample: true`) are never uploaded.

## Database (one new migration, additive)

`drizzle/0035_roll_inspections.sql`:

```sql
CREATE TABLE roll_inspections (
  id TEXT PRIMARY KEY,                 -- the roll's own id from the phone (idempotent upload)
  workspace_id TEXT NOT NULL,
  lot_id TEXT,                         -- stock batch when picked from the list, else NULL
  lot_code TEXT NOT NULL DEFAULT '',
  roll_no TEXT NOT NULL,
  fabric TEXT NOT NULL DEFAULT '',
  length_m REAL NOT NULL, inspected_m REAL,
  points_per_100m2 REAL, grade TEXT,   -- copied from the finished grade for lists and filters
  defect_count INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL,                  -- the roll JSON without photos (stops keep a photo key instead)
  inspector_user_id TEXT NOT NULL,
  finished_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
  supersedes TEXT, superseded_by TEXT
);
CREATE INDEX roll_inspections_lot ON roll_inspections(workspace_id, lot_id);
CREATE INDEX roll_inspections_finished ON roll_inspections(workspace_id, finished_at);
```

Additive only: the current live code never reads it, so a rollback stays safe on the shared D1.
Photos go through the existing photo storage (R2 when bound, else `photo_chunks`), one object per
stop thumbnail, keyed `rolls/<workspace>/<roll>/<stop>.jpg`. The JSON keeps only that key.

## Server (Worker)

- `POST /api/rolls` (inspector, supervisor, admin): body = finished roll; checks shape and sizes,
  stores photos, inserts the row. Same id twice returns the stored row (safe retries).
  `lot_id` must belong to the caller's workspace (same check as the IDOR tests).
- `GET /api/rolls?lot=<id>` and `GET /api/rolls?from=&to=`: list, workspace-scoped.
- `GET /api/rolls/<id>`: the roll with photo URLs, for the report screen on any device.
- Audit entry on save and on correction. No delete route (records stay).
- Size limits: at most 200 stops and 500 defects per roll; thumbnails at most 60 KB each.

## App

- `roll-store.ts`: add `syncedAt?: number` to `Roll`. When a roll is finished, queue it.
- A small uploader (`roll-sync.ts`) runs on finish, on `online`, and when `/scan` opens; it uploads queued
  rolls one at a time and marks `syncedAt`. Failures keep the roll queued; no data is removed from the phone.
- Report screen: a line under the title, "Saved to the factory" or "Waiting for signal to save".
- `lot-rolls.tsx` and the Home card read from the server and merge this phone's unsynced rolls.
- Open a roll from another device read-only (`/scan#rolls/<id>/report` falls back to the server).

## Tests

- Server: upload, idempotent retry, wrong-workspace lot refused, other factory can't read (add to
  `tests/idor.test.mjs`), size limits, sample rolls refused.
- App: queue and retry offline (unit), report from a second browser context (e2e).

## Order and size

1. Migration + server routes + tests (about a day).
2. Uploader + report line (half a day).
3. Batch page and Home card from the server (half a day).

## What Anas decides

- When the migration runs on the live database (it is applied by hand with wrangler; CI doesn't do it).
- Whether rolls made before this change should upload too (default: yes, finished ones only).

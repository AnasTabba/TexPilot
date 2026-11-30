# PROPOSALS — rule-changing audit items (NOT built; need owner approval)

The owner ruled on 25 Nov 2026 that no business logic, schema or authentication changes are made in this
pass. Each item below records the audit finding, what changing it would mean for factory operations,
and what it would touch. Evidence from the code is filled in by the verification agent
(`findings/proposals-evidence.md`).

| # | Audit items | Proposed change | Operational impact | Touches |
|---|---|---|---|---|
| P1 | B2, F4 | QC as a hard gate: approval blocked until an inspection record exists; failed lot auto-quarantined, linked claim / rework / return to vendor, re-inspection before release | Changes who can release stock and when; adds steps for supervisors and inspectors | server/quality.mjs, qc-store.mjs, stock.mjs; schema |
| P2 | B3 | Refuse a movement reversal once downstream movements (dispatch, invoice) consumed that stock | Removes a correction path admins/supervisors use today; needs an alternative correction route | server/stock.mjs, stock-ledger.mjs |
| P3 | B4 | Maker-checker: inspector ≠ acceptor even for admins; intervention reason from a list with minimum length | With 3 admins and one supervisor, some days a second person may not be available; needs a rule for that | server/erp-utils.mjs role(), quality.mjs, qc-store.mjs |
| P4 | R1, R4, F9 | Unique PINs, forced change of default PIN, PIN re-entry on approvals, idle auto-lock, Switch user | Every person must set a PIN; approvals take one more step | server/auth.mjs, inventory.mjs; schema |
| P5 | R2, R3 | Confirmation and history for role changes; separate display name from role | Team management gets an extra step; existing names need a data clean-up decision | server/admin.mjs, Team.tsx; data |
| P6 | F1, F2 | Production routing with stages, machine, operator, shift, input/output/waste, yield | New workflow for the floor; stage list must come from the factory, not a generic mill | new tables, stock ledger |
| P7 | F3 | Structured inspection criteria with configurable thresholds | Inspectors record more fields; thresholds are a factory decision | qc schema |
| P8 | F5, F7, F10 export | Forward/backward lot traceability view, PDF/CSV exports (inspection, ledger, audit log, CoA), tamper-evident audit | Read-only mostly, but CoA content and who may export are business decisions | new read endpoints, permissions |
| P9 | F8, F12 | Shift handover with sign-off; machine and maintenance register | New records and responsibilities per shift | new tables |
| P10 | F11 | Offline queue on tablets with sync and conflict handling | Writes could land later than they happened; needs rules on what may be queued | client + server idempotency |

Questions for the owner (to decide these later):
1. For P3, if only one admin is on shift, who may accept a report?
2. For P6, what are this factory's actual stages, in order, per product?
3. For P7, which criteria and limits does the factory use today?
4. For P2, when a reversed movement was already dispatched, what is the correct correction?

## Possible business-logic issues found during implementation (not changed; owner decision)

| # | Found by | Issue | Evidence |
|---|---|---|---|
| Q1 | T1 | "To dispatch" filter lists approved RAW stock, but the server dispatches finished stock only | findings/T1.md; server/dispatch.mjs FINISHED_ONLY |
| Q2 | T1 | Admin reversal reason must be ≥5 chars (also used as intervention reason) vs 3 for a supervisor | findings/T1.md; server/erp-utils.mjs role()/reason() |
| Q3 | T1 | Finished-goods/production note fields are multi-line boxes but the server refuses line breaks | findings/T1.md |
| Q4 | T1 | Batch inspection note box allows 1000 chars; server allows 2000 | findings/T1.md |
| Q5 | T2 | `approval.decided` notice carries only the approval type, so a supervisor's notice can't always open the exact record | findings/T2.md |
| Q6 | T2 | Purchase managers receive claim notices but have no Claims screen | findings/T2.md |
| Q7 | T2 | Admins cannot reach the supervisor Report page from navigation although the server accepts a report from them | findings/T2.md |
| Q8 | T2 | Analytics People / Monitor count staff events only; system, supplier and buyer events never count | findings/T2.md |
| Q9 | T4 | Incoming QC lists cancelled/received/closed POs as orders a sample can start on | findings/T4.md; listPurchaseOrders has no status filter |
| Q10 | T4 | Leaving Incoming QC inside the app drops unsent photo drafts without warning (only full unload prompts) | findings/T4.md; IncomingFabricQC unmount → store.dispose() |
| Q11 | T4 | Without the QC status response, an inspector cannot start/capture even where the server would allow (fails closed) | findings/T4.md |
| Q12 | QA | The batch-page Reverse button is shown to the quality inspector, purchase manager, dispatch and sales manager, but the server refuses them ("Your role cannot do this"). Pre-existing; left unchanged under the owner's rule | QA_RESULTS.md RBAC table |

Code evidence for P1–P5 (Codex, read-only, 30 Nov 2026): see `findings/proposals-evidence.md`. P1 Partially (finished stock can be approved and dispatched without inspection; raw needs report acceptance). P2 Partially (some reversal routes block later movements, others check only balances; an invoice never blocks a reversal). P3 Confirmed (an admin can submit and accept the same report). P4 Confirmed (PINs may be shared; salted hash and lockout exist). P5 Partially (role changes are already audited; there is no confirmation step).

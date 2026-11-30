# Review: T2 (home, notifications, audit log, team, sign-in panel, chat loading) and T3 (reporting consistency)

Reviewer: independent, read-only. 25 Nov 2026. Checked against HEAD with `git diff` / `git show HEAD:`.
Checks: `npx tsc -b` clean. `npm test`: 1071 of 1072 pass. The one failure is `tests/purchasing.test.mjs:234`
("two concurrent PO quantity changes land once"). It is a flaky race in a file nobody touched: it passed 3 of 3 times
when run alone, and `server/procurement.mjs` has no changes. It has nothing to do with T2 or T3.

Owner constraints: I found no business-logic, schema, auth or permission change. No action the server accepts is
hidden or disabled. No confirmation was added or removed. The new server code (`/analytics/summary` and the shared
metric helpers) only runs SELECTs.

## High
None found.

## Medium

**M1. Home moves focus to the linked QC report every 30 s, including while the admin types the reason.**
`src/Notifications.tsx:137-143`. The effect `[target, queue.data]` scrolls to `#att-report-<id>` and focuses it.
`useAttentionQueue` (`src/AttentionWidget.tsx`, `REFRESH_MS = 30000`) replaces `queue.data` with a new object on
every poll, so the effect runs again every 30 s.
Scenario: an admin opens a "QC report waiting" notice, which goes to `#/dashboard/<inspectionId>`. They start typing
the 5+ character intervention reason in the attention card. At the next poll, focus jumps to the report row and the
page scrolls. Keyboard and screen-reader users lose their place. This keeps happening while the hash still carries
the id and the report is pending.
Fix: run the scroll and focus once per target, for example with a ref set to the target already handled.

**M2. The audit "Kind of record" filter misses object types the server stores, so filtered results are incomplete
with no warning.**
`src/audit-text.ts:200` (`AUDIT_KINDS`). `audit()` in `server/erp-utils.mjs:64` defaults `object_type` to the action
prefix. So, for example, `sales.quote_drafted`, `sales.quote_sent` and `sales.quote_withdrawn` are stored as `sales`,
not `quotation`. Other stored types not in the list: `user_threshold`, `buyer_rating`, `receipt`, `sale`, `issue`,
`photo`, `product`, `tracking`, `award`.
Scenario: an admin filters by "Quotations" and sees only `quotation.accepted` rows. Every sent or withdrawn quotation
is missing. Filtering "Team members" misses supervisors' approval-limit changes. In an audit log, a partial result
that looks complete is misleading. This is a read-only display problem, not a data problem.
Fix: build the list from the stored types, or map one label to several types. The server takes one `objectType`, so
several types would mean several reads or a "Kind" option per stored type. Do not change the server.

## Low

- **L1. Supervisor Home counts one submitted inspection twice.** `src/Notifications.tsx:118`. When an inspection with
  an accepted quantity is submitted, the supervisor gets `inspection.submitted` (in `NEEDS_ACTION`, not covered) and
  `qc.report_waiting` (covered). The report also appears as a queue row. Result: "2 things need you" for one report.
  This is better than HEAD (3), but still inflated.
- **L2. Combined name + role Save (Team), partial failure.** `src/Team.tsx:202-211`. The requests match HEAD exactly:
  `{id, name}` then `{id, role}`, each sent only if changed, both to `/erp/admin/users/update`. The server re-reads the
  row on each request, so the second request's `updated_at` guard does not trip. Gaps:
  (a) If the name saves and the role fails, only the error shows. Nothing says the name was saved (the list does
  refresh, so the name is visible). A retry correctly sends only the role.
  (b) `await onDone()` inside `catch` can throw, which leaves an unhandled rejection (`void saveProfile()`).
  (c) A name typed below 2 characters now also blocks saving a role change in the same form. This is the same rule as
  HEAD and the server (2-40), so it is not stricter.
  Self-guards are unchanged: Deactivate and Remove are still hidden only for self, and Remove only for admins. The
  single `window.confirm` on Remove is unchanged.
- **L3. "Marked read once the route opens" checks only the hash.** `src/Notifications.tsx:48`. A notice is still
  marked read if the destination fetch fails, or if the screen ignores the id. `Review` (supervisor `reviews/{id}`),
  `Inspections` (`lots/{id}`) and Procurement Tracking (`procurement/tracking/{id}`) never read the id, so the screen
  opens without the record. HEAD did the same (it marked read before navigating). This is still a gap against the
  "opens the record" claim in T2.md.
- **L4. Audit text can differ slightly from what is stored.** `src/audit-text.ts:167-168,173`:
  - `String.replace` with a string replacement reads `$&`, `` $` `` and `$'` as patterns, so a name or reference
    containing them is mangled.
  - `/ {2,}/g` collapses double spaces inside stored names or references.
  - `auditReason` trims reasons.
  These are rare edge cases. Fix: use replacer functions `() => value`, and collapse spaces only in the template.
- **L5. Reporting cache outlives sign-out.** `src/AnalyticsKit.tsx:90`. The `yf-report-v1:<user>:<role>:…`
  sessionStorage entries (invoice totals) are not cleared by `signOut` (`src/LiveApp.tsx:351`). Keys are per user, so
  nothing leaks across users in the UI. On a shared factory device, the figures stay readable in storage until the tab
  closes.
- **L6. `decodeURIComponent` can crash Home.** `src/Notifications.tsx:137`. A malformed hash such as `#/dashboard/%E0`
  throws during render. This only happens with a hand-typed URL.
- **L7. "Mark as read" on a blocked notice gives no error feedback.** `src/Notifications.tsx:50` with
  `onMarkRead={n => void markRead(n)}`. If the request fails, the rejection is unhandled and nothing is shown.
- **L8. Copy:**
  - `src/AnalyticsKit.tsx:182` "Figures are unavailable —. Retry…" (stray dash, also in the Urdu).
  - `src/Team.tsx:246` says "an admin can restore them later", while the unchanged Remove confirm says "cannot sign in
    again". Restore does exist on the server, so the confirm copy is the stale one. The confirm itself must not change
    behaviour.
- **L9. Accessibility nits:**
  - `.home-count` (`Notifications.tsx:161`) puts `aria-label` on a plain span, which screen readers may ignore.
  - `.att-row:focus` (`attention-widget.css`) shows the focus ring on mouse clicks, because every report row now has
    `tabIndex=-1`.
  - The chat skeleton's `role="status"` sits inside the `role="log" aria-live` region (`Chat.tsx:350`) with both
    `aria-label` and sr-only text, so it may be announced twice.
- **L10. e2e is out of date.** `e2e/roles.spec.ts:68-71` still expects the old dead end (`#/notifications` after
  clicking "New supplier pending"). It now goes to `#/procurement/suppliers/<id>`. CI does not run e2e, but QA must
  update this test.

## Verification by question

1. **SignIn:** the only change is the `FactoryClock` panel (display only, hidden at ≤900 px). `/auth/people`, PinPad,
   PIN rules, errors and lockout text are identical to HEAD.
   **Team:** every request (role, name, limits, PIN, active, remove) has the same payload and conditions as HEAD. The
   admin and self guards are unchanged. No confirmation was added or removed. Partial failure: see L2.
2. **Notifications:**
   - Mark-read happens after the hash lands (see L3).
   - Notices with no screen are never auto-marked, but can be marked by hand.
   - Notices hidden from Home because a queue already shows them stay unread in the notification centre. That is
     intentional.
   - No new 403s: `/erp/approvals` is called for admins only; the summary only mounts for admin and sales_manager
     (`viewer(member,'sales_manager')`); `/erp/admin/users?removed=1` is only called on admin screens.
3. **routes.ts:** every role × object type pair the server sends lands on a section in that role's `NAV`; the tests
   check this against the real `NAV`. Screens that open the record from the id: Approvals, Claims, Reports,
   buyers/buyer-rfqs/invoices/dispatch-requests (SalesScreens), dispatches, requests (SupervisorScreens), inventory
   (lot), and Procurement (rfq, bid, order, supplier). Screens that open without the record: Review, Inspections,
   Tracking (L3). Procurement links like `procurement/board/order:<id>` parse correctly with `parseProcurementHash`
   (it accepts `board`, takes `kind:id` as the record id, and decodes it). Admin `#/dashboard/<id>` is handled, but
   see M1.
4. **audit-text.ts:** the stored row is never changed. Unknown codes fall back to the humanized code with the actor.
   Every phrase has Urdu. Edge cases: L4.
5. **server/analytics.mjs:** SELECT only (`settingsOf` reads only). The definitions match `invoice_balances`
   (0028: voids excluded, credits, net payments). The old `paymentsBlock` and `overdueByCurrency` give identical
   results via `invoiceMetrics`. Placeholder order is correct (`now` first). The `viewer()` rules for sales, purchase
   and admin are unchanged. The new `/summary` uses `viewer(member,'sales_manager')`, the same as `/sales`, which is
   sensible. Behaviour changes, both intended: a missing `to` now means now instead of 0, and an empty-string bound
   returns 422.
6. **RTL, translation, touch targets:** the new CSS uses only logical properties, and arrows are mirrored under RTL.
   I found no untranslated new strings. Touch targets are ≥44 px. Accessibility nits: L9.
7. **React and data bugs:**
   - M1 (effect runs on every poll).
   - The cache key includes user id, role, endpoint and range, so nothing leaks across users (persistence: L5).
   - Requests are aborted on unmount or range change, and late results are ignored.
   - `usePendingApprovals` uses a `live` guard.
   - No stale closures found.

NEEDS FIXES (M1 and M2. Both are small display-side fixes; no blocker against the owner's constraints.)

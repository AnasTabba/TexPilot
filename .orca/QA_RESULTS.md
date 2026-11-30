# QA RESULTS

## Baseline (25 Nov 2026, before changes)
- `npm test`: 988 tests, 988 pass, 0 fail (9.8 s).
- `npx tsc -b`: exit 0.
- Build / e2e: not yet run.

## QA pass after T1–T4 (QA agent, 25–30 Nov 2026)

Everything ran on in-memory test servers (`YARNFLOW_SQLITE_PATH=:memory:`, `YARNFLOW_TEST_MODE=1`), on the QA's own
ports 8794 (Playwright), 8811 (HEAD), 8812/8813 (current tree). No wrangler, no deploy, no live D1. I did not touch
the owner's demo servers (:8788, :5173), and I edited nothing in `src/` or `server/`. The before worktree was detached
(no branch) and has been removed. QA scripts and their raw outputs are in `.orca/qa/` (serve.sh, flow.mjs, notify.mjs,
shots.mjs, rbac.mjs, uichecks.mjs, rbac.json, uichecks.json, flow-*.json, logs/).

### 1. Unit tests, typecheck, build
**Final counts (30 Nov 2026, current tree incl. T1 M3, T2 review fixes, T4 Codex fixes, orchestrator H1):**
- `npm test`: **1080 tests, 1080 pass, 0 fail**. Log: `.orca/qa/logs/npm-test.log`.
- `npx tsc -b`: **exit 0**.
- `npm run build`: **OK** (dist built 22:12, after the last source edit at 22:01; local dist only, no deploy).
- `npm run test:e2e` (`npx playwright test`, both projects): **110 tests: 103 passed, 2 failed, 5 skipped**. The 2 failures are
  procurement.spec.ts:20 on desktop-chromium and iphone-webkit, a real regression (D1). Log: `.orca/qa/logs/e2e.log`.

Earlier runs, for reference. 25 Nov: npm test 1072/1072, tsc 0, build OK. 26 Nov: one run had 1 failure,
`EXIF rotation reaches ASGI…`, which timed out after 60 s while other agents ran suites at the same time (test
duration 903 s). It passed on every later run, so I treat it as contention, not a defect.

### 2. Playwright e2e (desktop-chromium + iphone-webkit)
First run (25 Nov, before any e2e edit): 110 tests: 91 passed, 14 failed, 5 skipped (the 5 skips are pre-existing
`fixme`/skip markers). Triage:

| Failing test | Verdict | What I did |
|---|---|---|
| roles.spec.ts:54 "a notification … opens its item" (both projects) | Intended change (B6, findings/T2.md) | Now expects `#/procurement/suppliers/<id>`, the Procurement heading and the "record is no longer here" note (the test notice has no supplier row), and the unread count dropping after the route opens. Stronger than before. |
| roles.spec.ts:25 Pervaiz / Qasim phone bar (webkit) | Intended change (U7, HANDOFF T1 → QA) | `PHONE_QUEUE` replaced by `phoneBarIds()` from `src/stock-nav.ts` over the same sections LiveApp shows; also asserts 4 ids on the bar. |
| every-button.spec.ts:295 phone search button (both) | Intended change (U7: search icon < 901 px) | Now expects the search button visible, opens the palette with it, then keeps the original Ctrl+K checks. |
| every-button.spec.ts:240 and inventory.spec.ts:115 `.yf-timeline` strict-mode (both) | Intended change (U13: movements are now `ol.yf-timeline.yf-batch-timeline`) | Locator scoped to the inspection-notes timeline: `.yf-timeline:not(.yf-batch-timeline)`. Same assertion. |
| inventory.spec.ts:87 "a failed save keeps the draft…" (both) | First: intended (U2 client balance block). The orchestrator later removed that block (review H1), so the server refuses again. | Restored the original server-refusal flow and added: an alert is shown, and "Saved…" is never shown. Final assertion unchanged: no movement written. |
| procurement.spec.ts:20 supplier → RFQ → bid → award → B/L → arrival → inspection → acceptance (both) | **Real regression, left failing** | See defect D1. With one extra click on the Arriving tab (scratch copy, not committed), the whole remaining UI chain passes on both projects (inspector UI, supervisor accept, claim). |

Final run: see "Final counts" above. The only failures are the two procurement.spec.ts:20 runs (D1).

### 3. Before/after screenshots
`.orca/screenshots/before/` (HEAD d070259, detached worktree) and `.orca/screenshots/after/` (current tree, re-shot 30 Nov
after the T2/T4 review fixes): 240 + 240 PNGs = 15 screens × EN/UR × 1440/1280/1200/1084/1024/768/750/390.
Screens: signin, home-admin, home-qi, stock, stock-todispatch, batch-dispatched (0 kg), batch-partial,
batch-history-dispatched, batch-history-partial (history expanded), rfq (Procurement → Buying → Ask for prices),
incoming-qc, notifications, audit, team-sheet, analytics. Both servers ran the same synthetic flow (`.orca/qa/flow.mjs`)
first, so the data matches. Note: full-page captures draw sticky/fixed bars at the scroll position (mid-page). That is
a capture artefact. U8 was judged on viewport shots in `.orca/screenshots/qa/u8-stock-bottom-{1024,750,390}.png`.

What I judged from the screenshots:
- **B5 at 1024/1084**: usable. Before: a squeezed side sheet, a double header ("Ask for prices" + "New price request"),
  two closes, and narrow fields. After: a full-width sheet, one header, one Close, full-width date inputs. At 1200+ the
  side-by-side layout is unchanged, and the sheet's fields stack. The Urdu version is correctly mirrored. Cosmetic: see D6.
- **Sticky bar (U8)**: before (stock-todispatch-en-1440), the bar covered "All changes saved". After, the footer sits
  above the bar at 1440/1024/750/390, and the last row is clear.
- **RTL**: the sidebar is on the right, the breadcrumb chevron is mirrored, the batch movement timeline line is on the
  right, and the RFQ sheet is mirrored (rfq-ur-*, batch-history-*-ur-*, stock-ur-390). Pre-existing gaps: see D8.
- **B1**: batch-dispatched-en-1440. Before: "QC approved" on a 0 kg dispatched batch (exactly the audit's repro). After:
  "Dispatched" (green outline + truck). stock-todispatch: before 3 (included the 0 kg batch), after 2. The LOT-1024 row
  now says "Part dispatched".
- **U1/U4**: Home leads with Sales/Stock figures labelled "All time · through …" / "Current stock · as of …", then Action
  needed with an amber "Needs you" only on actionable notices; unread is a neutral dot. U13: the timeline shows action,
  stage → stage, actor, kg, time and note. U10: one "Save changes" plus "More actions". U14: the sign-in rail shows the
  factory, time and date. W1: "Scanner not connected…" fallback, no endless spinner.

### 4. RBAC (TEST ONLY; no rule changed)
Method: `.orca/qa/rbac.mjs` on a seeded test server. Each API probe sends an empty body, so an allowed role gets 422
(validation; for admin, the 422 is "Intervention reason must contain 5–1000 characters") and a refused role gets 403.
Nothing was created. UI checked at 1440 px (sidebar) and 390 px (phone bar).

| Probe | admin | quality_inspector | supervisor | purchase_manager | dispatch | sales_manager | signed out |
|---|---|---|---|---|---|---|---|
| GET /api/export (backup) | 200 | 403 | 403 | 403 | 403 | 403 | 401 |
| GET /api/erp/admin/users (Team) | 200 | 403 | 403 | 403 | 403 | 403 | 401 |
| GET /api/erp/admin/audit (audit log) | 200 | 403 | 403 | 403 | 403 | 403 | 401 |
| POST /api/erp/stock/adjustments | 422 | 403 | 422 | 403 | 403 | 403 | 401 |
| POST /api/erp/stock/transfers/reverse | 422 | 403 | 422 | 403 | 403 | 403 | 401 |
| POST /api/erp/stock/batches/reverse | 422 | 403 | 422 | 403 | 403 | 403 | 401 |
| POST /api/erp/qc/reports/decide | 422 | 403 | 422 | 403 | 403 | 403 | 401 |
| POST /api/erp/rfqs (create RFQ) | 422 | 403 | 403 | 422 | 403 | 403 | 401 |
| POST /api/erp/dispatch (dispatch request) | 422 | 403 | 403 | 403 | 422 | 403 | 401 |
| POST /api/erp/dispatch/requests/decide | 422 | 403 | 403 | 403 | 403 | 422 | 401 |
| GET /api/erp/approvals | 200 | 403 | 403 | 403 | 403 | 403 | 401 |
| GET /api/erp/analytics/admin | 200 | 403 | 403 | 403 | 403 | 403 | 401 |
| GET /api/erp/analytics/summary (Home money) | 200 | 403 | 403 | 403 | 403 | 200 | 401 |
| GET /api/erp/stock/reports | 200 | 403 | 200 | 403 | 403 | 403 | 401 |
| GET /api/erp/procurement | 200 | 403 | 403 | 200 | 403 | 403 | 401 |

| Role | Sidebar | Phone bar (+More) | Direct hash #/team, #/admin-activity, #/approvals, #/analytics, #/reports, #/procurement | Reverse shown | Adjust stock shown | Download backup |
|---|---|---|---|---|---|---|
| admin | Home, Scan, Approvals, Incoming QC, Stock, Claims, Procurement, Sales portal, Activity, Reports, Analytics, Team, Chat, Help | Home, Stock, Scan, Approvals | all open | yes (server 422 = allowed with reason) | yes | yes |
| quality_inspector | Home, Scan, Inspections, Incoming QC, Stock, Chat, Help | Home, Incoming QC, Scan, Inspections | all fall back to Home | **yes; server 403** | no | no |
| supervisor | Home, Scan, Review, Incoming QC, Stock, Requests, Report, History, Chat, Help | Home, Stock, Scan, Review | all fall back to Home | yes (allowed) | yes | no |
| purchase_manager | Home, Scan, Incoming QC, Stock, Procurement, Chat, Help | Home, Procurement, Scan, Incoming QC | only #/procurement opens; the rest → Home | **yes; server 403** | no | no |
| dispatch | Home, Scan, Incoming QC, Dispatches, New dispatch, Stock, Chat, Help | Home, Stock, Scan, Dispatches | all fall back to Home | **yes; server 403** | no | no |
| sales_manager | Home, Scan, Incoming QC, Stock, Sales portal, Buyer requests, Invoices, Dispatch requests, Analytics, Chat, Help | Home, Stock, Scan, Invoices | only #/analytics opens; the rest → Home | **yes; server 403** | no | no |

Findings (reported only; no rule changed):
- **R5-a (UI shows what the server refuses)**: the batch-page **Reverse** button is shown to quality_inspector,
  purchase_manager, dispatch and sales_manager. Pressing it with a reason returns "Your role cannot do this. Ask an
  admin." (403). Cause: `src/LiveApp.tsx:270` `reversible` depends only on the movement, not on the role. Same at HEAD
  (`git show HEAD:yarnflow/src/LiveApp.tsx:242`), so this is not a regression. Evidence: `.orca/screenshots/rbac/reverse-*.png`.
  Hiding it for roles the server refuses would not hide anything the server accepts, but it is an owner decision.
- No case found where the UI hides something a role is allowed to do. Backup, Team, Audit, Approvals, admin Analytics
  and Adjust stock are UI-gated exactly as the server gates them. Direct URLs to sections a role lacks fall back to Home.
- Maker-checker (B4 / P3): the inspector cannot accept their own report (403). An admin can still do every step with an
  intervention reason (unchanged, PROPOSALS P3).
- Incoming QC is in the sidebar for dispatch and sales_manager. I did not probe the QC v2 endpoints per role (see "Not verified").

### 5. End-to-end factory flow (synthetic data, existing endpoints only)
`.orca/qa/flow.mjs`. Final run, 30 Nov, current tree: **18/18 steps PASS**, with nothing stopping it.
1a supplier registers (supplier portal) → 1b purchase manager approves → 2 RFQ created + published (1 recipient) →
3 supplier bids on the portal → 4 PM awards → PO (status accepted) → 5a supplier dispatch notice with B/L → 5b PM
registers the arrival (Incoming QC lot) → 6 inspector records the inspection + photo and submits (the inspector's own
accept = 403) → 7 supervisor, a different user, accepts → QC-approved raw stock 10 kg → 8 to production → 9 finished
10 kg → 10a buyer registers, sales manager approves → 10b buyer PO → quote → sent → buyer accepts → sale noted →
invoice INV-2026-0001 issued (PKR 17,700 incl. tax) → 11 dispatch requests 10 kg → 12 sales manager approves →
13 dispatched → batch at 0 kg (stored `quality` stays `approved`) → 14 partial dispatch of 500 kg from LOT-1024
(1,000 kg finished left) → 15 invoice readable by the sales manager.
The UI part of the procurement → inspection → acceptance chain is covered by procurement.spec.ts (passes with the D1 workaround).

Checks (`.orca/qa/uichecks.mjs`, results in `.orca/qa/uichecks.json`):
- **B1 PASS**: the 0 kg dispatched batch shows "Dispatched" on the row and the batch page (not "QC approved"). It is
  listed only under All (Needs QC 0, In production 0, To dispatch 0 rows). Chips: All 5 / Needs QC 2 / In production 1 /
  To dispatch 2.
- **Partial dispatch PASS**: LOT-1024 row "Crescent Cotton Co. · Part dispatched · QC approved · 7,750 kg"; the batch
  page keeps QC approved and the remaining stock; the timeline shows "Dispatched 500 kg, Finished → leaves the factory".
- **B6 PASS** (admin): New supplier pending → `#/procurement/suppliers/<id>`; Bid received →
  `#/procurement/board/bid:<id>` (sheet open); Purchase order created and Supplier dispatched shipment →
  `#/procurement/board/order:<id>` (sheet open); Shipment moved on its route → `#/procurement/tracking/<id>`. Each
  marks read only after opening (unread 10→9→8→7→6→5). PM: Bid received and Supplier dispatched shipment open their
  records. Limitation (T2 review L3, unchanged): Tracking opens without preselecting the shipment.
- **B7 PASS on this data**: admin Home Invoiced/Outstanding PKR 902,700.00 = Analytics; Stock on hand 21,150 kg =
  raw 18,050 + WIP 2,100 + finished 1,000 (Analytics current stock); People counts are non-zero (Sana 11, Pervaiz 5,
  Danish 4, Saima 3, Qasim 1). Procurement Orders stage: "Current: 0 awaiting dispatch · All time: 1 purchase order",
  matching Analytics "Purchase orders · All time 1". Sales manager Home Invoiced = sales Analytics "Total invoiced"
  902,700.00, but see D3.
- **Audit sentences PASS** (audit-en-*): e.g. "Danish dispatched order SO-2026-…", "Saima accepted an inspection
  report", "A supplier submitted a bid", "A buyer accepted a quotation"; one timestamp per row; quoted reasons.
  Minor: see D7.
- **Refresh/Back/Forward**: Procurement stage in the hash survives refresh (`#/procurement/buying/arriving`) PASS; Back/Forward
  between stages PASS; audit filter `#/admin-activity/audit/objectType=dispatch` survives refresh PASS and Back/Forward PASS.
  Switching view (Buying → Tracking → Buying) loses the stage: **FAIL (D1)**.
- Note: since T1's M3 fix the blocked-save summary is `role="group"` and takes focus (no longer `role="alert"`). The checks read `.live-problems`.
- **Invalid input**: RFQ quantity "--50", "-5", "1.23456" with empty title/specs/location → the "Fix 4 things before saving" summary
  lists title, specifications, quantity, delivery location together (PASS). Adjust stock "--50"/"-50" → "Weight must be more than
  0." + "Reason must be at least 5 characters." together; "1.23456" → "Weight must be a number in kg with up to 3 decimals"
  (PASS); no review step reached. **The first click does nothing in each fresh form (D2).**
- **W3 PASS**: an open Adjust stock form and its typed weight survive a page refresh.

### Defects found (reported; not fixed by QA)
| # | Sev | Where | Steps | Evidence |
|---|---|---|---|---|
| D1 | Medium (regression) | `src/Procurement.tsx:82-89` (`goView` writes `#/procurement/<view>` with no stage; the hashchange `sync` then sets `stage = route.stage ?? 'rfq'`) | Procurement → Buying → Arriving tab → Tracking → Buying: the stage is back on "Price requests" (at HEAD it stayed on Arriving). Breaks e2e procurement.spec.ts:101 on both projects. | `.orca/screenshots/qa/regression-stage-reset.png`; e2e log `.orca/qa/logs/e2e.log` |
| D2 | Medium | `src/forms.tsx:34` (Field validates on blur → inline error → layout shift) and the RFQ quantity blur check (`src/procurement-rfq.tsx`) | Open Adjust stock (or Ask for prices), type an invalid value in the last field, press Review entry / Save draft once: nothing happens (the blur error shifts the button before mouseup). The second press shows the full problem list. Reproduced in Chromium on the first attempt in each fresh form. The blur check predates this work (HEAD), but it now hides the new "all errors at once" list on the first press. | `.orca/qa/uichecks.json` ("First … click"); `.orca/screenshots/qa/u2-adjust-errors.png`, `u3-rfq-errors.png` |
| D3 | Medium (B7 partial) | Sales manager Analytics (SalesScreens' own analytics view, not T3's AdminAnalytics) | Sign in as Sana → Analytics: a From/To range defaulting to the last 30 days, no "All time" option, no period label on Total invoiced. Home says "All time". The numbers match today only because every invoice is under 30 days old; they will diverge later. | `.orca/screenshots/qa/analytics-sales-manager.png` |
| D4 | Low | R5-a above: Reverse shown to roles the server refuses (pre-existing) | see RBAC | `.orca/screenshots/rbac/reverse-*.png` |
| D5 | Low | Admin Analytics headline tiles (`src/analytics.css`) | At 1440 the Outstanding value wraps inside the number ("PKR 902,700.0" / "0"); Invoiced wraps onto two lines. | `after/analytics-en-1440.png` |
| D6 | Low | RFQ sheet field pairs (`src/procurement-layout.css`) | In a pair where one field has a hint (quantity "For example…", requested delivery "On or after…"), the other control stretches and sits ~12 px lower (Unit, Bid deadline). EN and UR. | `after/rfq-en-1024.png`, `rfq-ur-1024.png` |
| D7 | Low (copy) | `src/audit-text.ts`; analytics status chips | Audit: "Sana: buyer approved" / "Pervaiz: supplier approved" use a colon fallback instead of a sentence; "Sana issued an invoice" has no number. Admin Analytics dispatch chips "pending approval", "dispatched" and sales "unpaid", "partially paid" are lower-case raw codes next to "Approved", "On hold". Adjust stock: the Reason field shows the browser's "Please lengthen this text to 5 characters or more…" inline while the summary says "Reason must be at least 5 characters." (two wordings, and the inline one is not translated). | `after/audit-en-1084.png`, `after/analytics-en-1440.png` |
| D8 | Low (pre-existing i18n/RTL) | `src/LiveApp.tsx` batch page | In Urdu, "Movements in this batch" and the Next-step sentence ("Ready to dispatch…") stay English; the inspection-notes timeline line stays on the left in RTL. Same at HEAD. Urdu notification meta lines ellipsize the time at 390 px. | `after/batch-history-partial-ur-1024.png`, `before/…-ur-1024.png`, `after/notifications-ur-390.png` |
| D9 | Info | Command palette | Escape then Ctrl+K within a few ms leaves the palette closed (toggle reads the stale open state). Not reproducible with a 0.5 s gap (PASS); not a user-facing problem. | e2e note |

### Not verified (and why)
- Real phone/tablet hardware, touch keyboards (inputmode), and slow-network timings (U11 durations, W1's 8 s timeout
  against a real scanner). Only Playwright Chromium and WebKit emulation were available, with no scanner service.
- Incoming QC v2 capture/review with real photos and scanner analysis (no scanner running). Only the fallback state
  and the PO list were checked.
- QC v2 endpoint permissions per role (`/api/qc/v2/*`) were not probed; RBAC covered the ERP endpoints listed.
- Fail path (rejected quantity → claim) only through e2e procurement.spec (with the D1 workaround), not in flow.mjs.
- Accessibility beyond the existing axe checks in e2e (no screen-reader pass).
- B7 with historical data (invoices older than 30 days, explicit ranges): the synthetic data is all from today.

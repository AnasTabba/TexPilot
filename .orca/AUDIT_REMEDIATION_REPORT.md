# YarnFlow audit remediation report

30 Nov 2026. Evidence: `.orca/QA_RESULTS.md`, `.orca/findings/`, `.orca/screenshots/`.
Nothing is committed or deployed. The owner reviews on localhost first.

## 1. Scope and what was built

The source is "YarnFlow UI UX & QA Audit" (22 Nov 2026, readiness 5/10).

The owner narrowed the scope on 25 Nov 2026:
- No business-logic changes.
- No database schema changes or migrations.
- No authentication changes.
- No action the server accepts today may be hidden or disabled.
- No new confirmation steps.
- B1 is fixed on screen only; the stored status is unchanged.
- B7 is fixed with read-only reporting queries.
- The security items are documented only.

Everything that would change how the factory operates is written up in `.orca/PROPOSALS.md` (P1–P10, Q1–Q11), not built.

### Summary of changes

All changes are in `yarnflow/`.

**Stock and batch screens**
- **B1, batch status:** one pure function (`src/stock-status.ts`) decides every batch badge, filter, count and next step.
  - A fully dispatched 0 kg batch reads "Dispatched" and leaves the active filters.
  - A partly dispatched batch stays active and shows "Part dispatched".
  - `lots.quality` is untouched.
- **Status palette:** `StatusTag` uses one palette: grey for info, blue for in progress, green for passed, a green outline for done, amber for waiting, red for blocked. An icon and a word always go with the colour.
- **Batch history:** shown as a timeline with stage → stage, kg, actor, time and reason. Reverse is unchanged.
- **Forms:** client checks mirror the server's rules exactly and list every problem at once. Each field is marked for screen readers, and summary items move focus to their field.
- **Adjust stock:** the open form survives a refresh.
- **Layout:** the sticky bar no longer covers content.

**Navigation**
- The page scrolls to the top when the section changes.
- Sidebar groups and breadcrumbs come from one list.
- Search stays visible on tablets and phones.
- The phone bar follows the role, using only sections that role already has.
- QR "Scan batch label" opens the batch through the existing lookup.

**Home and notifications**
- Home leads with figures and "Action needed". Every figure is labelled with its period.
- Notifications open their record and are marked read only once that screen opens.
- Notifications are split into "Needs action" and "Updates".
- Unread is a neutral dot.

**Audit log and Reports**
- The audit log reads as plain English/Urdu sentences, shows a "System" actor and one timestamp per row, and quotes stored reasons exactly.
- Its filters (person, kind, record, dates) live in the URL and cover every stored record type.
- The Reports page explains how reports are created and links onward.

**Team, chat and sign-in**
- Team sheet: one Save per section and a separate Danger zone. Requests and confirmations are identical to before.
- Chat: a loading skeleton.
- Sign-in: the panel shows the factory, date and time.

**Reporting (B7)**
- One read-only definition per metric for invoices, purchase orders and staff actions.
- The [0,0] default period bug is fixed.
- "All time" is available, the period is shown on each figure, and a real zero is told apart from unavailable data.
- Analytics shows a skeleton and keeps the last values while refreshing.

**Procurement and Incoming QC**
- **B5:** below 1200 px the price request opens as a full-width sheet, with one header and one Close.
- **Price request form:**
  - Every error shows at once.
  - The draft keeps its request ID, so a retry can't duplicate a request.
  - The client never blocks a retry or a date the server would accept.
- **URL state:** the Procurement view, stage and record live in the URL. Deep links work, including shipments and suppliers.
- **Orders:** the stage is labelled "Orders awaiting dispatch" with the all-time total beside it.
- **Incoming QC:**
  - Its requests load independently.
  - The scanner check times out after 8 s and offers Retry and the manual path.
  - The empty states explain what has to happen first and who does it.

## 2. Finding-by-finding comparison

| ID | Audit finding | Result |
|---|---|---|
| B1 | Dispatched batch shows QC approved / To dispatch | Fixed (display only) |
| B2 | QC approval without inspection | Not changed: P1. Partially confirmed: raw stock needs an accepted report; finished stock can be approved and dispatched without inspection |
| B3 | Reverse after dispatch | Not changed (owner: keep actions): P2. Partially confirmed: some reversal routes block later movements, others check only balances; an invoice never blocks a reversal |
| B4 | Admin completes whole QC chain | Not changed: P3. Confirmed: an admin can submit and accept the same report |
| B5 | Price request unusable at 1024–1084 px | Fixed |
| B6 | Notification dead end | Fixed (L3: Review/Inspections/Tracking open the screen but not every one highlights the record) |
| B7 | Numbers disagree | Fixed (read-only queries); the live PO in the audit was not inspected (no live DB access) |
| W1 | Incoming QC can't find orders / endless scanner check | Fixed (UI). The server already lists all POs; a sample needs a PM-confirmed spec |
| W2 | Reports empty dead end | Fixed (explanation + links; no new report types) |
| W3 | Refresh loses input; native confirm | Fixed (drafts kept). No native confirm exists on the price request path |
| U1 | Home is a notification list | Fixed |
| U2 | Numeric inputs / "--50 kg" | Fixed |
| U3 | One server error per save | Fixed |
| U4 | Status colours | Fixed |
| U5 | Tabs/filters not in URL; breadcrumbs | Fixed |
| U6 | Scroll carries over | Fixed |
| U7 | Search hidden < 768 px; bottom bar | Fixed |
| U8 | Sticky bar covers content | Fixed |
| U9 | Audit log raw codes | Fixed |
| U10 | Team sheet | Fixed (layout only) |
| U11 | Slow Analytics/Chat "Loading…" | Fixed (skeletons, cached values); production latency not measured |
| U12 | Double header / two closes | Fixed |
| U13 | Batch history list | Fixed |
| U14 | Empty sign-in panel | Fixed (panel); name casing is data, not changed |
| R1–R4 | Shared PIN, role change, names, no lock | Not changed: P4, P5. R1 confirmed: PINs may be shared; salted hashes and lockout exist. R2 partially confirmed: role changes are already audited, but no confirmation step |
| R5 | Non-admin RBAC untested | Verified by test (section 7); no rule changed. Reverse shows for roles the server refuses (Q12, pre-existing) |
| F1–F5, F7–F9, F11, F12 | Missing workflows | Not built: P1, P6–P10 |
| F6 | QR scan-to-act | Done with existing lookup and actions |
| F10 | Audit log filters/export | Filters done; export is P8 |

## 3. Files

**Modified (33):**
- **Shell and stock:** `src/LiveApp.tsx`, `ui.tsx`, `ui.css`, `forms.tsx`, `ToProduction.tsx`, `InspectArrival.tsx`, `BarcodeScanner.tsx`.
- **Home, audit log, Team:** `Notifications.tsx`, `AttentionWidget.tsx`, `attention-widget.css`, `AdminScreens.tsx`, `admin-screens.css`, `Team.tsx`, `people-ui.css`, `SignIn.tsx`, `auth.css`, `Chat.tsx`, `routes.ts`.
- **Reporting:** `SalesScreens.tsx` (sales Analytics period only), `AnalyticsKit.tsx`, `analytics.css`, `RangeSelect.tsx`, `range-buckets.ts`, `server/analytics.mjs` (SELECT only).
- **Procurement and Incoming QC:** `Procurement.tsx`, `IncomingFabricQC.tsx`, `incoming-fabric-qc.css`, `ShipmentTracking.tsx`, `shipment-tracking.css`.
- **Tests:** `tests/analytics.test.mjs` (new response keys only), plus e2e specs updated by QA for intended changes only: `e2e/roles.spec.ts` (phone bar now role-aware, U7; supplier notice opens its record, B6), `e2e/every-button.spec.ts` (phone search icon, U7; history timeline, U13), `e2e/inventory.spec.ts` (timeline; :87 back to the server-refusal flow after the stale-balance check was removed).

**New (17):**
- **Source:** `src/stock-status.ts`, `stock-validation.ts`, `stock-nav.ts`, `stock-shell.css`, `audit-text.ts`, `home-figures.tsx`, `home-dashboard.css`, `chat-loading.css`, `procurement-rfq.tsx`, `procurement-rules.ts`, `procurement-layout.css`.
- **Tests:** `tests/stock-display.test.ts`, `stock-display-validation.test.ts`, `routes.test.ts`, `audit-text.test.ts`, `procurement-rules.test.ts`, `reporting-consistency.test.mjs`.

**Architecture:**
- Display state is now centralised in pure, tested modules (stock status, validation, audit text, routes, procurement rules).
- One new read-only endpoint: `GET /api/erp/analytics/summary`. It has the same access rule as `/analytics/sales`: admin and sales manager.

## 4. Database migrations

None. No schema change, by owner instruction.

## 5. Test results

- **Unit tests:** 1080/1080 pass (baseline 988/988 on 25 Nov 2026). `tsc -b` is clean.
- **Known flake:** `tests/purchasing.test.mjs:234` is timing-dependent, in an untouched file, and passes when run alone.
- **Build:** `npm run build` OK, local `dist/` only.
- **Playwright e2e (desktop-chromium + iphone-webkit), final run 30 Nov after the D1–D3 fixes:** 105 passed, 0 failed, 5 skipped. The same 5 were skipped before this work.
- **End-to-end factory flow on synthetic in-memory data:** 18/18 steps pass. The chain was price request → supplier bid → PO → shipment → Incoming QC → inspection → acceptance by a different user → production → finished → dispatch request, approval and dispatch → invoice. The inspector was refused when accepting their own report.
- **Display checks:**
  - B1: a 0 kg dispatched batch shows "Dispatched" and appears only under All; a partly dispatched batch shows "Part dispatched".
  - B6: each notification opens its record and is marked read only after it opens.
  - B7 (admin): Home, Analytics and Procurement agree (PKR 902,700.00; 21,150 kg; 1 PO all time).
  - Audit sentences read correctly.
  - Refresh and Back/Forward keep Procurement stages and audit filters.
  - "--50", negative values and too many decimals show all errors at once.
- **Defects found by QA and fixed by the orchestrator:**
  - D1: Procurement stage reset after Tracking → Buying. Fixed; the e2e test now passes.
  - D2: the first Save click was lost when a blur error moved the button. Fixed with `afterPress()` in `src/forms.tsx` and in the price request form; not re-probed in a browser.
  - D3: sales manager Analytics defaulted to the last 30 days with no period label. It now defaults to All time, has an All time / Date range switch, and shows the period label.

## 6. Screenshots

`.orca/screenshots/before/` (240, unchanged HEAD) and `.orca/screenshots/after/` (240, after the review fixes). That covers 15 screens in EN and UR at 1440/1280/1200/1084/1024/768/750/390 px.
- The price request form (B5) is usable at 1024 and 1084 px.
- The sticky bar no longer covers the footer or the last row.
- The Urdu layout is mirrored.

## 7. Role-based access verification

Test only; no rule was changed. 422 means the role passed the permission check and the test body was rejected on purpose, so nothing was created.

| | admin | inspector | supervisor | purchase mgr | dispatch | sales mgr |
|---|---|---|---|---|---|---|
| Backup / Team / Audit log | 200 | 403 | 403 | 403 | 403 | 403 |
| Stock adjustment, Reverse, QC report decide | 422 | 403 | 422 | 403 | 403 | 403 |
| Create price request | 422 | 403 | 403 | 422 | 403 | 403 |
| Dispatch request | 422 | 403 | 403 | 403 | 422 | 403 |
| Dispatch approve | 422 | 403 | 403 | 403 | 403 | 422 |
| Direct URLs to sections the role lacks | all open | → Home | → Home | → Home | → Home | → Home |
| Adjust stock shown | yes | no | yes | no | no | no |
| Download backup shown | yes | no | no | no | no | no |
| Reverse shown | yes | yes (Q12) | yes | yes (Q12) | yes (Q12) | yes (Q12) |

Signed out, every endpoint returns 401. The UI never hides something a role is allowed to do. The one mismatch is Reverse, which is shown to four roles the server refuses (Q12). That predates this work and was left unchanged under the owner's rule.

Not tested: per-role access to the Incoming QC API (`/api/qc/v2`).

## 8. Independent review

| Task | Implementer | Reviewer | Result |
|---|---|---|---|
| T1 shell and stock | Claude | Codex | 1 high, 2 medium → all fixed. No rule change; Reverse unchanged vs HEAD |
| T2 home, notifications, audit, team | Claude | Claude (fresh) | 2 medium, 9 low → fixed except L3 (documented) |
| T3 reporting | Codex | Claude + orchestrator | Server: SELECT only, PASS |
| T4 procurement, incoming QC | Claude | Codex | 2 high, 7 medium → all fixed |

The orchestrator also fixed two cases where client checks were stricter than the server: the RFQ retry, and the Adjust stock check against a stale balance.

OpenCode, on its free model, ran for 5 hours with no output and was stopped. Codex took over its reviews.

Google Antigravity is not installed; browser QA is done by a Claude agent with Playwright.

## 9. Outstanding issues and limitations

- B2, B3, B4, R1–R4 and the missing workflows are unchanged by design. See PROPOSALS.
- Batches whose dispatch is older than the latest 100 movements show "No stock left" instead of "Dispatched". They still leave the active filters.
- L3: some notification targets (Review, Inspections, Tracking) open the right screen but do not always highlight the record.
- The ToProduction admin reason box (in `PortalCommon`) has no field-level error link; its error shows in the summary.
- Production performance was not measured.
- Low items QA found and left open:
  - The Analytics headline number wraps at 1440 px.
  - Paired price request fields sit about 12 px out of line when one has a hint.
  - Two audit rows read "Sana: buyer approved" instead of a sentence.
  - Some status chips show lowercase raw codes.
  - The Reason error has two different wordings.
  - Pre-existing Urdu gaps: "Movements in this batch" and the next-step text stay English, and the notes timeline line stays on the left.
- Not verified:
  - Real devices, touch keyboards and slow networks.
  - Incoming QC with a real scanner, including the 8 s timeout path.
  - Screen-reader behaviour.
  - B7 with invoices older than 30 days.
  - U6 scroll position, U11 loading timings and W2 (Reports empty state).

## 10. Decisions needed from the owner

- The proposals P1–P10, and the four questions at the end of PROPOSALS.
- Q1–Q12: possible rule issues found during the work, none changed. Q12: Reverse is shown to roles the server refuses. For example, "To dispatch" lists raw stock (Q1), and cancelled POs can start Incoming QC samples (Q9).

## 11. Deployment

There are no migrations to run. When the owner approves:
1. In `yarnflow/`, run `npm test`, `npx tsc -b`, `npm run build` and `npm run test:e2e`.
2. Commit straight to `main` (AGENTS.md rule 9).
3. The owner runs `npm run deploy:cloudflare`. Not done here.

## 12. Readiness

**6.5 / 10** (audit baseline 5 / 10).

What earned the increase, with evidence:
- All seven critical-bug and broken-workflow items in scope are fixed and covered by tests: B1, B5, B6, B7, W1–W3.
- The 14 UI/UX friction items are fixed, with screenshots at all 8 widths in EN and UR.
- Numbers agree across Home, Analytics and Procurement.
- The full purchase-to-invoice flow passes on synthetic data.
- 1080 unit tests and 105 e2e tests pass.
- Independent reviews found no rule, schema or auth change.

What holds it back:
- B2 (QC gate), B3 (reversal after dispatch), B4 (maker-checker) and the shared PIN 0000 are unchanged by owner decision. These would still fail a real QC or compliance audit.
- Production routing, shift handover, offline entry and exports are not built.
- Nothing has been tested on a real device or with a real scanner.

Approving P1–P4 is the path past 8.

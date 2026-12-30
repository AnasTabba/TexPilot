# Agent guide

Read this first. The original author is not available; you are continuing the project on a
teammate's machine. Work on `main` only. Do not create branches.

## One branch: `main` (from 16 Dec 2026)

All work goes to `main`; Anas asked on 16 Dec for one branch and automatic deploys. The upgrade
branches (`claude/fyp-upgrades` and the others) were merged into `main` and deleted. Do not
create branches; commit small, tested changes straight to `main`.

Exception: while `claude/fyp-upgrades` is ahead of `main`, it holds tested work that waits for
Anas's yes to go live. On 25 Dec `main` went live (version 1f44d734) with everything the branch held, so the two are
the same: the role "day" screens, Analytics, the inspector check, the portals with "Give portal access"
(`SECURITY.md` 3.2b), the 22 and 23 Dec security fixes (3.1, 3.2a, 3.4, 3.11), "Bring in your lists" (`#/import`, 3.13),
the dispatch cancel (needs table 0036, see `.orca/DISPATCH_CANCEL_PLAN.md`; until the table exists the cancel route
answers 503), the accessibility sweep (`e2e/a11y-sweep.spec.ts`), the whole-factory journey test
(`e2e/factory-journey.spec.ts`) and label photos read with retries (`src/shared/photo-code.ts`). The full e2e run takes
about 20-25 minutes on one worker. Waiting on the branch since 26 Dec: two speed passes for slow phones (lazier screens,
Home renders its first card first, unused CSS removed; see the 26 Dec plan entry and the first-load budget test, which
now leaves about 5.7 KB of CSS headroom; keep new styles out of the first download where you can). Also waiting since
26-27 Dec: an admin reset for a forgotten portal password (SECURITY.md 3.2c), opening-stock import from Excel
(`#/import/stock`, SECURITY.md 3.13; opening batches are marked by the `source:opening:` movement prefix and show as
"Opening stock", never as QC approved), and an Urdu/360 px layout pass on the newest screens. The full e2e run is
328 tests.
**Freeze until the 31 Dec presentation (Anas, 27 Dec):** no new app screens, features or speed work, and nothing new to
the preview or live app. Work only on scanner depth, and the scanner models belong to the scanner task (branch
`claude/scanner-depth-3` and main); don't change them in parallel. The weak-fabric analysis is in
`scanner/docs/fabric-weak-classes-2026-12-28.md`.
Two database buttons on GitHub wait for Anas: `apply-rolls-table.yml` and `apply-dispatch-cancellations.yml`;
never run them yourself. To try it, `git fetch origin claude/fyp-upgrades && git checkout claude/fyp-upgrades`.
Don't push to it; it is folded into `main` when Anas says yes.

Where each version runs:

| Link | Serves | Updates when |
|---|---|---|
| https://yarnflow.yarnflow-workspace.workers.dev (and `/scan`) | `main` | by itself after CI passes on a push to `main` (workflow `deploy.yml`); a red CI never deploys |
| https://fyp-yarnflow.yarnflow-workspace.workers.dev (and `/scan`) | any branch | only when someone runs `preview.yml` by hand |

So a push to `main` goes live a few minutes later: run the tests before you push. Both links
share the live D1 database, so the same names and PINs sign in. Deploys write PIN hashes the
older app can read (`PIN_HASH_UPGRADE=off`) so a rollback never locks anyone out. To undo a live
deploy: run the "Roll back live app" workflow (`rollback.yml`) with the version id that the
deploy log lists as live before, or `npx wrangler rollback <id>` inside `yarnflow/`.
The scanner itself (Modal) is not deployed by CI; see `scanner/deployment/README.md`.
The aim: a scanner that works on a factory's own cloth, a much better UI, and a use case a
factory would pay for. Plan and status: [.orca/FYP_UPGRADE_PLAN.md](.orca/FYP_UPGRADE_PLAN.md).

Get it (teammates and their coding agents):

```bash
git checkout main
git pull
```

Then follow "First run" below. Three things that trip up a fresh machine:

- `make setup` makes `scanner/.venv`. The Worker-to-scanner integration test looks for
  `../.venv/bin/python`. Point it at the scanner one:
  `QC_PYTHON="$PWD/../scanner/.venv/bin/python" npm test` (run inside `yarnflow/`).
- Use Node 24. On Node 22 the test "a slow provider is reported as an ambiguous timeout" is
  cancelled by the runner; nothing is wrong with the code.
- The new fault-model tests need torch (`make setup-ml`, or `pip install torch timm` in
  `scanner/.venv`). Without torch they are skipped, not failed.

New since 15 Dec:

| What | Where |
|---|---|
| Learn one factory fabric from good photos (few-shot memory on DINOv2) | `scanner/training/fault/methods/memory.py` |
| Enrol a fabric from the command line | `python -m training.fault.enroll --help` (from `scanner/`) |
| The scanner loads an enrolled fabric (`"method": "memory"`) | `scanner/services/vision/fault.py` |
| Tests | `scanner/tests/test_fault_memory.py` |
| Scan screen: photo stays in view while analysing, with a tile sweep | `yarnflow/src/scanner/Scanner.tsx`, `scan.css` |
| Scan result: faults first, boxed and numbered on the photo, Photo / Heat map switch | `yarnflow/src/scanner/FaultView.tsx`, `fault-view.css` |
| Cut layout drawn on the photo, with a switch to the plan with sizes (print uses the plan) | `yarnflow/src/scanner/CutPlanner.tsx`, `cut-planner.css` |
| Roll inspection: 4-point grade, coverage strip, machine findings, PDF report (`/scan#rolls`) | `yarnflow/src/scanner/roll/` |
| Roll extras: QR roll label, "Scan roll label", spoken summary (Listen) | `RollLabel.tsx`, `RollListen.tsx` in `scanner/roll/` |
| Link a roll to a stock batch; the batch page lists its rolls (this phone's, plus those saved to the factory) | `scanner/roll/LotPicker.tsx`, `src/lot-rolls.tsx` |
| Home "Caught before cutting" card (whole factory when rolls are saved there, else this phone) | `yarnflow/src/home-rolls.tsx` |
| Finished rolls upload to the factory (`POST /api/rolls`, idempotent by roll id, no delete); read-only report on another device; table `roll_inspections` (migration 0035, **not applied to the live D1 yet**: until then routes answer 503 `ROLLS_NOT_READY` and rolls wait on the phone) | `yarnflow/server/rolls.mjs`, `drizzle/0035_roll_inspections.sql`, `src/scanner/roll/roll-sync*.ts`, `roll-factory.ts`, `tests/rolls.test.mjs`, `tests/roll-sync.test.ts`, `e2e/roll-sync.spec.ts`, plan `.orca/plans/roll-sync.md` |
| Cancel a dispatch nobody has approved yet (pending or on hold): sales manager or admin, reason and PIN, frees its stock; lists as Cancelled. Table `dispatch_cancellations` (migration 0036, **not applied to the live D1 yet**, needs Anas's yes: until then the cancel route answers 503 `CANCEL_NOT_READY` and everything else works as before; apply with the `apply-dispatch-cancellations.yml` workflow) | `yarnflow/server/dispatch.mjs`, `server/dispatch-cancel.mjs`, `drizzle/0036_dispatch_cancellations.sql`, `src/SalesScreens.tsx`, `tests/dispatch-cancel.test.mjs`, `e2e/dispatch-cancel.spec.ts`, plan `.orca/DISPATCH_CANCEL_PLAN.md` |
| Roll grading service (server side) | `POST /api/v1/roll/grade`, `/roll/calibrate` in `scanner/` |
| Security: PBKDF2 PIN hashes, forced change of starting/admin-set/weak PINs, lockout, maker-checker, headers. Read before touching sign-in | `yarnflow/SECURITY.md`, `server/auth.mjs`, `tests/security.test.mjs` |
| Change PIN for anyone signed in (profile, and the /scan menu); idle lock after 15 min without use (`IDLE_LOCK_MINUTES`); after the lock the same person gets back the open form and what they typed (never a PIN; another person's sign-in deletes it) | `yarnflow/src/shared/SignIn.tsx`, `src/shared/idle-lock.ts`, `IdleLock.tsx`, `src/shared/kept-draft.ts` (`useKeptDraft`), `tests/idle-lock.test.ts`, `tests/kept-draft.test.ts` |
| Pick the fault fabric per scan (`fault_fabric` on POST /api/v1/scan, GET /api/v1/fabrics) | `scanner/services/api/`, `yarnflow/src/scanner/` |
| Rough photo width (cm) for thread-count scale on rolls | `yarnflow/src/scanner/roll/` |
| PIN asked again before a decision (inspection, rejection, claim, approval, dispatch, stock issue); wrong PINs count toward lockout, admins are told when an account locks | `yarnflow/server/pin-check.mjs`, `e2e/dispatch-pin.spec.ts`, `SECURITY.md` |
| Security view for admins (`#/security`, `GET /api/erp/admin/security`): sign-ins (coarse device hint, never IP or full user agent), wrong PINs, locks (expiry worked out on read), PIN changes (forced or chosen), other devices signed out, team changes, refused own-work decisions and undone approvals; all in the existing audit table, admin only, own factory, paged | `yarnflow/server/security-log.mjs`, `server/security-events.mjs`, `src/SecurityView.tsx`, `src/security-text.ts`, `tests/security-log.test.mjs`, `tests/security-events.test.mjs`, `e2e/security-view.spec.ts`, `SECURITY.md` 3.12 |
| List-and-record screens (sales, dispatch, purchasing, supervisor requests, review, inspections, security): one shared component. On a phone an opened record is a page with Back under the top bar; filters wrap; Refresh under the list; focus moves to the record heading and back to the row. New list screens: use it, don't copy it | `yarnflow/src/SplitView.tsx`, `src/sales-ui.css`, `e2e/lists-consistent.spec.ts`, `e2e/sales-phone.spec.ts`, `e2e/purchasing-phone.spec.ts` |
| Ids, numbers and English names inside Urdu sentences: wrap them with the bidi helper so they don't jump around | `yarnflow/src/shared/bidi.ts` |
| Top and bottom bars: solid top bar with a hairline once scrolled; tab names at least 14 px, with short tab-only names where needed (`dockLabel`) | `yarnflow/src/shared/scrolled-flag.ts`, `src/stock-nav.ts`, `e2e/app-chrome.spec.ts`, `DESIGN.md` |
| Safe retries: creates (dispatch, stock issue, quotation, stock question, person, material, portal sign-up) carry a request id, so a resend after a lost answer returns the first record; another person reusing an id gets 409 | `yarnflow/src/shared/kept-draft.ts` (`useKeptRequestId`), `tests/safe-retries.test.mjs`, `SECURITY.md` 3.11 |
| Scanner flow on phones: analysing sweep uses transform/opacity only; a failed, offline or slow check keeps the photo and offers Try again | `yarnflow/src/scanner/`, `e2e/scanner-phone.spec.ts` |
| Crash containment: a page or a single record that fails to render shows a short message, the rest keeps working. Render server values through the named-field helpers, never raw objects | `yarnflow/src/shared/render-boundary.tsx`, `src/approval-text.ts`, `e2e/crash-containment.spec.ts` |
| Laptop and monitor layout (1240 px page width, filters across list and record, arrow keys move rows, Recent activity on Home) | `yarnflow/src/desktop.css`, `src/home-recent.tsx`, `e2e/desktop-sweep.spec.ts` |
| New factory: "Set up your factory" card on Home (team, materials, first delivery, buyer, scanner); dismissed per user. Test server `POST /__test/reset?fresh=1` starts an empty factory | `yarnflow/src/home-setup.tsx`, `e2e/first-run.spec.ts` |
| Printing: every document prints from its own sheet (no app chrome, factory name, number, date, page x of y). Invoice, gate pass, delivery challan, purchase order, cut plan, 70 x 40 mm batch and roll labels | `yarnflow/src/shared/print-sheet.tsx`, `src/print.css`, `src/dispatch-print.tsx`, `src/purchase-order-print.tsx`, `e2e/print.spec.ts` |
| Sweeps that open every page for every role: phones at 360 px and laptops at 1366 px, English and Urdu. Run them after any layout change | `yarnflow/e2e/phone-sweep.spec.ts`, `e2e/desktop-sweep.spec.ts`, `src/roles.ts` (`pagesFor`) |
| Accessibility sweep (WCAG 2.1 A and AA with axe): every page for every role at 390 x 844 and 1366 x 768, English and Urdu, plus sign-in and PIN, both portals and `/scan`. Run a11y-sweep after layout changes. A rule that can't pass yet is switched off for one selector only, in its `EXCEPTIONS` list with the reason (empty today); a name on a plain div or span counts as a failure (give it a role or hidden text). `A11Y_OUT=<file>` writes every finding, and what axe could not decide, for grouping | `yarnflow/e2e/a11y-sweep.spec.ts`, `src/shared/ui.tsx` (`Tabs` `panelId`, `Choice.lang`), `src/shared/i18n.tsx` |
| Owner analytics: six questions (QC, suppliers, stock age, dispatch, receivables, roll faults), period switch, CSV per section built in the browser | `yarnflow/src/AdminAnalytics.tsx`, `src/owner-analytics.ts`, `tests/owner-analytics.test.ts`, `e2e/analytics.spec.ts` |
| Inspector's delivery check: one screen ("What did you find?"), photo with Retake, issue words remembered per supplier, summary before Send; drafts and request ids survive a lost answer | `yarnflow/src/inspect-delivery.tsx`, `src/InspectArrival.tsx`, `e2e/inspector-day.spec.ts` |
| Supervisor's day on a phone: production sheet as big choices (whole batch, same as last time, half, or kg on the keypad) with a summary; Home lists batches in production; stock questions answered from the stock on hand; stock issues decided with filled-in correction and reasons, PIN kept; daily report opens on today with its items | `yarnflow/src/ToProduction.tsx`, `src/SupervisorScreens.tsx`, `src/AttentionWidget.tsx`, `e2e/supervisor-day.spec.ts` |
| Sales manager's day: a buyer request opens with its quote (rate from the buyer's last order, credit days from their terms) and one Send quote; accepted quotes listed on Invoices with a summary and Issue invoice; the payment form open on an owed invoice (full balance chosen); dispatch approval shows what the buyer owes and overdue with "Hold: payment overdue", PIN kept; overdue invoices offer Call and a WhatsApp reminder; Rate buyer first with "Same as last time"; a new invoice starts from the buyer's last order. Request ids kept across an idle lock | `yarnflow/src/sales-day.tsx`, `src/SalesScreens.tsx`, `src/InvoiceGenerator.tsx`, `src/BuyerRating.tsx`, `e2e/sales-day.spec.ts`, `e2e/sales-seed.ts` |
| Purchase manager's day: a new price request starts from the last one with a "You are sending" summary and one Send to N suppliers (save and publish, kept request id); a bid shows where it stands among the bids and "You are ordering" above one Accept and order; a late order leads with Call and a WhatsApp reminder; the arrival form is open on the order with all that is due, the last material and the next arrival number; a delivery is rated from its order with its arrivals, inspections and "Same as last time". Money keeps its paisa (`rate()`). Request ids kept across an idle lock; an arrival saved before a lock is found by its id | `yarnflow/src/purchase-day.tsx`, `src/purchase-day-rules.ts`, `src/procurement-rfq.tsx`, `src/IncomingStock.tsx`, `src/Procurement.tsx`, `tests/purchase-day.test.ts`, `e2e/purchase-day.spec.ts`, `e2e/purchase-seed.ts` |
| Dispatch clerk's day: Home "Your loads" (trucks on the road to confirm, loads on hold, New dispatch); a new load from the sale as a big choice with batch (oldest with free finished stock), weight and the buyer's last truck filled in; the truck screen asks what is on the truck (All of it / Less: a short load goes to the supervisor with the kg worked out); delivery proof as one tap; a summary before each button; gate pass prints or goes on WhatsApp. A request may claim only finished stock no other open dispatch holds (server). Request ids kept across an idle lock | `yarnflow/src/dispatch-day.tsx`, `src/DispatchScreens.tsx`, `src/home-loads.tsx`, `server/dispatch.mjs`, `e2e/dispatch-day.spec.ts`, `e2e/dispatch-seed.ts` |
| Factory admin's day: each approval request on one card with what is asked, "If you approve" and what rejecting does, tappable reject reasons, PIN kept; a decision pressed again after a lost answer says how and by whom it was decided; claims settled on one screen (money back, return or replacement, a changed amount with its reason); a person added on one screen with "Make one for me" for the starting PIN; a locked person's new PIN in the first sheet; "Who did what today" on Activity; the newest supervisor report open with its note and flags | `yarnflow/src/admin-day.tsx`, `src/admin-day-rules.ts`, `src/AdminScreens.tsx`, `src/Team.tsx`, `tests/admin-day.test.ts`, `e2e/admin-day.spec.ts`, `e2e/admin-seed.ts` |
| Buyer and supplier portals: shared frame with the factory name, password Show/Hide, session-expiry message, split list and record, printable invoice and purchase order; buyers see payments from `invoice_payments` (not reversed) | `yarnflow/src/portal-shell.tsx`, `src/portal.css`, `src/BuyerPortal.tsx`, `src/SupplierPortal.tsx`, `server/buyer-portal.mjs`, `e2e/portals.spec.ts` |
| Give portal access (25 Dec): on an active buyer (sales manager) or approved supplier (purchase manager), or an admin with a reason, with the decision PIN, the app makes a one-time starting password (crypto-random, about 79 bits), shows it once in memory (never kept, logged or audited; stored hashed with the `temp$` salt marker, no schema change) and the company must choose its own password at first portal sign-in, within 7 days. A new starting password only while the company has not chosen its own; a lost answer sent again gets a new one. The portal sign-ups refuse (409) a company name already active/approved, so no second record. Every rule has a test | `yarnflow/server/portal-access.mjs`, `server/supplier-portal.mjs` (`changePortalPassword`, `STARTING`), `server/buyer-portal.mjs`, `src/PortalAccess.tsx`, `src/portal-shell.tsx` (`ChooseOwnPassword`), `tests/portal-access.test.mjs`, `e2e/portal-access.spec.ts`, `SECURITY.md` 3.2b |
| Notices clear themselves: when the inbox is read, each notice that asks for work is checked against the records and marked handled (nothing written). Server errors shown to people go through `fromServer`/`errorMessage`, which has Urdu for every server sentence (a test fails if one is missing) | `yarnflow/server/notify.mjs`, `src/Notifications.tsx`, `src/shared/server-urdu.ts`, `tests/notices-handled.test.mjs`, `tests/server-errors-urdu.test.ts` |
| Reset a forgotten portal password (26 Dec): on a login the company already chose its own password for, an admin (only, with a reason) presses Reset password; with the decision PIN it gets a new starting password (same `temp$` mechanics, shown once, never kept; 7 days; forced change), keeps the email, ends every portal session of that login, clears its lock count, counts toward the 30-per-hour limit, is safe to resend by request id and is audited `…portal_access_reset` (who, whom, reason; never the password). A sign-up resend no longer checks a password while the login is on a starting password | `yarnflow/server/portal-access.mjs` (`resetLogin`), `server/supplier-portal.mjs` (`retryable`), `src/PortalAccess.tsx` (`ResetForm`), `src/audit-text.ts`, `tests/portal-reset.test.mjs`, `e2e/portal-access.spec.ts`, `SECURITY.md` 3.2c |
| Resends can't be used to test secrets: an "add person" resend checks the PIN only while it is still the starting PIN; a portal sign-up resend checks the password only within 15 minutes, before any sign-in and while unlocked; an admin's own PIN changes only through Change PIN (asks the current PIN) | `yarnflow/server/admin.mjs`, `server/supplier-portal.mjs` (`retryable`), `server/buyer-portal.mjs`, `src/Team.tsx`, `tests/replay-oracles.test.mjs`, `SECURITY.md` 3.1, 3.4, 3.11 |
| Access audit: a second factory's records are refused on every route; buyers never see draft quotes | `yarnflow/tests/idor.test.mjs`, `server/buyer-portal.mjs`, `SECURITY.md` 3.10 |
| Roll saves always build on the latest roll, so a late grade can't drop a photo | `yarnflow/src/scanner/roll/roll-keeper.ts`, `tests/roll-keeper.test.ts` |
| Fabric names for people ("Denim 3/1"), chosen per scan | `yarnflow/src/scanner/fault-fabric.ts`, `FabricChoice.tsx` |
| Screens load on first use (smaller first download). New screens: import them lazily like the others, with `import './X?styles'` where the import stood (also inside a screen, e.g. AdminScreens' Analytics and Security); a screen's first reads can start with its code (`lazyScreen(() => { startEarlyReads(screenReads(...)); return import('./X'); })`, lists in `src/screen-reads.ts`, the screen's own paths and conditions; few reads only, they hold connections the code needs). Never import one small piece from another screen's file (BuyerRating took StarMeter from Procurement and downloaded all of it): move the piece to its own file (`star-meter.tsx`, `summary.tsx`) and, if its CSS lived there, add `import './X?styles'` so the CSS stays put (check: the built CSS files are byte for byte the same). Libraries for a later step (QR, PDF, camera) load with import() where used. Intl formatters: `dateFormat`/`numberFormat`/`once` from `src/shared/intl.ts`, not `new Intl...` per row. Draw only what can be seen: on a phone a long page draws its first screen first and the rest a frame later (`useAfterFirstPaint(usePhoneLayout())`, `src/shared/after-paint.ts`, as Home does); a part CSS hides on phones (sidebar, Recent activity) is not drawn there; a closed sheet or palette draws its contents when first opened. `npm test` fails if the first-load JS or CSS (gzip) of `/` or `/scan` grows over 5% of the 26 Dec numbers (the factory app's CSS keeps its 20 Dec limit, 59,290 bytes; 53,556 after dead rules went on 26 Dec). Removing CSS: a rule is dead only when a class in every selector appears in no file under src/server/index.html/scan.html (mind template prefixes like `is-${x}`); compare computed styles or screenshots before and after (`tests/first-load-budget.test.mjs`); measure with `node scripts/slow-phone-timings.mjs` | `yarnflow/src/LiveApp.tsx` (`lazyScreen`), `src/shared/lazy-screen.tsx`, `vite-screen-styles.ts`, `src/shared/session.ts` (`startEarlyReads`), `src/home-reads.ts`, `src/screen-reads.ts`, `src/shared/after-paint.ts`, `e2e/lazy-screens.spec.ts` |
| Urdu dictionary (`translations.ts`, `ui-copy.ts` pairs) loads only for Urdu; keep passing Urdu inline as `t('English', 'اردو')`. The scanner imports only its own copy (`scanner-copy.ts`, spread into `ui-copy.ts`): a string the scanner shows goes there, with its Urdu pair right after it | `yarnflow/src/shared/i18n.tsx`, `src/shared/urdu-dictionary.ts`, `src/shared/scanner-copy.ts` |
| Offline copy: the service worker saves first-load files first, reuses unchanged `/assets/` files after an update, answers them without the network, and skips the scanner's result pictures | `yarnflow/public/sw.js`, `scripts/prepare-offline.mjs`, `tests/offline-shell.test.mjs` |
| "Bring in your lists" (`#/import`, admins): buyers, suppliers and materials from a CSV file or rows pasted from Excel; columns matched by English/Urdu/Roman-Urdu headers with a picker, a preview (to add, already there, problems), one Add press, each row sent alone with a kept request id (lost answers saved once), a copyable result. Buyers and suppliers through the admin-only `POST /api/erp/import/{buyers,suppliers}` (one record each, 500 per person and hour, audited), materials through `POST /api/products`. Opening stock is its own choice (next row). Entry on the setup card and the buyer, supplier and Stock lists | `yarnflow/src/ImportLists.tsx`, `src/import-lists-parse.ts`, `server/import-lists.mjs`, `tests/import-lists-parse.test.ts`, `tests/import-lists.test.mjs`, `e2e/import-lists.spec.ts`, `SECURITY.md` 3.13 |
| Opening stock (26 Dec, fourth choice in "Bring in your lists", `#/import/stock`): what is in the store on day one, from the same CSV/paste flow; quantities read only when unambiguous; one admin-only, PIN-confirmed request, all or nothing, idempotent by request id, 500 rows an hour, once per material (a material with any batch is refused); approved batches whose receive movements carry `request_hash` `source:opening:…` (history says "Opening stock", never counted as received, an adjustment or a write-off). The workspace marks opening batches (`opening_at`, `opening_by`): the batch page and Stock list say "Opening stock", who brought it in and when, never "QC approved"; Analytics puts it in its own "Opening stock, age unknown" bucket; the preview reads every not-yet-received delivery's lot reference from `GET /api/erp/import/opening-stock`. No schema change | `yarnflow/server/opening-stock.mjs`, `server/stock-ledger.mjs` (`openingQueries`), `src/OpeningStock.tsx`, `src/opening-stock-parse.ts`, `src/opening-move.ts`, `tests/opening-stock.test.mjs`, `tests/opening-stock-parse.test.ts`, `e2e/import-lists.spec.ts`, `SECURITY.md` 3.13 |
| The whole factory in one journey: one lot from an empty factory through every role on its own phone (lists, team, both portals, price request, bid, arrival, inspection, production, quote, invoice, dispatch with PIN, delivery, payment, Analytics), checking each hand-off's notice and Home queue and that kg and rupees agree to the gram and the paisa across screens. Run it after changing a hand-off between roles. A buyer accepting a quote now tells the sales manager (`quotation.accepted`); a supplier's portal sign-up tells the purchase manager | `yarnflow/e2e/factory-journey.spec.ts`, `src/home-week.ts`, `server/sales.mjs`, `server/supplier-portal.mjs`, `.orca/FYP_UPGRADE_PLAN.md` (25 Dec) |
| Daily UI log and before/after screens | `.orca/FYP_UPGRADE_PLAN.md` (UI log), `.orca/ui/<date>/` |

Enrol a fabric (needs the DINOv2 ViT-B/14 reg4 encoder file that a `selfref` fault folder uses):

```bash
cd scanner
python -m training.fault.enroll --name denim-3x1 --encoder <path to dinov2 encoder> \
    --out models/fabrics/denim-3x1 photos/denim/*.jpg
TEXPILOT_VISION=scanner TEXPILOT_FAULT_MODEL=models/fabrics/denim-3x1 \
    python -m uvicorn services.api.main:app --host 127.0.0.1 --port 8000
```

Take at least 8 photos of good, flat cloth filling the frame. Every fourth photo is held out to
set the threshold. Accuracy on real factory cloth is not measured yet; do not claim it.

## First run (do these in order)

```bash
git pull
# 1. Factory app
cd yarnflow && npm install && npm test && cd ..
# 2. Scanner, light install (no torch, ~20 s)
cd scanner && make setup && make test
# 3. Scanner, real models (large: torch + ~2.3 GB of trained models from Google Drive)
make setup-ml
make models
cd ..
```

Needs: Python 3.10+, Node 24, git, make. On Windows use WSL (make does not run on plain Windows).

`make models` downloads the trained models from the team Drive folder and checks their SHA-256 sums.
If it fails with a Drive quota or permission error, wait an hour and retry, or download the folder by
hand from the link in `scanner/Makefile` (`MODELS_URL`) into `scanner/models/.download/` and rerun the
last three lines of the `models` target.

## Run

```bash
cd scanner && make api-scanner                 # real scanner on :8000 (docs at /docs)
cd yarnflow && npm run dev                     # app; forwards scanner calls to 127.0.0.1:8000
```

`make api` runs the scanner with a stub predictor (no models needed). Label OCR uses Apple Vision,
so on Windows or Linux the scanner runs without OCR; send the label text in `label_text`.

Quick check:

```bash
curl -s -F "surface_image=@any.jpg" -F "label_text=60% COTTON 40% POLYESTER" \
     http://127.0.0.1:8000/api/v1/scan | python3 -m json.tool
```

Browser tests (Playwright) for the app, run inside `yarnflow/`:

```bash
npx vite build && node scripts/prepare-offline.mjs && node scripts/build-worker.mjs   # some specs need the production Worker bundle
npx playwright install chromium                                                       # once
npx playwright test --project=desktop-chromium --workers=1 e2e/<spec>.ts             # tests share one in-memory database
```

If two of you run tests at once on one machine, give each run its own port with `YARNFLOW_TEST_PORT=<port>`.
The phone specs (`*-phone.spec.ts`, `lists-consistent`, `app-chrome`) set a phone-sized window themselves.

## Layout

| Path | What |
|---|---|
| `yarnflow/` | Factory app: React + Vite web app, Cloudflare Worker + D1 (`server/`), iPhone app (`ios/`) |
| `scanner/services/` | FastAPI scanner: `api/` (wire contract), `vision/`, `ocr/`, `consistency/` |
| `scanner/training/` | Training code and Kaggle kernels for every installed model |
| `scanner/docs/results.md` | All measured numbers with evidence paths |
| `scanner/models/`, `data/`, `runs/` | Gitignored. Never commit them |

Details: `README.md`, `scanner/README.md`, `yarnflow/README.md`.

## Rules

1. Run `make test` (scanner) and `npm test` (yarnflow) before every push. CI runs both on `main`.
2. Lead every model result with macro F1, then accuracy. Pick on validation, test once, and say plainly
   what did not help.
3. No hardcoded or invented outputs. If the model is unsure it abstains (`INSUFFICIENT_EVIDENCE`);
   the care label always wins over the photo.
4. Split datasets by product or fabric group (`Sample.group_id`), never by image.
5. Say whether a number comes from catalogue photos or phone photos. They are not comparable.
6. `scanner/services/api/schemas.py` is the contract with Yarnflow. Change both sides together.
7. Never write test entries to the live database (`yarnflow-db`). Use `npm run dev` locally.
8. Heavy training goes to a GPU (Kaggle), not a laptop.
9. Short commit messages, straight to `main`, no extra branches.

## Training data (only for retraining)

Training images are not in git. They are in the Drive folder `TexPilot-data` (ask the owner for access):
`fabric.tar.gz`, `fibre.tar.gz`, `scraped.tar.part-*` (19 × 1 GB) and `SHA256SUMS`. Restore into
`scanner/data/`, then check the paths the training script you run expects:

```bash
shasum -a 256 -c SHA256SUMS && cat scraped.tar.part-* | tar -xf - -C scanner/data
tar -xzf fabric.tar.gz -C scanner/data && tar -xzf fibre.tar.gz -C scanner/data
```

## State (15 Dec 2026)

- The current FYP focus is defect-aware cutting for flat rectangular remnants. See the
  [handover](.orca/HANDOFF.md) for the demo, evidence and next factory trial.
  The full-frame scan and planner shipped in `65ae294` on Modal and Cloudflare.
  See the [release checks](scanner/deployment/README.md#cut-planning-release).
- WFDD laboratory replay, 444 images, fault macro F1 0.871 and accuracy 87.16%.
  Shifting identical blanks around model marks produced 195 more clear pieces and 60 more
  affected pieces than a filtered fixed grid. Factory savings remain unmeasured.
  [Reproduction and limits](scanner/docs/results.md#cutting-around-faults).

### Existing models and deployment

- Installed: scanner-v8 (fabric structure, test macro F1 0.767), 8-group composition head
  (`models/custom/mix`, test macro F1 0.714), fault model `models/fault-wfdd-v1` (WFDD test macro F1 0.871).
- Target: 0.80-0.85 macro F1. Composition is below it; viscose is the weak class (F1 0.39).
- Fault accuracy on real garments is unmeasured (no labelled set). The fault model knows only 4 WFDD
  fabrics; it needs 50-100 good photos per real fabric to retrain.
- Real uploads (21 Nov run, `scanner/runs/real_uploads/2026-11-22/`, gitignored): 125 evaluated photos, coverage only,
  no labels, so no accuracy yet. The fault check judged 121 of them `self_relative`. See `scanner/docs/results.md`.
- The scanner is deployed on Modal at `https://anastabba--texpilot-scanner-scanner.us-east.modal.run`
  with scanner-v8, OWLv2, six custom heads, Dinomaly, and PaddleOCR. The live Yarnflow Worker
  has the Modal URL and proxy token in its secrets. The Worker returned its PIN-session gate
  during verification. A signed-in scan through the live Worker remains unverified.
- In the initial 11 Dec deployment, direct scans used a catalogue garment and real care label. Warm took
  21.03 s (~$0.00111) and cold took 65.75 s (~$0.00347) in estimated CPU and RAM per request.
  See [the deployment guide](scanner/deployment/README.md) for the persistent `modal deploy`
  command, pricing assumptions, and verification steps.
- iPhone WebKit e2e ran and passed on 21 Nov.

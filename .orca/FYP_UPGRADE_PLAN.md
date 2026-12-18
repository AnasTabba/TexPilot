# FYP upgrade plan (15 to 31 Dec 2026)

Branch: `main` (one branch since 16 Dec; pushes to `main` deploy the app live after CI).
Full write-up with sources: the shared Claude Doc "TexPilot: making the FYP a wow".

## Direction (Anas, 15 Dec)

Product first: an app a factory would actually use. Better scanning, a far better UI (scanner
screen, scan animation, smooth scrolling), a sharper use case, and a change of direction if the
current one does not hold up. No demo or jury work until Anas asks.

## The product story

TexPilot learns any fabric in about a minute from a few good photos, finds faults on that cloth,
plans cuts around them, and keeps QC records that show it when anyone edits them.

Why this story: the served fault model learned "normal" from four WFDD laboratory fabrics only. On
121 of 125 real uploads it fell back to "check by eye" (`scanner/docs/results.md`). Learning the
factory's own fabric fixes that, and makes a live demo work on any cloth a juror hands over.

Jury: `FYP27_jury_allocations.xlsx` (Drive, 11 Nov 2026) lists TexPilot under Jury 1,
Cybersecurity and adversarial systems, 11:55 AM to 12:20 PM. Not confirmed as the final panel.
Expect questions on faked evidence and who can approve what.

## Work items

| # | Item | Status |
|---|---|---|
| A1 | Few-shot fabric memory (`training/fault/methods/memory.py`), AnomalyDINO-style patch kNN on DINOv2 | Done, unit tested |
| A2 | Enrolment CLI (`python -m training.fault.enroll`) writing a `method: memory` fault folder | Done, unit tested |
| A3 | `FaultDetector` loads `method: memory` folders | Done, unit tested |
| A4 | Measure on WFDD with 1, 4 and 16 good photos per fabric; report macro F1 first | Next |
| A5 | API: `POST /api/v1/fabrics` to enrol, `fabric_id` on `POST /api/v1/scan` (contract change, both sides) | Planned |
| A6 | "Learn this fabric" screen in the scanner app | Planned |
| A7 | Small real set: 3 fabrics, ~30 good photos each, 10 to 20 with marked faults | Needs cloth |
| B1 | Live camera overlay of fault boxes and cut lines, rupee counter | Planned |
| B2 | Projector overlay (stretch) | Planned |
| C1 | Signed, hash-chained QC records and a verification page | Planned |
| C2 | Maker-checker: nobody accepts their own report (PROPOSALS P3) | Planned, needs Anas's OK (business rule) |
| U | Daily UI improvements, one area at a time, with before/after screenshots | Ongoing |
| D | Demo script and jury slides | Paused: Anas will ask near the end |

## Rules kept from AGENTS.md

Macro F1 first, then accuracy. Name the test set. Lab photos are not phone photos. No invented
outputs. Never write to the live database. Run `make test` and `npm test` before every push.


## UI log

- 15 Dec: Analysing no longer hides the photo. The photo stays dimmed under a tile grid, a line sweeps it top to bottom and each row of tiles lights as the line passes (the fault model reads the cloth in tiles). Status moved to a small card at the bottom; on phones only the headline shows. Off under reduced motion. Screens in `.orca/ui/2026-12-15/`.
- 16 Dec: Result screen. The fault check now comes first and shows one large photo with each marked area boxed and numbered (strongest is 1); tap a box to highlight it; a Photo / Heat map switch replaces the two small side-by-side pictures. Fixed "No answer" breaking letter by letter and the garment card squeezing when there is no garment. New file `yarnflow/src/scanner/FaultView.tsx` + `fault-view.css`. Screens in `.orca/ui/2026-12-16/` (made with a stand-in scan response for the screenshot only). Next: cut lines drawn on the same photo, then the Learn-fabric screen.
- 16 Dec: Cut layout on the photo. The Layout step now draws every piece as dashed cut lines on the cloth photo, numbered to match the table, with the fault-plus-gap areas tinted amber; switching Fixed grid / Shifted strips redraws the pieces one by one. "Plan with sizes" keeps the old dimensioned plan, and printing always uses it. Screens in `.orca/ui/2026-12-16/cut-on-photo-*.png` (stand-in scan response, screenshot only).
- 18 Dec: Roll inspection (`/scan#rolls`). After a mark is confirmed or dismissed the screen moves to the next mark still open (that photo first when it is on another photo; back to the camera when none are left), and the capture card shows "3 marks to confirm" to jump there. On phones the live score is smaller while the roll is open and its first-visit note steps aside once photos come in, so the camera fits higher. The "Waiting to save" line keeps its icon beside the words; counts read "1 defect"/"1 mark"; the map's end labels no longer overlap ("100 m 120 m"); the report says "Grade A" with "1.9 points / 100 yd²" under it and names the inspector on phones (useful on the read-only copy); rolls with no photo show a no-photo mark instead of a black disc. Smooth scrolls jump instead under reduced motion; score marker moves in 200 ms. Files in `yarnflow/src/scanner/roll/`; new `e2e/roll-inspect.spec.ts`. Screens in `.orca/ui/2026-12-18/roll-before-*.png` and `roll-after-*.png` (phone English and Urdu, desktop report).
- 18 Dec: Phone Home, batch and bottom bar. The segmented dial is gone: Home opens with stock on the floor as one figure and "Passed QC 14,200 kg (66%)" in words, then the three counts, then the work waiting on you (now above the batch cards, so it is on the first screen). The bottom bar shows each tab's name under its icon, an open batch has a Back button (to Home, or to Stock with its filter kept), Urdu uses its own comma, empty stage figures on batch cards read quieter. Measured on a phone viewport with the CPU slowed 4x and 124 batches: tap Home to Stock usable 291 ms to 151 ms (first screenful of rows drawn first), layout shift on opening Home 0.0045 to 0, no long tasks while scrolling Home or Stock before or after. Screens in `.orca/ui/2026-12-18/home-before-*` and `home-after-*`.
- 18 Dec: Dispatch on phones (`#/dispatches`, `#/new-dispatch`). The list now puts what the loading bay can act on first (Ready to load, then On hold, Waiting for approval, On the way, Delivered) and each row is the buyer with the weight in its own right-hand column, so the kg figures line up; statuses read in words with their own icons ("Ready to load", "On the way") instead of "Approved" and a raw "dispatched". An opened dispatch is now its own page under the top bar: before, it was a sheet behind the top and bottom bars, so "Back to list" sat under the avatar and the bottom bar covered the form. It leads with the weight in large type, then the action for its status (Vehicle, Transporter, Mark dispatched, whose button stays above the bottom bar while you type), then the steps ("Requested, 18 Dec, 08:25" without the stray commas), then Raise a stock issue as one tappable row with Shortage / Mismatch as two big choices. The new dispatch form is one card instead of a card in a card; options are shorter so they no longer clip, and once a sale and batch are chosen it shows "Left on this sale" and "Ready in this batch" under the weight. Weight fields open the number keypad, vehicle numbers type in capitals; Urdu keeps "40 kg" and dates in the right order. Empty filters say what they wait for and offer New dispatch; Refresh moved under the list. Same API and stored data; drafts and request ids unchanged. New `e2e/dispatch-list.spec.ts`. Screens in `.orca/ui/2026-12-18/dispatch-before-*.png` and `dispatch-after-*.png` (phone, English and Urdu).
- 18 Dec: Sales on phones (`#/invoices`, `#/buyer-rfqs`, `#/dispatch-requests`, `#/buyers`). The four sales lists now use the same list-and-record view as dispatch (its row, figure column and record-page styles moved into `SplitView` and `sales-ui.css`, so both share them). Lists lead with what needs doing: overdue and part-paid invoices before unpaid and paid, accepted quotes and quotes not sent before ones waiting on the buyer, dispatches needing approval first, buyers to approve first. Each row names the buyer (invoices used to show the invoice number twice), statuses read in words ("Part paid", "Not paid yet", "Needs your approval", "Ready to load") and the amount left to collect, quantity or kg sits in a right-hand column. An opened invoice, request or buyer is its own page: before, Back sat below Refresh, a note and New invoice, the money figure wrapped over three lines and the form's Save and Cancel sat partly behind the bottom bar. Now Back is right under the top bar, then a header card with the buyer, status and the key figure in large type, a one-line note on what to do, and the main action (Record payment, Create quotation, Approve dispatch) on the first screen; a form's Save and Cancel stay side by side above the bottom bar. Invoices open with "To collect" across all invoices and New invoice. Urdu keeps dates, kg and PKR in order and uses its own comma. Same API, amounts and stored data; drafts and request ids unchanged. New `e2e/sales-phone.spec.ts`. Screens in `.orca/ui/2026-12-18/sales-before-*.png` and `sales-after-*.png` (phone, English and Urdu).
- 18 Dec: Purchasing on phones (`#/procurement/buying`). The Buying stages (Price requests, Bids, Orders, Arriving, To inspect) now use the same list-and-record view as sales and dispatch. Lists lead with what needs doing: bids to review (cheapest first) before ones waiting for admin, late orders before ones waiting for dispatch, price requests ready to choose a bid first. Each row names the supplier (or request), statuses read in words ("To review", "Taking bids", "On the way", "Late from supplier") instead of "Submitted" and "Dispatched", and the price per kg or quantity sits in a right-hand column. An opened request, bid or order is its own page: before, it was a full-screen sheet over the top and bottom bars, Review and accept or Register arrival sat far below the first screen, and the Save bars of the new request and accept forms floated over the fields. Now Back is under the top bar, a header card with the key figure in large type, a one-line note, and the main action on the first screen; an opened form scrolls up so Save and Cancel stay above the bottom bar. The stage strip no longer clips "Orders". Urdu keeps dates, kg and PKR in order. Suppliers directory and ToProduction (a dialog, not a list) left as they were. Same API, amounts and stored data; drafts and request ids unchanged. Opening a record adds a history entry, so the phone's Back returns to the list. New `e2e/purchasing-phone.spec.ts`. Screens in `.orca/ui/2026-12-18/purchase-before-*.png` and `purchase-after-*.png` (phone, English and Urdu).

# AGENT ASSIGNMENTS

All paths relative to `/Users/zuhairmerchant/TexPilot/yarnflow`. OWN = only you edit it. Anything not listed: read only.
Every agent: no `npm run build`, no Playwright, no `wrangler` (QA phase does those). You may run `npm test` and `npx tsc -b`.
New CSS goes in your own component CSS file (create one if needed) imported from your component, not in `yarnflow.css`.

## T1 — Shell and stock screens (Claude Code subagent)
OWN: `src/LiveApp.tsx`, `src/ui.tsx`, `src/ui.css`, `src/forms.tsx`, `src/BarcodeScanner.tsx`, `src/inventory-client.ts`, `src/ToProduction.tsx`, `src/CorrectionForm.tsx`, `src/IncomingStock.tsx`, `src/InspectArrival.tsx`, `src/CommandPalette.tsx`, new `src/stock-*.ts(x)`/`src/stock-*.css`, new tests `tests/stock-display*.test.ts`.
Findings: B1, W3 (adjust stock), U2 (own files), U4 (StatusTag palette), U5 (breadcrumbs), U6, U7, U8, U13, F6.

## T2 — Home, notifications, activity, reports, team, sign-in panel (Claude Code subagent)
OWN: `src/Notifications.tsx`, `src/AttentionWidget.tsx`, `src/attention-widget.css`, `src/routes.ts`, `src/roles.ts` (read; edit only if B6 routing needs it), `src/AdminScreens.tsx`, `src/admin-screens.css`, `src/Team.tsx`, `src/people-ui.css`, `src/SignIn.tsx`, `src/auth.css` (layout only), `src/Chat.tsx` (loading state only), new `src/home-*.ts(x)`/`src/audit-*.ts`, tests `tests/routes*.test.ts`, `tests/audit-text*.test.ts`.
Findings: B6, B7 (Home side, after T3's HANDOFF note), W2, U1, U4 (notifications), U5 (activity filters), U9, U10, U11 (chat), U14, F10 (filters).

## T3 — Reporting consistency (OpenAI Codex CLI)
OWN: `server/analytics.mjs`, `src/AnalyticsKit.tsx`, `src/analytics.css`, `src/RangeSelect.tsx`, `src/range-buckets.ts`, `tests/analytics.test.mjs`, new `tests/reporting-consistency.test.mjs`.
May edit GET-only read queries in other server files ONLY if a count is wrong there, and must list every such edit in findings/T3.md. No POST handler, no write query, no schema.
Findings: B7, U11 (analytics loading). Write a HANDOFF note telling T2 exactly what Home should read.

## T4 — Procurement and Incoming QC screens (Claude Code subagent)
OWN: `src/Procurement.tsx`, `src/PurchaseOrders.tsx`, `src/purchase-orders.css`, `src/ShipmentTracking.tsx`, `src/shipment-tracking.css`, `src/IncomingFabricQC.tsx`, `src/incoming-fabric-qc.css`, `src/qc-drafts.ts`(read), new `src/procurement-*.ts(x)`.
Findings: B5, W1, W3 (price request native confirm), U2/U3 (own files), U5 (procurement tabs), U12.

## Review (OpenCode CLI + Codex CLI, read-only)
OpenCode reviews T1 and T2 diffs; Codex reviews T4 diff; a Claude subagent reviews T3 diff. Check: no business logic / schema / auth change, no hidden actions, RTL, a11y, regressions.

## QA (Claude Code subagent; stands in for Google Antigravity, which is not installed)
Build, Playwright e2e, screenshots at all breakpoints EN+UR, RBAC verification for the 6 roles (test only).

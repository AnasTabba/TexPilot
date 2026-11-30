# MASTER PLAN — YarnFlow audit remediation (UI/UX scope)

Source: `~/Downloads/YarnFlow UI UX & QA Audit.md` (22 Nov 2026, readiness 5/10).
Scope narrowed by the owner on 25 Nov 2026: see WAKEUP.md "Hard constraints". The audit's
rule-changing recommendations are documented in PROPOSALS.md and not built.

## Baseline (25 Nov 2026, before any change)
- `npm test` (yarnflow): 988/988 pass. `tsc -b`: clean.
- Stack: React 19 + Vite SPA (`yarnflow/src`), Cloudflare Worker + D1 (`yarnflow/server`), local
  dev/test on node:sqlite (`scripts/dev-server.mjs`, in-memory with `YARNFLOW_TEST_MODE=1`).
- Routing: hash routes `#/<section>/<tab>/<id>` (`src/routes.ts`, `src/roles.ts`).

## Phases
1. Discovery and verification (done by orchestrator; per-domain verification inside each task).
2. Implementation in parallel, strict file ownership (AGENT_ASSIGNMENTS.md):
   - T1 shell + stock screens (LiveApp.tsx)
   - T2 home, notifications, audit log, reports, team, sign-in panel
   - T3 reporting consistency B7 (read-only server queries + analytics UI)
   - T4 procurement + incoming QC screens
3. Independent review: a different agent reviews each task's diff, specifically checking that no
   business logic, schema or auth changed.
4. QA: unit tests, typecheck, build, Playwright e2e, screenshots at 1440/1280/1200/1084/1024/768/750/390 px, EN + UR.
5. Final report: `AUDIT_REMEDIATION_REPORT.md`.

## Dependencies
- T3 decides what Home KPIs should read; T2 consumes that (via HANDOFF note) after T3 finishes.
- Status palette (ui.tsx StatusTag) is owned by T1; T2/T4 use it, don't fork it.

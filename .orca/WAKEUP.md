# Start here

For current work, read [AGENTS.md](../AGENTS.md) and the [TexPilot handover](HANDOFF.md).
The instructions below were for the November 2026 factory UI audit, completed in `6a075d8`.

## Archived audit coordination

1. Read this file, then `MASTER_PLAN.md`, `AUDIT_TRACKER.md`, `PROGRESS.md`, `HANDOFF.md`.
2. Read `AGENT_ASSIGNMENTS.md`: find your task, the files you OWN, and the files you must NOT touch.
3. Run `git status --short` and `git diff --stat` in `/Users/zuhairmerchant/TexPilot`. Other agents may be editing other files at the same time. Never revert, stash, checkout, reset or reformat files you do not own.
4. Resume from the last checkpoint recorded under your name in `PROGRESS.md`.
5. Before you stop: update your rows in `AUDIT_TRACKER.md`, append to `PROGRESS.md`, and write your result to `findings/<your-agent-id>.md`.

## Hard constraints from the owner (25 Nov 2026) — non-negotiable

- **No business logic changes.** Server rules, state transitions, permissions, approvals, stock/ledger rules, QC flow, admin intervention: unchanged.
- **No database schema changes or migrations.** Nothing new in `yarnflow/drizzle/`.
- **No authentication changes.** `server/auth.mjs`, sign-in, PIN rules, sessions, lockout: unchanged.
- **Do not hide or disable any action the server accepts today** (e.g. Reverse after dispatch stays). Layout, wording, colour, navigation only.
- No confirmation steps added to existing actions (role change etc.).
- Allowed: UI/UX, layout, navigation, accessibility, English/Urdu RTL, display-only derivations from data the client already has (B1), read-only reporting query fixes (B7).
- Rule-changing items go to `PROPOSALS.md`, not code.
- AGENTS.md: work on `main`, no branches. Never write to the live D1 database `yarnflow-db`; never run `wrangler` against remote; never deploy. Use the in-memory test server only.
- Do not commit. The orchestrator decides about commits.
- Bilingual strings: use the existing inline `t('English', 'اردو')` pattern so no shared translation file becomes a hotspot.

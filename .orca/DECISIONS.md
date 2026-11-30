# DECISIONS

| Date | Decision | Reason |
|---|---|---|
| 25 Nov 2026 | No business logic, schema or auth changes. UI/UX + display + read-only reporting only. | Owner instruction ("no business logic should be changed. this is a major correction"; "drop Database, Authentication"). |
| 25 Nov 2026 | B1 fixed display-only: badge/filters/counts derived from existing balances and movements; stored `lots.quality` untouched. | Owner approved display-only fix. |
| 25 Nov 2026 | B3 not changed: Reverse stays visible and enabled. | Owner: do not hide actions the server accepts. |
| 25 Nov 2026 | B7 fixed as read-only reporting queries, with a visible period label and All time. | Owner approved reporting fix. |
| 25 Nov 2026 | Security items (unique PIN, forced PIN change, idle lock, switch user, role-change confirmation) documented only. | Owner: document only. |
| 25 Nov 2026 | Work on `main` in one working tree with strict per-file ownership instead of branches/worktrees. | AGENTS.md forbids branches; Orca worktrees would create them. |
| 25 Nov 2026 | Agents: Claude Code subagents (T1, T2, T4, QA), OpenAI Codex CLI (T3, review), OpenCode CLI (independent review, free model `opencode/deepseek-v4.1-flash-free` because the default model has no credits). Google Antigravity is not installed on this machine; its UI/browser role goes to a Claude subagent using Playwright. | Availability checked 25 Nov 2026. |
| 25 Nov 2026 | No commits by agents; orchestrator leaves changes uncommitted until the owner asks. | Commit only on request. |

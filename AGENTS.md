# BT-backlog agent rules

This repository follows the BT Labs studio rules. Read `../BT-labs/AGENTS.md` and follow it; paths in it are
relative to `../BT-labs/`. That includes `../BT-labs/.agents/BEST_PRACTICES.md` before editing and the skills it
lists in `../BT-labs/.agents/skills/`.

- Plans, task files, handoffs, decisions and approvals are private and never stored in this repository. Read and
  update them where the studio rules say.
- Technical choices for this code: `docs/decisions.md`. Checks: `pnpm check`, with the database running
  (`docker compose up -d --wait db`).
- Branches `task/NNN-short-name` from `main`; merging and pushing follow the studio's approval gates.
- Claude Code: start the session in `../BT-labs`, where the role subagents are available, and add this
  repository with `--add-dir`.

---
id: 001
title: Build the importer
product: alpha
role: developer   # researcher | developer
status: review    # todo | done
provider: claude
depends_on: []
branch: task/001-importer
---

# 001 — Build the importer

## Context

Why this task exists.

## Acceptance criteria

- [x] Reads every file
- [ ] Writes a report
- [X] Keeps checked boxes

## Notes

Never write to the source files.

## Handoff

_Updated by the agent working on the task. Must allow anyone to continue cold._

- **Done (on branch `task/001`):** parser and report.
  - New: `import-tasks.ts`
- **In progress:** fixtures
- **Next steps:** run it on the real folder
- **How to verify:** `pnpm test`
- **Open questions / blockers:** none
- **Last updated:** 2026-12-14 10:00 by codex
- **2026-12-15 (claude):** follow-up note

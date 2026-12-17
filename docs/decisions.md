# Decisions

Technical decisions for this repository, with the reason for each. Newest decisions are added at the end of
their section. Every dependency is pinned to an exact version (`save-exact=true` in `.npmrc`) and listed here.

## Runtime and tooling

- **Node.js 24.19.0** (`.nvmrc`, `engines`). The version installed on the development PC. Node 24 can run the
  TypeScript maintenance scripts directly (type stripping), and has `process.loadEnvFile`, so no `dotenv` package
  is needed.
- **pnpm 11.22.0** (`packageManager`). Studio default. pnpm's minimum release age policy stays on: a version
  must be at least one day old before pnpm installs it. Where the newest release of a package was younger, the
  previous release was pinned instead of adding an exception to the policy.
- **`shellEmulator: true`** (`pnpm-workspace.yaml`): pnpm runs package scripts in its own cross-platform shell,
  so a script can set an environment variable as `NAME=value command` on Windows too.
- **`pnpm test` runs every package with `--no-bail`**: a failing package does not hide whether the others pass;
  pnpm lists the failed packages at the end and the command still exits with an error.
- **TypeScript 6.0.3**, strict, plus `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`
  (`tsconfig.base.json`). TypeScript 7 exists, but `typescript-eslint` and `eslint-config-next` support
  TypeScript below 6.1 only.

## Repository layout

pnpm workspace with three packages:

- `apps/api`: NestJS API.
- `apps/web`: Next.js web app.
- `scripts`: maintenance scripts (database backup and restore) and their tests.

No shared package yet. The API and the web app share only the shape of the `/health` response; a
`packages/shared` folder is added when there is real shared code (for example task status names in task 002),
not before.

## Database access

- **Query layer: Kysely with plain SQL migrations, from task 002.** Kysely is a typed query builder with no code
  generation step, no native engine binary and no runtime dependencies besides the `pg` driver. Its migrator
  supports `up` and `down`, which task 002 needs (migrations must roll back or rebuild cleanly). Constraints the
  PRD requires (status and role check constraints, unique `(run, sequence number)`) are written as SQL, which
  keeps them visible and testable. Prisma was not chosen because it generates a client and its schema language
  expresses check constraints only through raw SQL migrations anyway; Drizzle Kit generates forward migrations
  only; TypeORM relies on decorators and runtime reflection for entities, which hides the SQL the tests must
  check. Kysely is not installed yet: task 001 needs only `SELECT 1`, which `pg` does directly.
- **`kysely` 0.29.9** (task 002, MIT, no dependencies). The newest stable release; 0.30 is in beta. It is an ES
  module only; the CommonJS API loads it through Node 24's `require(esm)`. Migrations import `Migrator` from
  `kysely/migration`. The client uses Kysely's `CamelCasePlugin`: SQL and migrations use snake_case, TypeScript
  uses camelCase.
- **`pg` 8.23.1**: PostgreSQL driver for Node.js (MIT). Used by the API health check and later by Kysely. Every
  connection and query has a 2 second timeout (`DATABASE_TIMEOUT_MS`).
- **PostgreSQL 17.12** in Docker (`postgres:17.12-alpine`). Version 17 keeps the standard data volume path;
  the port is published on `127.0.0.1` only, on host port 5433 by default, because 5432 is often taken by a
  locally installed PostgreSQL.

## Data model (task 002)

- **Migrations** are TypeScript files in `apps/api/src/database/migrations/` with raw SQL, listed in order in
  `migrator.ts` (no file scanning, so the build and the tests load the same list). `pnpm db:migrate` applies them;
  `down` rolls back the latest; `rebuild --confirm` rolls back all and applies them again. An applied migration is
  never edited; value lists are written out in the migration, not imported, so a later code change cannot alter
  an old migration.
- **Ids** are `bigint` identity columns. `pg` returns `bigint` as a string, so ids are strings in TypeScript.
- **Department and role**: the five departments and twelve roles are the folders and role files of the studio's
  `.claude/agents/` on 2026-12-14. A `roles (department, name)` table holds the pairs; `tasks (department, role)`
  is a foreign key to it, so a role outside its department is rejected by the database, and `tasks.department` also
  has its own check. `src/database/vocabulary.ts` repeats the lists for TypeScript; a test compares both. A new
  role or department needs a migration.
- **Priority** is `high`, `medium` (default) or `low`. The PRD names the field without values; three levels are
  enough to sort a personal backlog and read better than numbers.
- **Position** is a non-negative integer, unique per project. The constraint is deferrable, so a reorder (task
  003) can move several tasks inside one transaction. New tasks go to the end; the project row is locked while the
  position is chosen.
- **Imported tasks** keep their source markdown path in `tasks.source_file` (unique), which task 005 uses to skip
  files it has already imported.
- **Handoff**: one row per task (the current state, as in the task files), replaced on each save. A save that
  changes the text copies the replaced row to `handoff_history` in the same statement (migration 0005, task 008).
- **Runs** store the start provider and the current provider (they differ after a switch), the permission
  profile name, `running`/`succeeded`/`failed`/`cancelled`, times, final message and commit hashes (`text[]`). A
  partial unique index allows one running run per task. Run folder and JSONL path come with task 006.
- **Run events**: primary key `(run_id, sequence)`; inserts use `ON CONFLICT DO NOTHING`, so reading a JSONL file
  again stores nothing twice. `schema_version` is text and `payload` is `jsonb` as written by the runtime: the
  event schema belongs to the runtime (runtime task 018), so no event fields are defined here.
- **Approvals**: a check constraint makes a decision, a non-empty comment and the decision time appear together;
  a decided request cannot be decided again (the update only matches undecided rows).
- **Timestamps** come from the database clock (`now()`), also for finish and decision times: the host clock can be
  behind the database container's, which broke a `finished_at >= started_at` check in a test.
- **`updated_at`** of projects and tasks is set by a `BEFORE UPDATE` trigger with `now()` (migration 0002), so no
  caller can write a host time. `tasks.status_changed_at` is set by a trigger on insert and whenever the status
  changes; the UI shows it as "status changed at". A column was chosen over a status history table: the PRD asks
  only when a task last changed.
- **Cancelling a project** sets `projects.cancelled_at` (migration 0002). Its tasks keep their own status.
- Deleting a project, task or run that has history is refused (`ON DELETE RESTRICT`); handoffs and run events are
  deleted with their task or run.

- **Approval outcomes (migration 0003, task 009).** A request names the status an approval gives the task
  (`status_on_approve`, default `todo`; `waiting_for_approval` is refused because it would wait for nothing); a
  decision stores `decided_by` (`owner`: one user, no login) and the status the task got
  (`status_after_decision`). A partial unique index allows one pending request per task, so deciding it says
  without ambiguity where the task goes; a second request answers 409 until the first is decided. Request and
  decision change the approval and the task in one transaction.

## API (`apps/api`)

- **`@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express` 12.6.3**: NestJS, the studio's API framework
  (`docs/tech/stack.md` of the studio). Express is the default and best documented platform.
- **`reflect-metadata` 0.2.2, `rxjs` 7.8.2**: required peer dependencies of NestJS.
- **`pino` 10.4.0, `pino-http` 11.0.0, `nestjs-pino` 5.3.2**: Pino is the studio's logger; `nestjs-pino` makes it
  the Nest logger and adds request logging; `pino-http` is its required peer.
- The API listens on `127.0.0.1` only. The host is a constant (`LISTEN_HOST` in `src/config.ts`), not a setting,
  because the API has no authentication. `test/server.test.ts` checks the bound address.
- The database values come from the root `.env` through `process.loadEnvFile`; variables already set in the
  environment win. `@nestjs/config` is not used: four variables do not need it.
- **Settings (task 012).** One catalogue per part of the app (`apps/api/src/config.ts`, `apps/web/src/config.ts`,
  `scripts/lib/config.ts`) holds each setting's variable, default, unit and bounds, and checks every value at
  start. No configuration library: a typed object and one check function cover integers in a range, choices and
  paths, which is all the settings need, and the catalogue is also what the settings page and `docs/settings.md`
  are built from. `scripts/test/settings-literals.test.ts` keeps the values out of other modules.
- **One configuration file (owner requirement 2026-12-17).** Every setting of the API, the web app and the scripts
  is in `backlog.config.json` at the repository root (sections `api`, `web`, `scripts`); `backlog.config.example.json`
  lists them with defaults and notes. `.env` keeps only the database values, which Docker Compose reads too; a start
  stops while `.env` still sets a moved variable, so no value is ignored silently. The file is the single source: the
  settings page writes it (only the changed entries, notes kept, written to a temporary file and renamed, saves one at
  a time), and the API reads it again when its time or size changes (one `stat` per use), so a hand edit and a page
  save apply the same way without a restart. While the file is invalid the last valid values stay in effect, the page
  shows the problem and saving is refused (409); a start stops on it. Migration 0008 drops the `settings` table;
  `setting_changes` stays as the record of page changes (who, when, old and new value in the file). JSON, not a
  format with comments, because Node reads it without a dependency; the `about` notes stand in for comments.
- **Usage threshold default (owner decision 2026-12-17).** `api.quotaThresholdPercent` is empty by default and the
  agent profile's `quota_threshold` applies (the runtime's default without a profile); the app passes a threshold
  only when the owner sets one. A run stores the threshold it used and its source (`app`, `profile`, `runtime`);
  `quota_threshold` became `real`, as a profile's share can be a fraction of a percent.
- **Run workspace (task 012).** A project's runs run in `workspacePath` (else `repositoryPath`). Studio products
  keep task files in `products/<app>/tasks/` while the runtime runs in the studio root; the import sets the root.
- The `X-Powered-By` header is turned off.
- Dev dependencies: `@types/express` 5.0.6 and `@types/pg` 8.23.1 (types only).
- **Backlog endpoints (task 003).** Controllers call the repository functions through a `KYSELY` provider that
  shares the module's pool. Input is checked by plain functions in `src/common/input.ts` and each feature's
  `*.input.ts`, not by `class-validator`: the rules are few, and no new dependency is needed. Invalid input answers
  `400 {"statusCode":400,"error":"Bad Request","message":"…","field":"…"}`; unknown or malformed ids answer 404;
  a duplicate project name answers 409 with `field: "name"`; other errors answer Nest's plain
  `500 {"statusCode":500,"message":"Internal server error"}` without details. Unknown body or query fields are
  rejected, so a typo is not silently ignored.
- A task's department is derived from its role (every role belongs to one department), so clients send only the
  role. A task cannot move to another project. `position` changes only through `POST /tasks/:id/move`, which
  locks the project row, defers the unique `(project_id, position)` constraint and shifts the tasks in between by
  one, so positions stay `0..n-1`.

- **Markdown import (task 005)** is a command (`src/import/`), not an endpoint: it reads local files once. Each
  file is its own transaction (task and handoff together), so a failing file does not stop or half-import the
  rest. `source_file` is stored as `<product>/tasks/<file>.md` in lower case with forward slashes, independent of
  the root folder and drive letter, so a re-import from another clone or path still matches (QA 002, F3). The
  product folder path stands in for a project's repository path until it is changed in the app.
- Import mapping. Statuses compare after lower case, spaces and hyphens as underscores:

  | In the file | In the app |
  |---|---|
  | one of the app's statuses | the same |
  | `blocked`, `open`, `draft`, `planned`, `backlog` | `todo` |
  | `wip`, `started` | `in_progress` |
  | `in_review`, `qa` | `review` |
  | `waiting`, `waiting_approval`, `needs_approval` | `waiting_for_approval` |
  | `quota` | `waiting_for_quota` |
  | `finished`, `complete`, `completed`, `closed`, `merged`, `shipped` | `done` |
  | `canceled`, `withdrawn`, `dropped` | `cancelled` |
  | empty, missing or anything else | `todo` |

  Role: an app role is kept; a value naming several (`researcher, then designer`) takes the first known role;
  none gives `developer`. Priority: `high`/`medium`/`low`, otherwise `medium`. Title: front matter, else the
  `#` heading. Handoff items are matched by their bold label's first words (`Done (uncommitted…):` is Done);
  items without a template label (dated notes) are kept under Done; `Last updated … by <author>` gives the
  author, otherwise `import`. Every mapping applied is printed per file.

### Runs (task 006)

- **The runtime is a separate process, started per run.** The API runs `node <runtime>/src/run-task.ts` with
  `--run-id`, so it knows the run folder before the runtime creates it, and reads `events.jsonl` there every
  poll interval (`api.pollIntervalMs`). A run gets the app's usage threshold when the owner set one:
  `--quota-threshold`, or a copy of the agent profile with `quota_threshold` set, because the runtime refuses the
  flag next to a profile that sets one. No IPC and no shared library: the JSONL file is the contract (`bt-run-events/1`).
- **Detached and hidden.** An API restart does not stop agents. The read position (bytes and lines) is stored
  with the events in one transaction, so a restart neither skips nor repeats lines. A run whose process is gone
  without a finish event is failed with the exit code (when this API started it) and the runtime's last log line.
- **Sequence = line number.** The runtime's `seq` equals the line number; using the line number keeps unreadable
  lines (not JSON, unknown schema) in order too. A stored line read again with a different payload fails the run.
- **Task status after a run** comes from the runtime's `run.finished` status, else from the task file's front
  matter; each is used only when it is one of the app's statuses (task 008). An invalid one is ignored with a run
  warning; with no valid status the task goes back to `todo`.
- **The agent's environment** gets the API's environment without `POSTGRES_*` and `BT_*` (the configuration file's
  location included).

### Handoff round trip (task 008)

- **The task file lives in the backlog's own run folder**, `docs/.agent-runs/backlog/<run id>/task.md`, beside the
  runtime's `docs/.agent-runs/<run id>/`, with the runtime's output in `runtime.log`. The runtime refuses a run folder
  that already exists, so the API cannot write into the runtime's folder before the start. One folder per run keeps
  every run's last task file.
- **Export.** Front matter `id`, `status: in_progress`, `provider` (both unquoted; the runtime rewrites them),
  `role`, `priority`; then `# title`, the description, `## Acceptance criteria` and `## Handoff` with all five
  template labels and a `Last updated … by …` line. Multi-line values are written as list continuation lines
  indented by two spaces, and the parser removes at most the marker's width (Markdown's rule), so indented lines in a
  value survive. The file is written to a temporary file and renamed, so a stopped API leaves a complete file.
- **Read back.** Each poll compares the file's SHA-256 with the last one read (`runs.task_file_digest`, also set at
  export). A change is read once the file is the same at two polls in a row (about 500 ms), so a file caught half
  written is not reported as damaged; at the run end it is read at once. A changed handoff replaces the stored one;
  its author is the run's current provider (the file's own `Last updated` line is not trusted, as agents leave it
  stale).
- **Refused, with a run warning** (`runs.warnings`, shown on the run page, each text once): a file that does not
  parse, no `## Handoff` section or more than one, a template label missing or repeated, text outside the labels,
  every value emptied while a handoff is stored, and a status outside the app's list. A refused handoff leaves the
  stored one untouched and the file stays in the run folder. A status is applied only at the run end, never during
  the run.
- The import parser keeps the description's text as written (blank lines after headings included), so a description
  exported to a task file reads back unchanged.

- **Live events** use `GET /runs/:id/events/stream`. `after=N` is exclusive (default 0); the browser's
  `Last-Event-ID` header takes precedence on reconnect. Each `run-event` frame has its stored sequence as the
  SSE `id` and the stored event row as JSON `data`. Replay drains every page before following new events.
  A terminal run sends a `run-state` frame with the stored run result and closes, including failures without a
  runtime finish event. `run-state` has no sequence ID.
  Runtime JSON keys, including nested fields, retain their original spelling rather than the database
  mapper's camelCase column convention.
- **Streams poll stored events every 250 ms**, after the worker's 500 ms JSONL ingestion. They borrow a database
  connection only for each query, respect response backpressure, send a heartbeat every 10 seconds, and close
  after 60 seconds so a browser reconnects with its cursor. Disconnect and API shutdown stop the polling task;
  neither stops the runtime. A database error closes the stream for replay on reconnect.

## Web (`apps/web`)

- **`next` 16.5.1, `react` and `react-dom` 19.3.1**: the studio's web framework. The home page is a server
  component that calls the API from the server, so the browser never talks to the API directly and no CORS
  configuration is needed.
- The dev and production servers bind to `127.0.0.1` (`--hostname` in `package.json`).
- **Next.js telemetry is off.** Every script that runs `next` starts with `NEXT_TELEMETRY_DISABLED=1`, so
  `next dev`, `next build` and `next start` send no usage data to Vercel on any machine or fresh clone; the app
  collects nothing (PRD). Next reads the variable once at start-up, so setting it in `next.config.ts` is too late.
  `test/telemetry.test.ts` checks the scripts and runs `next telemetry status` through pnpm. Run `next` through
  these scripts, not with `npx next`.
- `agentRules: false` and `experimental.agentUpgrade: false` in `next.config.ts`: `next dev` otherwise writes an
  `AGENTS.md` file with its own instructions for AI agents into the app folder.
- **Backlog UI (task 004).** Pages are server components that read the API on each request
  (`src/api/backlog-api.ts`, 5 s timeout, results instead of exceptions so each list has an error state). Forms
  post to server actions (`src/app/actions.ts`), which call the API and return its field errors; the forms show
  them under the field (`aria-describedby`, `aria-invalid`) and in a focused error summary. Client components
  are only the forms, the reorderable task list and the confirm button. Filters are in the URL. Reordering uses
  the browser's drag and drop plus Up and Down buttons, no library; a filtered list moves a task past the
  neighbouring visible task. Each route has its own loading placeholder shaped like the page. Status is always
  written as text; colours come from the tokens in `globals.css` (light and dark).
- The value lists (statuses, roles, priorities) are copied in `src/api/vocabulary.ts`;
  `test/vocabulary.test.ts` compares them with the API's. They move to a shared package when more code is shared.
- **Run pages** load stored history on the server. Running pages subscribe through a same-origin Next.js route
  that forwards the cursor and streams bytes without buffering. Its upstream connection timeout is 5 seconds
  and its lifetime is bounded to 65 seconds; browser cancellation aborts upstream. Native SSE reconnects use
  event IDs; a fatal HTTP response is retried with a fresh source and the latest cursor. Finished pages open
  no stream. Current-step announcements exclude the elapsed-time ticks. Provider switches use explicit text
  naming both providers and the runtime reason/detail, plus bold type and a border.
- Dev dependencies: `@testing-library/react` 16.3.3 and `@testing-library/dom` 10.4.2 (component tests that query
  like a user), `jsdom` 31.3.0 (DOM for those tests), `@types/react` 19.3.3 and `@types/react-dom` 19.3.0.

## Tests

- **Vitest 5.1.2** for the API, the web app and the scripts. One runner for the whole repository; it runs
  TypeScript and TSX without a separate compile step and works with ES modules. Jest was the alternative: it is
  Nest's default, but needs `ts-jest` or Babel for TypeScript and extra setup for ES modules.
- **`vite` 8.4.2**: required peer dependency of Vitest 5.
- **`unplugin-swc` 2.0.0 and `@swc/core` 1.16.30**: Vite's transformer does not emit decorator metadata, which
  NestJS dependency injection needs. SWC does; this is the setup the NestJS documentation describes for Vitest.
  `@swc/core`'s install script is disabled (`allowBuilds` in `pnpm-workspace.yaml`): its binary comes as an
  optional dependency and the script only re-checks it.
- API and script tests run against the real Docker database, not a mock. They need `docker compose up -d db`.
  Without `.env` or a running database they fail (never skip) with one message that says what to start.
  Database tests create their own database with a random name (`bt_backlog_test_*`), migrate it and drop it at the
  end, so test files run in parallel and never touch the main database.
- **Local browser checks:** `pnpm --filter @bt-backlog/web test:e2e` builds the API and runs Chromium with
  Playwright 1.63.0 and axe-core 4.14.1 (development dependencies). The API runs in the test process on
  127.0.0.1:3101 against a disposable migrated database; Next.js runs on 127.0.0.1:3100. The fake runtime waits
  for the browser subscription before writing timestamped progress. The test measures writer-release-to-page
  latency (an upper bound on JSONL-to-page latency), HTTP recovery, results, finished-page reloads, tab closure,
  accessibility and reflow. No real provider is called. Chromium must already be installed locally.

## Lint

- **ESLint 9.39.5 and `@eslint/js` 9.39.5**. ESLint 10 exists, but `eslint-plugin-react`, `eslint-plugin-import`
  and `eslint-plugin-jsx-a11y` (used by `eslint-config-next`) support ESLint 9 at most.
- **`typescript-eslint` 8.75.0**: type-aware lint rules for all TypeScript in the repository.
- **`eslint-config-next` 16.5.1**: Next.js, React, React Hooks, import and accessibility rules, applied to
  `apps/web` only. Its parser setup is replaced by the shared typescript-eslint one.
- **`globals` 17.15.0**: Node and browser global names for ESLint.
- `@types/node` 24.19.5 matches the Node major version.

## Maintenance scripts

- `scripts/db-backup.ts` and `scripts/db-restore.ts` run `pg_dump` and `psql` inside the database container
  (`docker compose exec`), so no PostgreSQL client is needed on the host and the password never appears on a
  command line. Dumps are plain SQL without owners or privileges, so they restore into any database.
- A restore creates the target database when it is missing and refuses a database that already holds tables.
- Dumps go to `backups/`, which is not tracked: they contain task text.

# bt-backlog

I run AI coding agents (Claude Code and Codex) on my own PC. Their tasks, handoffs and approvals ended up spread
over markdown files and terminal windows. This app is meant to put them in one place: a backlog of tasks, a live
view of a running agent, the handoff it leaves, and the approvals I have to decide.

Right now it has the backlog and approvals: web pages for projects, tasks (create, edit, filter, reorder by drag or
keyboard) and approval requests, a NestJS API behind them, a one-time import of the studio's markdown task files,
PostgreSQL in Docker with tables for projects, tasks, handoffs, runs, run events and approvals, and backup and
restore scripts. Starting agent runs and the live run view wait for the runtime's event schema.

## Local only

The app has no login. It is built to run on one PC and nowhere else:

- the API and the web app listen on `127.0.0.1` only;
- the database port is published on `127.0.0.1` only;
- the database password lives in `.env`, which Git ignores.
- Next.js telemetry is switched off in the web app's scripts, so nothing is sent to Vercel.

Do not expose any of these ports to a network.

## What you need

- Node.js 24 (see `.nvmrc`)
- pnpm 11 (`corepack enable` picks the version from `package.json`)
- Docker Desktop, or another Docker engine with Compose

## Setup

```sh
cp .env.example .env        # then fill in POSTGRES_USER, POSTGRES_PASSWORD and POSTGRES_DB
docker compose up -d --wait db
pnpm install --frozen-lockfile
pnpm db:migrate             # creates the tables
```

`POSTGRES_PORT` defaults to 5433 so it does not clash with a locally installed PostgreSQL on 5432. `API_PORT`
defaults to 3001. The web app runs on port 3000.

## Run it

In two terminals:

```sh
pnpm dev:api    # builds and starts the API on http://127.0.0.1:3001
pnpm dev:web    # starts the web app on http://127.0.0.1:3000
```

Open http://127.0.0.1:3000: the projects, with whether the API and the database answer. A project page lists its
tasks (filter by status and role in the URL, reorder by dragging or with Up and Down); a task page shows its
handoff and approval requests and edits the task; Approvals lists the pending requests. `GET /health` on the API
returns `200 {"status":"ok","database":"up"}`, or `503` when the database cannot be reached.

### Backlog API

| Endpoint | What it does |
|---|---|
| `POST /projects` | create a project: `name`, `repositoryPath` |
| `GET /projects`, `GET /projects/:id` | list projects by name, read one |
| `PATCH /projects/:id` | change `name` or `repositoryPath` |
| `POST /projects/:id/cancel` | mark the project cancelled (`cancelledAt`) |
| `POST /tasks` | create a task at the end of its project: `projectId`, `title`, `role`, optional `description`, `acceptanceCriteria`, `priority`, `status` |
| `GET /tasks?projectId=&status=&role=` | list tasks, each filter optional, in project and position order |
| `GET /tasks/:id`, `PATCH /tasks/:id` | read a task, change its text, role, priority or status |
| `POST /tasks/:id/cancel` | set the status to `cancelled` |
| `POST /tasks/:id/move` | move a task to `position` (0-based) within its project; returns the project's tasks in order |
| `GET /tasks/:id/handoff` | the task's current handoff, or `{"handoff": null}` |
| `POST /tasks/:id/runs` | `{"provider": "claude"}` starts the task through the agent runtime (see "Agent runs"); 409 while the task has a running run, including one started outside the app |
| `GET /tasks/:id/runs` | the task's runs, newest first |
| `GET /projects/:id/runs` | the project's runs, newest first, including runs started outside the app and runs not linked to a task |
| `GET /runs/:id` | one run: status, current provider, final message, commits, failure reason |
| `GET /runs/:id/events?after=N` | the run's stored events after sequence `N`, oldest first, up to 500 |
| `POST /tasks/:id/approvals` | request an approval: `request`, optional `evidence`, `statusOnApprove` (default `todo`); sets the task to `waiting_for_approval`; 409 while one is pending |
| `GET /approvals?taskId=&pending=true\|false` | requests with their task and project; pending oldest first, then decided newest first |
| `GET /approvals/:id` | read one request |
| `POST /approvals/:id/decide` | `decision` (`approved`/`rejected`), required `comment`, optional `status` for a rejection (default `todo`); an approval moves the task to `statusOnApprove`; a second decision answers 409 |

Tasks carry `statusChangedAt`, the time of their last status change. Invalid input returns 400 with the
message and the `field` it is about; unknown ids return 404.

```sh
curl -s -X POST http://127.0.0.1:3001/projects -H 'content-type: application/json' \
  -d '{"name":"Backlog","repositoryPath":"C:/dev/bt-backlog"}'
```

## Agent runs

The API starts a task through the agent runtime (a separate repository) and stores its events as they are
written. Set `BT_RUNTIME_ENTRY` in `.env` to the runtime's `src/run-task.ts`; optionally `BT_AGENT_PROFILE` (an
agent config passed as `--profile`) and `BT_RUN_TIMEOUT_SECONDS`. Each project repository needs the runtime's
setup once (`node <runtime>/src/run-task.ts --init` in it), which ignores `docs/HANDOFF.md` and
`docs/.agent-runs/`. The API writes the task file and the runtime's log under `docs/.agent-runs/backlog/`.

The runtime runs hidden and detached, so it keeps going when the API stops; on its next start the API continues
reading the run's events from where it stopped.

### Runs started outside the app

Runs started from the command line (`start-task.ps1` or the runtime directly) appear in the app too. The API
reads each project's `docs/.agent-runs/` at start and then every few seconds, a bounded number of folders per
pass, and registers each folder whose first event is `run.started`. The run is linked to the imported task whose
file `run.started.task` names, within a project whose repository path is `run.started.workspace` (case and slash
direction do not matter); without a match it is listed under the project only. Its run page streams like an app
run and says it was started outside the app. Such a run counts as running while the workspace's `runner.lock`
names a live process taken no later than the run started, or while new events arrive; otherwise it is shown as
ended without a final event, with the time of its last event. The API only reads these folders: it never writes
to them and never stops or signals the process. A folder without a valid `run.started` is skipped with one
warning in the API log.

### Run settings

Defaults live in `apps/api/src/runs/run-settings.ts`; a row in the `run_settings` table overrides them and takes
effect at the next worker pass. The settings page is task 012.

| Setting | Default | Meaning |
|---|---|---|
| `pollIntervalMs` | 500 | how often running runs' event files are read |
| `scanIntervalMs` | 5000 | how often run folders are scanned for runs started outside the app |
| `scanBatchSize` | 20 | folders read per runs folder per scan |
| `eventChunksPerPoll` | 4 | event-file chunks read per run per poll |
| `externalIdleMs` | 15000 | how long an external run without a live runner lock counts as running after its last write |
| `launchGraceMs` | 60000 | how long an app run may stay without a process id before it counts as abandoned |
| `maxReadBytes` | 1048576 | largest event-file chunk read at once |
| `logReadBytes`, `logLineLimit` | 65536, 500 | how much of the runtime log is read for a failure reason, and its length |
| `runsFolder`, `eventsFile`, `lockFile` | `docs/.agent-runs`, `events.jsonl`, `runner.lock` | the runtime's file layout |
| `handoffFile`, `backlogFolder`, `taskFile`, `logFile` | `docs/HANDOFF.md`, `backlog`, `task.md`, `runtime.log` | where app runs keep their files |
| `defaultProfileName` | `runtime default` | profile name recorded when no profile is given |

## Import the studio's task files

```sh
pnpm import:tasks "C:/path/to/BT-labs"             # or --database other_db
```

Every `tasks/*.md` file under the folder becomes a task; each `products/<product>/` folder becomes a project of that
name. Title, role, status, priority, description (every section except the two below), acceptance criteria
(checkboxes kept as written) and the `## Handoff` list are mapped from the file. The command prints how many files
were found, created, skipped and failed, with every value it had to map (table in `docs/decisions.md`). A file
already imported is skipped, so running it again creates nothing and keeps edits made in the app. A file that
cannot be read (no front matter, for example a QA review in a `tasks` folder) is listed with the reason and the
import goes on. The source files are only read.

## Checks

| Command | What it does |
|---|---|
| `pnpm lint` | ESLint over the whole repository, no warnings allowed |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm test` | Vitest in every package |
| `pnpm check` | all three, in that order |

The API and script tests use the real database, so start it first (`docker compose up -d --wait db`).
Without it they fail with a message that says what to start. `pnpm test` runs every package even when one
fails, then lists the failed ones.

## Database migrations

```sh
pnpm db:migrate                      # apply pending migrations to POSTGRES_DB
pnpm db:migrate down                 # roll back the latest migration
pnpm db:migrate rebuild --confirm    # roll back all and apply again; deletes all data
pnpm db:migrate --database other_db  # any of the above on another database
```

Migrations live in `apps/api/src/database/migrations/`; the tests apply them to a fresh database each run.

## Backup and restore

```sh
pnpm db:backup                                 # writes backups/<database>-<time>.sql
pnpm db:backup my-dump.sql                     # or to a file of your choice
pnpm db:restore my-dump.sql --database restored_copy
```

Both run `pg_dump` and `psql` inside the database container, so you do not need a PostgreSQL client on the host.
A restore creates the target database if it does not exist and refuses one that already has tables, so it never
writes over live data. To replace the main database, stop the API, drop the database and restore; the restore creates it again.
`backups/` is ignored by Git because dumps contain your task text.

`scripts/test/backup-restore.test.ts` dumps a small database, restores it into an empty one and compares the
row counts; it runs as part of `pnpm test`.

## Layout

```
apps/api     NestJS API
apps/web     Next.js web app
scripts      backup and restore scripts and their tests
docs         decisions.md: why each library and setup was chosen
```

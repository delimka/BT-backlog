# Settings

Every tunable value of the backlog app, its default, unit, where it is used and when a change applies. Each part
of the app has one configuration module that defines its defaults and checks its values at start:

- API: `apps/api/src/config.ts`
- Web app: `apps/web/src/config.ts`
- Backup and restore scripts: `scripts/lib/config.ts`

Set a value in the root `.env` file (see `.env.example`) or in the environment. An invalid value stops the API,
the web app or the script at start with the variable's name; values are never printed.

## Where a change applies

- **Restart:** read once when the API starts. Change it in `.env` and restart the API. The settings page shows
  these read-only, with the variable that sets them.
- **Run time:** the API reads it again on every use. Change it on the settings page (`/settings`); it applies to
  the next poll, scan, run start or live view connection, without a restart. The app stores the change with who
  made it and when, and keeps every earlier value. "Use start value" goes back to the value from `.env`, or the
  default when `.env` does not set it. A value from `.env` is only the starting point: a value saved in the app
  wins until it is reset.
- Secrets (the database password) are never shown or returned by the API; the page shows only whether they are set.

## API

| Variable | Setting | Unit and range | Used by | Applies | Default |
|---|---|---|---|---|---|
| `API_PORT` | API port | port, 0-65535 | API listen port; web app (API address) | restart | `3001` |
| `BT_LOG_LEVEL` | API log level | fatal, error, warn, info, debug, trace, silent | API request and error log | restart | `info` |
| `BT_RUNTIME_ENTRY` | Agent runtime entry point (src/run-task.ts) | absolute path | run start (`runs.worker.ts`) | restart | not set |
| `POSTGRES_PORT` | Database port | port, 1-65535 | API, import and migrate commands | restart | `5433` |
| `POSTGRES_USER` | Database user | text | API, scripts | restart | not set |
| `POSTGRES_PASSWORD` | Database password | text, secret | API (never shown) | restart | not set |
| `POSTGRES_DB` | Database name | text | API, scripts | restart | not set |
| `BT_DATABASE_POOL_SIZE` | Database connections | connections, 1-100 | `database.module.ts` | restart | `10` |
| `BT_DATABASE_TIMEOUT_MS` | Database connect and query timeout | ms, 100-60000 | `database.module.ts` | restart | `2000` |
| `BT_AGENT_PROFILE` | Agent profile passed to the runtime | absolute path | run start: copied with the threshold into the run folder | run time | not set |
| `BT_QUOTA_THRESHOLD_PERCENT` | Usage threshold for switching provider | %, 1-100 | run start (`--quota-threshold` or the copied profile); run page | run time | `85` |
| `BT_RUN_TIMEOUT_SECONDS` | Time limit per provider attempt | s, 1-604800 | run start (`--timeout`) | run time | `3600` |
| `BT_RUN_LAUNCH_GRACE_MS` | Time a started runtime has to record its process | ms, 1000-3600000 | worker: an app run without a process id | run time | `60000` |
| `BT_RUN_POLL_INTERVAL_MS` | Run events polling interval | ms, 100-60000 | worker | run time | `500` |
| `BT_RUN_EVENT_CHUNKS_PER_POLL` | Event chunks read per run per poll | chunks, 1-100 | worker | run time | `4` |
| `BT_RUN_MAX_READ_BYTES` | Largest event chunk read at once | bytes, 1024-16777216 | worker, external run scan | run time | `1048576` |
| `BT_RUN_LOG_READ_BYTES` | Runtime log tail read for a failure reason | bytes, 1024-1048576 | worker: failure reason | run time | `65536` |
| `BT_RUN_LOG_LINE_LIMIT` | Longest runtime log line in a failure reason | characters, 1-20000 | worker: failure reason | run time | `500` |
| `BT_DEFAULT_PROFILE_NAME` | Profile name shown when no profile is set | text | run start, external run scan | run time | `runtime default` |
| `BT_SCAN_INTERVAL_MS` | External run scan interval | ms, 100-300000 | worker | run time | `5000` |
| `BT_SCAN_BATCH_SIZE` | New run folders read per scan, per runs folder | folders, 1-1000 | external run scan | run time | `20` |
| `BT_START_SCAN_LIMIT` | Newest unread run folders read before a run start | folders, 1-10000 | run start | run time | `50` |
| `BT_EXTERNAL_IDLE_MS` | Silence before an external run without a live runner ends | ms, 1000-3600000 | worker: external runs | run time | `15000` |
| `BT_MISSING_EVENTS_GRACE_MS` | Time a new run folder has to write its events file | ms, 1000-3600000 | external run scan | run time | `15000` |
| `BT_FOLDER_RETRY_MS` | Wait before an unreadable run folder is read again | ms, 1000-86400000 | external run scan | run time | `60000` |
| `BT_STREAM_POLL_MS` | Live view database polling interval | ms, 50-60000 | live view stream | run time | `250` |
| `BT_STREAM_RETRY_MS` | Live view reconnect delay | ms, 100-60000 | live view stream and browser reconnect | run time | `1000` |
| `BT_STREAM_LIFETIME_MS` | Live view connection lifetime before it reconnects | ms, 1000-3600000 | live view stream | run time | `60000` |
| `BT_STREAM_HEARTBEAT_MS` | Live view keep-alive interval | ms, 1000-600000 | live view stream | run time | `10000` |
| `BT_EVENTS_PAGE_SIZE` | Run events per page | events, 10-10000 | events API and live view stream | run time | `500` |
| `BT_RUNS_FOLDER` | Runs folder within the run workspace | path in workspace | run start, external run scan, import | run time | `docs/.agent-runs` |
| `BT_HANDOFF_FILE` | Shared handoff file within the run workspace | path in workspace | run start check, import | run time | `docs/HANDOFF.md` |
| `BT_EVENTS_FILE` | Events file in a run folder | file name | run start, external run scan | run time | `events.jsonl` |
| `BT_LOCK_FILE` | Runner lock file in the runs folder | file name | external run scan | run time | `runner.lock` |
| `BT_BACKLOG_FOLDER` | Folder for the app's own run files in the runs folder | file name | run start, external run scan | run time | `backlog` |
| `BT_TASK_FILE` | Task file written for an app run | file name | run start | run time | `task.md` |
| `BT_LOG_FILE` | Runtime output file of an app run | file name | run start | run time | `runtime.log` |
| `BT_PROFILE_FILE` | Agent profile written for an app run | file name | run start | run time | `profile.json` |

The usage threshold is passed to every run the app starts. Without an agent profile it goes on the command line
as `--quota-threshold`. With a profile, the runtime refuses `--quota-threshold` when the profile sets its own,
so the app writes a copy of the profile with the app's threshold into the run's folder (`BT_PROFILE_FILE`) and
passes the copy; write folders in the copy are made absolute. The run page shows the threshold the run used.
Runs started outside the app use the threshold of their own profile or command line, which the app does not know.

## Web app

The web app reads these on the server at start (`next dev` or `next start`); restart it after a change.

| Variable | Setting | Unit and range | Used by | Applies | Default |
|---|---|---|---|---|---|
| `API_PORT` | API port the web app calls | port, 1-65535 | every API call, health check, live view proxy | restart | `3001` |
| `BT_WEB_API_TIMEOUT_MS` | Time an API call may take | ms, 100-120000 | every API call (`backlog-api.ts`) | restart | `5000` |
| `BT_WEB_HEALTH_TIMEOUT_MS` | Time the API health check may take | ms, 100-60000 | home page | restart | `2000` |
| `BT_WEB_STREAM_CONNECT_TIMEOUT_MS` | Time to open the live view stream | ms, 100-60000 | live view proxy | restart | `5000` |
| `BT_WEB_STREAM_LIFETIME_MS` | Longest live view proxy connection | ms, 1000-3600000 | live view proxy | restart | `65000` |
| `BT_WEB_RECENT_DECISIONS` | Decided approvals shown on the approvals page | requests, 1-1000 | approvals page | restart | `20` |

The web app's own port is Next.js's `PORT` variable (Next.js default 3000), set in the shell that starts
`pnpm dev:web`. Keep `BT_WEB_STREAM_LIFETIME_MS` above the API's `BT_STREAM_LIFETIME_MS`, so the API ends a
live view connection before the proxy does.

## Backup and restore scripts

`pnpm db:backup` and `pnpm db:restore` read these when they start. They are command-line tools outside the running
app, so they are listed here and in `.env.example`, not on the settings page.

| Variable | Setting | Unit and range | Used by | Applies | Default |
|---|---|---|---|---|---|
| `BT_DB_COMMAND_TIMEOUT_MS` | Time one dump or restore may take | ms, 1000-86400000 | `db:backup`, `db:restore` | next command | `600000` |
| `BT_DB_QUERY_TIMEOUT_MS` | Time one check query may take | ms, 1000-600000 | `db:restore` checks | next command | `30000` |
| `BT_BACKUP_FOLDER` | Folder for backups without a file name | path in the repository | `db:backup` | next command | `backups` |
| `BT_DB_SERVICE` | Docker Compose service of the database | name | `db:backup`, `db:restore` | next command | `db` |

## Not settings

These values are fixed on purpose and are not read from the configuration:

- **Security constants.** The API listens on `127.0.0.1` only and connects to the database on `127.0.0.1` only
  (`LISTEN_HOST` in `apps/api/src/config.ts`); the app has no login, so a network address would expose it.
- **Protocol constants.** The runtime's event schema name (`bt-run-events/1`), event types, the runtime's command
  line flags and its exit code for "out of usage" (`75`, `RUNTIME_OUT_OF_USAGE_EXIT`), HTTP status codes, and the
  database's value lists (statuses, roles, providers) belong to the formats the app reads and writes; changing
  them would break the format, not tune the app.
- **Data model limits.** Longest accepted text per field (`apps/api/src/common/input.ts`) and database
  constraints are part of the stored data's shape and change only with a migration.
- **Design tokens and layout** in `apps/web/src/app/globals.css`.
- **Test fixtures and test configuration** (`test/`, `playwright.config.ts`, `vitest.config.mts`): ports,
  timeouts and waits used only by tests.
- **Docker Compose** (`docker-compose.yml`) is its own configuration file; its database port comes from
  `POSTGRES_PORT`.

A test (`scripts/test/settings-literals.test.ts`, part of `pnpm check`) reads every source file outside the three
configuration modules and fails when one reads an environment variable (`process.env.X`), names a setting's
variable, or repeats a setting's default path, file name or number (100 and above; 1000 counts as the unit
"milliseconds per second").

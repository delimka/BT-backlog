# Settings

Every tunable value of the backlog app, its default, unit, where it is used and when a change applies.

## The configuration file

All settings of the API, the web app and the backup scripts are in one file, `backlog.config.json` at the
repository root, in three sections: `api`, `web` and `scripts`. Git ignores it. `backlog.config.example.json`
lists every setting with its default and a one-line meaning; copy it to start:

```sh
cp backlog.config.example.json backlog.config.json
```

An entry is either the value itself (`"pollIntervalMs": 1000`) or `{ "value": 1000, "about": "..." }` as in the
example; `null` or a missing entry means the default, and a missing file means every default. A top-level
`about` is a note for people and is not read.

Only the database user, password, name and port stay in `.env` (see `.env.example`), because Docker Compose reads
them too. The API stops at start when `.env` still sets a value that has moved to the file (`API_PORT`, `BT_...`)
and names where it goes now.

Each part of the app has one configuration module that defines the defaults and checks the values:

- API: `apps/api/src/config.ts`
- Web app: `apps/web/src/config.ts`
- Backup and restore scripts: `scripts/lib/config.ts`

An invalid value, an unknown setting name or text that is not JSON stops the API, the web app or the script at
start and names the setting (`api.pollIntervalMs`) or the variable; values are never printed.

## When a change applies

- **Run time:** the API reads the file again when it changes and uses the new value from its next use: the next
  poll, scan, run start or live view connection, without a restart. This holds for a change saved on the settings
  page (`/settings`) and for an edit of the file by hand. The page writes only the values it changes and keeps the
  rest of the file, notes included; the app records each change made on the page with who made it and when.
  "Use default" removes the value. If the file becomes invalid while the API runs, the last valid values stay in
  effect, the page shows the problem and refuses to save until the file is fixed, and the next start stops on it.
- **Restart:** read once when the API starts. Change it in the file (or `.env` for the database) and restart
  the API. The settings page shows these read-only with where to change them, and a value waiting in the file
  for a restart.
- **Web app:** the web server reads the file again when it changes, from the next page load. The settings page
  shows these read-only.
- Secrets (the database password) are never shown or returned by the API; the page shows only whether they are set.

## Settings page tabs

The settings page (`/settings`) shows one tab at a time, each with its own address (`/settings?tab=local`), so a
tab can be bookmarked and stays on reload, Back and after a save. The file's path and the "configuration file is
invalid" alert stay above the tabs. A tab with a problem gets a count marker ("1 needs attention"): a field error on
the open tab, or a setting the invalid file names. Each setting saves on its own; choosing another tab while a
field differs from its saved value asks first (Stay or Discard), and closing or reloading the page uses the
browser's prompt. On a narrow screen the tab row scrolls sideways to show the open tab.

The browser's Back and Forward ask the same question while a field differs from its saved value. Stay keeps the
typed text and the place in the history (the move is held, not undone); Discard completes the move. This uses the
browser's Navigation API, which can hold a move between pages of the app (they share one loaded document). Limits:
a Back to another site or to a page loaded in full (the settings page opened from a bookmark, then Back) cannot be
held, so the browser's own leave-page prompt asks instead; a browser without the Navigation API leaves without
asking; and a browser may let a second Back pass without asking when nothing was clicked or typed on the page since
the last question (its protection against pages that trap Back).

Which tab shows a group is set in one place, `apps/web/src/settings/settings-tabs.ts` (`TABS`); a new group needs
one line there, and a test fails while a group has no tab. A run-time group's restart settings show on the same
tab as a read-only table.

| Tab | Address `tab=` | Groups |
|---|---|---|
| Runs | `runs` | `runs` (with `api.runtimeEntry`, set at start) |
| External runs | `external` | `discovery` |
| Live view | `live` | `live` |
| Run files | `files` | `files` |
| Local model | `local` | `helper` |
| Web app | `web` | the web app's settings (`web.*`, `api.apiPort`) |
| Server and database | `server` | `server`, `database` |

## API

| Where to set it | Setting | Unit and range | Used by | Applies | Default |
|---|---|---|---|---|---|
| `api.apiPort` | API port | port, 1-65535 | API listen port; web app (API address) | restart | `3001` |
| `api.logLevel` | API log level | fatal, error, warn, info, debug, trace, silent | API request and error log | restart | `info` |
| `api.runtimeEntry` | Agent runtime entry point (src/run-task.ts) | absolute path | run start (`runs.worker.ts`) | restart | not set |
| `POSTGRES_PORT` | Database port | port, 1-65535 | API, import and migrate commands | restart | `5433` |
| `POSTGRES_USER` | Database user | text | API, scripts | restart | not set |
| `POSTGRES_PASSWORD` | Database password | text, secret | API (never shown) | restart | not set |
| `POSTGRES_DB` | Database name | text | API, scripts | restart | not set |
| `api.databasePoolSize` | Database connections | connections, 1-100 | `database.module.ts` | restart | `10` |
| `api.databaseTimeoutMs` | Database connect and query timeout | ms, 100-60000 | `database.module.ts` | restart | `2000` |
| `api.agentProfile` | Agent profile passed to the runtime | absolute path | run start: copied with the threshold into the run folder | run time | not set |
| `api.quotaThresholdPercent` | Usage threshold for switching provider | %, 1-100 | run start (`--quota-threshold` or the copied profile); run page | run time | not set |
| `api.runTimeoutSeconds` | Time limit per provider attempt | s, 1-604800 | run start (`--timeout`) | run time | `3600` |
| `api.launchGraceMs` | Time a started runtime has to record its process | ms, 1000-3600000 | worker: an app run without a process id | run time | `60000` |
| `api.pollIntervalMs` | Run events polling interval | ms, 100-60000 | worker | run time | `500` |
| `api.eventChunksPerPoll` | Event chunks read per run per poll | chunks, 1-100 | worker | run time | `4` |
| `api.maxReadBytes` | Largest event chunk read at once | bytes, 1024-16777216 | worker, external run scan | run time | `1048576` |
| `api.logReadBytes` | Runtime log tail read for a failure reason | bytes, 1024-1048576 | worker: failure reason | run time | `65536` |
| `api.logLineLimit` | Longest runtime log line in a failure reason | characters, 1-20000 | worker: failure reason | run time | `500` |
| `api.defaultProfileName` | Profile name shown when no profile is set | text | run start, external run scan | run time | `runtime default` |
| `api.scanIntervalMs` | External run scan interval | ms, 100-300000 | worker | run time | `5000` |
| `api.scanBatchSize` | New run folders read per scan, per runs folder | folders, 1-1000 | external run scan | run time | `20` |
| `api.startScanLimit` | Newest unread run folders read before a run start | folders, 1-10000 | run start | run time | `50` |
| `api.externalIdleMs` | Silence before an external run without a live runner ends | ms, 1000-3600000 | worker: external runs | run time | `15000` |
| `api.missingEventsGraceMs` | Time a new run folder has to write its events file | ms, 1000-3600000 | external run scan | run time | `15000` |
| `api.folderRetryMs` | Wait before an unreadable run folder is read again | ms, 1000-86400000 | external run scan | run time | `60000` |
| `api.streamPollMs` | Live view database polling interval | ms, 50-60000 | live view stream | run time | `250` |
| `api.streamRetryMs` | Live view reconnect delay | ms, 100-60000 | live view stream and browser reconnect | run time | `1000` |
| `api.streamLifetimeMs` | Live view connection lifetime before it reconnects | ms, 1000-3600000 | live view stream | run time | `60000` |
| `api.streamHeartbeatMs` | Live view keep-alive interval | ms, 1000-600000 | live view stream | run time | `10000` |
| `api.eventsPageSize` | Run events per page | events, 10-10000 | events API and live view stream | run time | `500` |
| `api.runsFolder` | Runs folder within the run workspace | path in workspace | run start, external run scan, import | run time | `docs/.agent-runs` |
| `api.handoffFile` | Shared handoff file within the run workspace | path in workspace | run start check, import | run time | `docs/HANDOFF.md` |
| `api.eventsFile` | Events file in a run folder | file name | run start, external run scan | run time | `events.jsonl` |
| `api.lockFile` | Runner lock file in the runs folder | file name | external run scan | run time | `runner.lock` |
| `api.backlogFolder` | Folder for the app's own run files in the runs folder | file name | run start, external run scan | run time | `backlog` |
| `api.taskFile` | Task file written for an app run | file name | run start | run time | `task.md` |
| `api.logFile` | Runtime output file of an app run | file name | run start | run time | `runtime.log` |
| `api.profileFile` | Agent profile written for an app run | file name | run start | run time | `profile.json` |
| `api.helperEnabled` | Local model helper for run summaries and handoff drafts | true or false | run page, task page (`helper/`) | run time | `false` |
| `api.helperUrl` | Ollama address | http or https address on this computer | local model helper | run time | `http://127.0.0.1:11434` |
| `api.helperAllowRemote` | Allow an Ollama address on another computer | true or false | settings check of `api.helperUrl` | run time | `false` |
| `api.helperModel` | Local model name (as in ollama list) | text | local model helper | run time | `qwen2.5-coder:7b` |
| `api.helperTimeoutMs` | Time a local model request may take | ms, 1000-3600000 | local model helper | run time | `180000` |
| `api.helperContextTokens` | Local model context size (num_ctx) | tokens, 512-131072 | local model helper | run time | `4096` |
| `api.helperMaxInputChars` | Longest input given to the local model | characters, 500-500000 | local model helper | run time | `8000` |
| `api.helperMaxOutputTokens` | Longest local model answer (num_predict) | tokens, 16-16384 | local model helper | run time | `512` |
| `api.helperRunEvents` | Last run events given to the local model | events, 0-1000 | run summary | run time | `20` |

The usage threshold (owner decision 2026-12-17) is not set by default, and then the agent profile's own
`quota_threshold` applies; without a profile, the runtime's default applies. The settings page shows which one
applies now. Only when the owner sets `api.quotaThresholdPercent` does a run get the app's threshold: without an
agent profile it goes on the command line as `--quota-threshold`; with a profile, the runtime refuses
`--quota-threshold` when the profile sets its own, so the app writes a copy of the profile with the app's
threshold into the run's folder (`api.profileFile`) and passes the copy; write folders in the copy are made
absolute. The run page shows the threshold the run used and who set it (app setting, agent profile, or the
runtime's default). Runs started outside the app use the threshold of their own profile or command line.

## Local model helper

The app can ask a local model, served by [Ollama](https://ollama.com) on this computer, for two drafts: a short
summary of a finished run (run page, stored with the run, can be generated again) and a draft of a task's handoff
from its latest finished run (task page). The model gets only what the app's database holds about the run or the
task, cut to `api.helperMaxInputChars`; nothing is sent to a cloud service. A draft can be wrong: the page labels
it as written by the local model, and a handoff draft is saved only when the owner saves it in the handoff form.

To turn it on:

1. Install Ollama and pull a model, for example `ollama pull qwen2.5-coder:7b`. `ollama list` shows the names.
2. Set `api.helperEnabled` to `true` on the settings page (or in the file), and `api.helperModel` to the model's
   name if it is another one.

One request runs at a time; the page shows its progress and can cancel it. The first request after a while also
loads the model, which can take tens of seconds. The page tells apart: Ollama not reachable, the model not
installed, the time limit (`api.helperTimeoutMs`), a cancel, and an answer that is not what was asked for.
`api.helperUrl` must point at this computer (`localhost`, `127.0.0.1` or `[::1]`); another address is refused
unless `api.helperAllowRemote` is `true`, because run data would leave the computer. A redirect from that address
is refused, not followed. Keep `api.helperContextTokens`
at the default unless a measured need appears: a larger context needs more video memory and runs slower when it
spills to the processor.

## Web app

| Where to set it | Setting | Unit and range | Used by | Applies | Default |
|---|---|---|---|---|---|
| `api.apiPort` | API port the web app calls | port, 1-65535 | every API call, health check, live view proxy | next use (restart the API too) | `3001` |
| `web.apiTimeoutMs` | Time an API call may take | ms, 100-120000 | every API call (`backlog-api.ts`) | next use | `5000` |
| `web.healthTimeoutMs` | Time the API health check may take | ms, 100-60000 | home page | next use | `2000` |
| `web.streamConnectTimeoutMs` | Time to open the live view stream | ms, 100-60000 | live view proxy | next use | `5000` |
| `web.streamLifetimeMs` | Longest live view proxy connection | ms, 1000-3600000 | live view proxy | next use | `65000` |
| `web.recentDecisions` | Decided approvals shown on the approvals page | requests, 1-1000 | approvals page | next use | `20` |
| `web.helperPollMs` | How often a page asks for the local model's progress | ms, 100-60000 | run page, task page | next use | `1000` |

The web app calls the API on the port the API listens on, `api.apiPort`; after changing it, restart the API.
The web app's own port is Next.js's `PORT` variable (Next.js default 3000), set in the shell that starts
`pnpm dev:web`. Keep `web.streamLifetimeMs` above the API's `api.streamLifetimeMs`, so the API ends a live view
connection before the proxy does.

## Backup and restore scripts

`pnpm db:backup` and `pnpm db:restore` read these when they start. They are command-line tools outside the running
app, so the settings page does not list them.

| Where to set it | Setting | Unit and range | Used by | Applies | Default |
|---|---|---|---|---|---|
| `scripts.commandTimeoutMs` | Time one dump or restore may take | ms, 1000-86400000 | `db:backup`, `db:restore` | next command | `600000` |
| `scripts.queryTimeoutMs` | Time one check query may take | ms, 1000-600000 | `db:restore` checks | next command | `30000` |
| `scripts.backupFolder` | Folder for backups without a file name | path in the repository | `db:backup` | next command | `backups` |
| `scripts.databaseService` | Docker Compose service of the database | name | `db:backup`, `db:restore` | next command | `db` |

## Test settings

`pnpm check` and the browser tests read these environment variables when they start; they are not in
`backlog.config.json`, because they tune the test runs, not the app. Defaults and checks are in one module,
`apps/api/test/support/test-run-settings.mts`, read by both vitest configurations, the API test database helper and
the browser tests' API fixture. An invalid value stops the test run and names the variable. Set one for a single
run, for example `BT_TEST_API_MAX_WORKERS=2 pnpm check` on a slow machine.

| Variable | Meaning | Unit and range | Default |
|---|---|---|---|
| `BT_TEST_DB_READY_TIMEOUT_MS` | How long a test file waits for the database to answer `SELECT 1` on the admin connection before it fails | ms, 0-600000 | `30000` |
| `BT_TEST_DB_READY_INTERVAL_MS` | Pause between two readiness attempts | ms, 10-60000 | `500` |
| `BT_TEST_DB_TIMEOUT_MS` | Connect and query timeout of every test database connection (the app's own `api.databaseTimeoutMs` is not changed) | ms, 100-600000 | `15000` |
| `BT_TEST_API_TIMEOUT_MS` | Time limit of one API test | ms, 1000-1800000 | `15000` |
| `BT_TEST_API_HOOK_TIMEOUT_MS` | Time limit of one API test hook (`beforeAll` waits for, creates and migrates a database) | ms, 1000-1800000 | `120000` |
| `BT_TEST_API_MAX_WORKERS` | API test files run at the same time | files, 1-64 | empty: vitest's default from the CPU cores |
| `BT_TEST_SCRIPTS_TIMEOUT_MS` | Time limit of one script test and of its hooks | ms, 1000-1800000 | `120000` |

A database that was just started (`docker compose up -d --wait db`) reports healthy before it answers every
connection in time, and every API test file creates its own database at once. So each test file first waits until
the database answers, trying again after a refused or timed-out connection; a wrong password or database name fails
at once.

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
- **Test fixtures** (`test/`, `playwright.config.ts`): ports, timeouts and waits used only by a single test. The
  time limits and database waits of whole test runs are the test settings above.
- **Docker Compose** (`docker-compose.yml`) is its own configuration file; it reads the database values from `.env`.
- **The configuration file's own location**: `backlog.config.json` at the repository root, or the file the
  `BT_CONFIG_FILE` environment variable names (relative to the repository root). Tests use it to give each test
  its own file.

A test (`scripts/test/settings-literals.test.ts`, part of `pnpm check`) reads every source file outside the three
configuration modules and fails when one reads an environment variable (`process.env.X`), names a database
variable or the configuration file, or repeats a setting's default path, file name or number (100 and above; 1000
counts as the unit "milliseconds per second").

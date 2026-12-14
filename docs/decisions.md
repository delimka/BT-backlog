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
- **`pg` 8.23.1**: PostgreSQL driver for Node.js (MIT). Used by the API health check and later by Kysely. Every
  connection and query has a 2 second timeout (`DATABASE_TIMEOUT_MS`).
- **PostgreSQL 17.12** in Docker (`postgres:17.12-alpine`). Version 17 keeps the standard data volume path;
  the port is published on `127.0.0.1` only, on host port 5433 by default, because 5432 is often taken by a
  locally installed PostgreSQL.

## API (`apps/api`)

- **`@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express` 12.6.3**: NestJS, the studio's API framework
  (`docs/tech/stack.md` of the studio). Express is the default and best documented platform.
- **`reflect-metadata` 0.2.2, `rxjs` 7.8.2**: required peer dependencies of NestJS.
- **`pino` 10.4.0, `pino-http` 11.0.0, `nestjs-pino` 5.3.2**: Pino is the studio's logger; `nestjs-pino` makes it
  the Nest logger and adds request logging; `pino-http` is its required peer.
- The API listens on `127.0.0.1` only. The host is a constant (`LISTEN_HOST` in `src/config.ts`), not a setting,
  because the API has no authentication. `test/server.test.ts` checks the bound address.
- Configuration comes from the root `.env` through `process.loadEnvFile`; variables already set in the
  environment win. `@nestjs/config` is not used: three variables do not need it.
- The `X-Powered-By` header is turned off.
- Dev dependencies: `@types/express` 5.0.6 and `@types/pg` 8.23.1 (types only).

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
- End-to-end tests will use Playwright (studio stack); it is added with the first E2E task, not before.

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

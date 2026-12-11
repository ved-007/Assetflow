# AssetFlow

AssetFlow tracks equipment custody and shared resources in a single organization.

## Deployment

Use `.env.production.example` to configure the host. The single organization
accepts verified accounts from `assetflow.com` by default. Configure SMTP before
enabling account registration. See the [deployment guide](docs/deployment.md).

## Local setup

Use Node 26.12.1 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

Open [AssetFlow locally](http://localhost:3000). For a verified development account, add `example.test` to `ORGANIZATION_DOMAINS` in `.env.local`, sign up with an address on that domain and open the message in [Mailpit](http://localhost:8025). An operator can run `pnpm db:bootstrap-admin person@example.test` once using a verified account. Keep `MIGRATION_DATABASE_URL` in the operator environment.

The scheduled jobs endpoint accepts `POST /api/v1/jobs` with the job secret as a Bearer credential.

## Checks

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
pnpm build
```

Integration and browser checks create fresh, isolated PostgreSQL databases. By default, each browser project gets its own application process and database, so the accounts and rate limits from one browser run cannot affect another. The local test operator needs permission to create databases. Browser account tests send to a loopback SMTP sink on port 1026. The browser test server runs on port 3100. Set `ASSETFLOW_E2E_PRODUCTION=1` after a successful build to exercise the standalone production output.


Compose starts SeaweedFS for local S3-compatible storage at `127.0.0.1:9000`. Real binary uploads also require a private ClamAV service. In local development, start it with `docker compose --profile uploads up -d scanner` and set `CLAMD_HOST=127.0.0.1`. Uploads stay inaccessible while the scanner checks them.

## Project structure

| Path | Purpose |
| --- | --- |
| `src/app/` | Next.js pages, layouts, loading and error states, and API route handlers. Route groups organize authenticated and workspace pages. |
| `src/features/` | Feature-specific UI, validation, queries, and transactional services, grouped by business area such as assets or bookings. |
| `src/components/` | Reusable visual components, asset labels, and account forms. |
| `src/client/` | Browser request handling and timeout policy. |
| `src/hooks/` | Shared client-side hooks used by components and features. |
| `src/server/` | Server-only infrastructure for authentication, database access, storage, and scheduled jobs. |
| `db/` | Ordered SQL migrations and operator scripts for database setup. |
| `tests/` | Unit, PostgreSQL integration, browser, and infrastructure checks. |
| `scripts/` | Development, browser-test, preview, and release-review commands. |
| `docs/` | Deployment and operations guidance. |

Place a change within its owning feature when it serves one business area. Put code shared by multiple features in the shared component, hook, or server layer as appropriate. Keep route files responsible for routing and request handling, and put business rules in the feature services.

## System design

```mermaid
flowchart LR
  Browser --> App["Next.js routes and server-rendered views"]
  App --> Identity["Better Auth"]
  App --> Commands["Role checks and transactional commands"]
  Commands --> DB["PostgreSQL with workspace row security"]
  Commands --> Files["Private scanned object storage"]
  Scheduler --> Commands
  DB --> Reports["Reports, activity and CSV"]
```

Every operational request derives its workspace from a verified session. Transactions set the workspace in PostgreSQL before reading or writing scoped rows. Retrying a command with the same idempotency key returns the prior result. Concurrent booking and custody writes are protected at the database layer, even when competing clients read the same availability.

In the custody race test, two independent reviewers approved competing transfer requests for the same item. One request succeeded and the other received `STALE_ASSIGNMENT`. The old assignment ended at the same timestamp the new one began, and the database had exactly one open assignment.

One service keeps deployment and authentication setup small. A separate API would allow independent deployment and add a second service to operate. The database is responsible for concurrent-write invariants across callers. Camera scanning depends on browser support, and the asset lookup accepts a tag, serial number or label link on any supported browser.

| Role | Typical authority |
| --- | --- |
| Employee | Own requests and bookings, limited asset catalog and assigned audit work |
| Department Head | Department-scoped holdings, bookings, transfers and reports |
| Asset Manager | Inventory, custody decisions, repairs, findings and organization reports |
| Admin | Organization setup, audit scheduling and closure, organization reports |

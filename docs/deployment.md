# Deployment and rollback

## Function placement and latency

The checked-in `vercel.json` places functions in Tokyo (`hnd1`), alongside the
current Supabase database in `ap-northeast-1`. Keep these locations aligned if
moving the database. AssetFlow performs multiple queries within transactions;
placing the application across the ocean from PostgreSQL adds latency to each
query.

Measure `/api/ready` and authenticated page navigation separately,
including both the first request and subsequent requests. Record the deployment
commit and function region when comparing results. A successful build is not a
performance check. Changes to `vercel.json` take effect on a new deployment.

## Organization enrollment

This application serves one organization. Configure `ORGANIZATION_DOMAINS` with
approved email domains or `ORGANIZATION_EMAILS` with individual approved addresses,
and configure working SMTP before enabling real registration.
The organization allowlist defaults to `assetflow.com`. `MAIL_ENABLED` defaults to
`false`. Set `MAIL_ENABLED=true` only after SMTP and the sending identity are
configured. Verify delivery before inviting users.
Accounts must verify their email before workspace access; initial administrator
access is provisioned through the README's bootstrap procedure. Domain approval
allows registration by every verified mailbox on that domain, not an individual
invitation list. Do not allow a public email provider's domain unless that broad
access is intended.

When email is disabled or both allowlists are empty, `/signup` redirects to `/login` and the sign-in page
hides its registration link. Disabled email also hides the reset link and blocks
email-based signup/reset API requests with a clear unavailable response.

## Vercel and Supabase

1. Create an isolated Supabase project for this installation. Disable the Data API
   because AssetFlow connects directly to PostgreSQL. See the [Supabase Data API guide](https://supabase.com/docs/guides/api/securing-your-api). Run the operator migrations
   through the Supabase session pooler before deploying.
2. Create a separate runtime login with membership in `assetflow_runtime`.
   Configure the runtime session-pooler URL as `DATABASE_URL`.
   Start with `DATABASE_POOL_MAX=2` per function instance.
3. Import the new repository in Vercel and select Node 26. Configure the
   production environment using `.env.production.example`. Set
   `BETTER_AUTH_URL` to the assigned HTTPS origin and generate new session,
   scheduler, and database credentials.
4. Configure SMTP and the allowed organization domain. Sign up using an
   approved address, verify it, then bootstrap the first administrator with
   `pnpm db:bootstrap-admin address@assetflow.com` from the operator environment.
5. Configure the scheduler and private upload infrastructure below. Run the
   readiness and account checks before inviting users.

Run `BETTER_AUTH_URL=https://YOUR_HOST pnpm measure:deployment` to record
anonymous login and readiness timings. Measure authenticated requests in a
fresh browser session and compare the first load with repeat visits.

Migration 0012 retires the visitor database privileges and limits scheduled
work to the real organization. It preserves existing records and keeps earlier
migration checksums intact.

## Prepare a staging deployment

1. Choose a host and create an isolated staging PostgreSQL database with backups. Confirm PostgreSQL compatibility, role creation, `btree_gist`, TLS, and database connection limits. The migrations take a session-level advisory lock, so use a direct or session-mode operator connection. Set `MIGRATION_DATABASE_URL` only in the operator environment and run `pnpm db:migrate` from a checkout with the pinned Node and pnpm versions.
2. Create a separate runtime login with membership in `assetflow_runtime`, without superuser or bypass-RLS privileges. Set `DATABASE_URL` to that login. Follow the provider's TLS guidance and verify readiness with that identity. The sample roles and passwords in `db/init-local.sql` are for local development.
3. Create a private S3-compatible bucket and configure `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, and, if required by the provider, `STORAGE_REGION`. Production does not create the bucket automatically.
4. Run ClamAV with current signatures on a private network reachable from the app and set `CLAMD_HOST` and `CLAMD_PORT`. File uploads fail when the scanner is unavailable.
5. Configure `SMTP_URL` and `MAIL_FROM`, a verified sending domain, and `ORGANIZATION_DOMAINS` for intended employees. Generate separate random values of at least 32 characters for `BETTER_AUTH_SECRET` and `JOB_SECRET`. Set `BETTER_AUTH_URL` to the actual HTTPS origin.
6. Deploy the selected Git branch to a staging service. For the Dockerfile, the runtime listens on `PORT` and needs the runtime environment above. Run migrations separately before starting the image. The image does not include the migration tooling.
7. Configure a minute scheduler to POST to `https://<your-staging-host>/api/v1/jobs` with `Authorization: Bearer <JOB_SECRET>`. Keep the secret in the scheduler's secret store. Monitor scheduled-job failures and lag.
8. Verify `/api/ready`, signup and verification email, admin bootstrap, role isolation, booking conflicts, scheduler execution, clean and rejected uploads, backups and restoration. Test against staging accounts and storage before using real data.

For organization access, use the documented `pnpm db:bootstrap-admin` procedure in the README and provide a verified account.

Provider accounts, infrastructure, hosted connectivity, email delivery, scanner behavior, and restore have not yet been verified for this project. Treat staging as a prerequisite to a real-data release.

## Staging prerequisites

Use an isolated PostgreSQL 18 database with backups and a migration identity allowed to install `btree_gist`. Grant the application login membership in the `assetflow_runtime` role. Run migrations with the operator identity and give the deployed application only the runtime connection. Readiness verifies that the connected role cannot bypass row security.

Provide a private S3-compatible bucket and an internal ClamAV service for binary uploads. Configure SMTP if enabling organization enrollment. Generate distinct random secrets for sessions and scheduled jobs, use HTTPS as `BETTER_AUTH_URL`, and give the scheduler separate access to `JOB_SECRET`.

Route TCP traffic to port 3000 and probe `GET /api/ready`. Configure the scheduler to POST to `/api/v1/jobs` each minute with a Bearer credential. Use HTTPS at the reverse proxy. Omit query strings from proxy logs to protect signed attachment URLs and recovery tokens.

`GET /api/ready` intentionally checks only configuration, database connectivity, and runtime row-security privileges, returning `{ "status": "ready" }` without failing before the first scheduler tick or exposing internal job state. For scheduler health, probe `GET /api/v1/jobs` with `Authorization: Bearer <JOB_SECRET>`. It reads the workspace's `job_heartbeat` row (`checkedAt`, `delivered`, `skipped`, `failed`) alongside due `outbox` counts (`pending`, `exhausted`, `maxLagMs`) and flags `stale: true` when no heartbeat has been recorded within 3 minutes.

In the host log collector, monitor the minute-level `scheduled_jobs` event (and `scheduler_complete` from `scripts/run-jobs.mjs`) for missed runs, sustained failures, unexpected skips, exhausted jobs and rising `maxLagMs`. In staging, exercise a scheduled audit opening, a booking reminder, an overdue alert, and a real ClamAV scan end to end.

Uploads run preflight authorization, idempotency replay, version, and lifecycle checks before scanning and staging outside any database lock or transaction. Rejected files are never written to object storage; staged objects whose short final commit transaction fails or replays are removed immediately. If a process terminates between staging and commit/cleanup, remove unlinked objects out of band. In staging, measure slow scans alongside concurrent booking and return operations to confirm pool latency stays bounded.

## Release sequence

1. Run the verification workflow against a fresh database.
2. Take and verify a restorable backup. Tag the prior application image and retain it.
3. Build the supplied container. Run `pnpm db:migrate` as an operator, then deploy the image against staging.
4. Check readiness, verify account access and exercise inventory, bookings, scheduled jobs (`GET`/`POST /api/v1/jobs`), and clean/rejected uploads. Inspect scheduler failures and latency without logging user payloads.
5. Use owner-approved credentials and domain configuration for the public release.

## Local upload smoke test

CI runs this check automatically against a dedicated `assetflow-upload-smoke` bucket and a loopback ClamAV container loaded with the test-only signature below. To run it locally, start a private, loopback S3-compatible service with a dedicated `assetflow-upload-smoke` bucket. Use the corresponding environment settings from `.env.example` and start a loopback ClamAV daemon with this test-only entry in an `.hdb` file in its signature directory. Set `CLAMD_HOST` and `CLAMD_PORT` for that daemon.

```text
4c5fa13af4b99f55db0b75960067c73a:33:AssetFlow.Verification.Fixture
```

Build the application, set `ASSETFLOW_E2E_PRODUCTION=1`, and run the check through the isolated database runner.

```sh
pnpm test:e2e --config=playwright.uploads.config.ts --project=chromium
```

The test exercises a clean PDF and a harmless fixture detected by the test signature. The production scanner requires its normal signature database.

## Restore and roll back

Restore a backup into a new isolated database and verify expected migration records, row counts, runtime authorization and application readiness before redirecting traffic. Revert to the previous image if it remains schema-compatible. For incompatible migrations use a reviewed forward repair, or restore the backup after assessing the data written since it was taken.

Hosted staging and production require the owner's provider, database, storage and domain configuration. This repository's local evidence is separate from a hosted staging run.

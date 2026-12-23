// Run from an external minute scheduler. Credentials are read only from its environment.
const origin = new URL(process.env.BETTER_AUTH_URL ?? "");
if (origin.protocol !== "https:" || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") {
  throw new Error("BETTER_AUTH_URL must be an HTTPS origin.");
}
const secret = process.env.JOB_SECRET;
if (!secret || secret.length < 32) throw new Error("Set JOB_SECRET in the scheduler's secret store.");
const response = await fetch(new URL("/api/v1/jobs", origin), {
  method: "POST",
  headers: { Authorization: `Bearer ${secret}` },
  redirect: "error",
  signal: AbortSignal.timeout(55_000),
});
if (!response.ok) throw new Error(`Scheduled jobs returned HTTP ${response.status}.`);
const result = await response.json();
// Do not log credentials, response headers, or arbitrary response content.
console.info(JSON.stringify({
  event: "scheduler_complete",
  status: response.status,
  claimed: result.claimed,
  delivered: result.delivered,
  skipped: result.skipped,
  failed: result.failed,
  exhausted: result.exhausted,
  maxLagMs: result.maxLagMs,
}));
if (result.failed > 0 || result.exhausted > 0) process.exitCode = 1;

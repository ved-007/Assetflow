// Read-only checks. Never send cookies or create users or sample data.
const origin = new URL(process.env.BETTER_AUTH_URL ?? "");
if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
  throw new Error("BETTER_AUTH_URL must be an HTTPS origin.");
}

for (const path of ["/login", "/api/ready"]) {
  const samples = [];
  for (let index = 0; index < 5; index++) {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    try {
      const response = await fetch(new URL(path, origin), {
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000),
      });
      const headersMs = elapsed();
      const body = await response.text();
      const valid = response.ok && (path === "/login"
        ? body.includes('type="password"')
        : JSON.parse(body).status === "ready");
      const timing = response.headers.get("server-timing")?.match(/readiness;dur=([\d.]+)/);
      samples.push({ status: response.status, valid, headersMs, totalMs: elapsed(),
        readinessMs: timing ? Number(timing[1]) : undefined });
    } catch (error) {
      samples.push({ valid: false, error: error.name, totalMs: elapsed() });
    }
  }
  const successful = samples.filter(s => s.valid).map(s => s.totalMs).sort((a, b) => a - b);
  const middle = Math.floor(successful.length / 2);
  const failures = samples.length - successful.length;
  if (failures) process.exitCode = 1;
  console.info(JSON.stringify({
    path, samples, failures,
    medianMs: successful.length ? (successful[middle] + successful[successful.length - 1 - middle]) / 2 : null,
    maxMs: successful.at(-1) ?? null,
  }));
}

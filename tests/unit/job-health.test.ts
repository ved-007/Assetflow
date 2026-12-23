import { beforeEach, describe, expect, it, vi } from "vitest";
import { fixedClock } from "@/server/clock";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  withWorkspace: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ database: () => ({ execute: mocks.execute }) }));
vi.mock("@/server/db/scope", () => ({ withWorkspace: mocks.withWorkspace }));

import { readJobHealth } from "@/server/jobs/worker";

const workspaceId = "22222222-2222-4222-8222-222222222222";
const now = new Date("2026-12-22T12:00:00.000Z");

describe("scheduled job health", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue({ rows: [{ id: workspaceId, timezone: "UTC" }] });
  });

  function mockWorkspaceData(heartbeat: unknown[], queue: unknown[]) {
    mocks.withWorkspace.mockImplementation(async (_db: unknown, _ws: string, work: (tx: { execute: () => Promise<{ rows: unknown[] }> }) => Promise<unknown>) => {
      const replies = [{ rows: heartbeat }, { rows: queue }];
      let index = 0;
      return work({ execute: async () => replies[index++] ?? { rows: [] } });
    });
  }

  it("reports unavailable when no scheduled workspace exists", async () => {
    mocks.execute.mockResolvedValueOnce({ rows: [] });
    expect(await readJobHealth(fixedClock(now))).toMatchObject({
      status: "unavailable",
      stale: true,
      checkedAt: null,
      ageMs: null,
    });
  });

  it("reports degraded and stale when no heartbeat has been recorded", async () => {
    mockWorkspaceData([], [{ pending: 0, exhausted: 0, max_lag_ms: 0 }]);
    expect(await readJobHealth(fixedClock(now))).toEqual({
      status: "degraded",
      checkedAt: null,
      ageMs: null,
      stale: true,
      delivered: 0,
      skipped: 0,
      failed: 0,
      pending: 0,
      exhausted: 0,
      maxLagMs: 0,
    });
  });

  it("reports ok for a recent healthy heartbeat", async () => {
    mockWorkspaceData(
      [{ checked_at: "2026-12-22T11:59:30.000Z", delivered: 2, skipped: 1, failed: 0 }],
      [{ pending: 0, exhausted: 0, max_lag_ms: 0 }],
    );
    expect(await readJobHealth(fixedClock(now))).toEqual({
      status: "ok",
      checkedAt: "2026-12-22T11:59:30.000Z",
      ageMs: 30_000,
      stale: false,
      delivered: 2,
      skipped: 1,
      failed: 0,
      pending: 0,
      exhausted: 0,
      maxLagMs: 0,
    });
  });

  it("reports degraded when heartbeat is stale or failures exist", async () => {
    mockWorkspaceData(
      [{ checked_at: "2026-12-22T11:56:59.000Z", delivered: 1, skipped: 0, failed: 0 }],
      [{ pending: 3, exhausted: 0, max_lag_ms: 185_000 }],
    );
    expect(await readJobHealth(fixedClock(now))).toMatchObject({
      status: "degraded",
      stale: true,
      ageMs: 181_000,
      pending: 3,
      maxLagMs: 185_000,
    });

    mockWorkspaceData(
      [{ checked_at: "2026-12-22T11:59:45.000Z", delivered: 0, skipped: 0, failed: 1 }],
      [{ pending: 0, exhausted: 1, max_lag_ms: 0 }],
    );
    expect(await readJobHealth(fixedClock(now))).toMatchObject({
      status: "degraded",
      stale: false,
      failed: 1,
      exhausted: 1,
    });
  });
});

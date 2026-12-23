import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/server/auth/actor";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  txQueries: [] as string[],
  withWorkspace: vi.fn(),
  runCommand: vi.fn(),
  lockAsset: vi.fn(),
  scopedAsset: vi.fn(),
  recordEvent: vi.fn(),
  scanObject: vi.fn(),
  putObject: vi.fn(),
  removeObject: vi.fn(),
  getObject: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ database: () => ({}) }));
vi.mock("@/server/db/scope", () => ({ withWorkspace: mocks.withWorkspace }));
vi.mock("@/server/db/commands", async () => {
  const actual = await vi.importActual<typeof import("@/server/db/commands")>("@/server/db/commands");
  return {
    ...actual,
    runCommand: mocks.runCommand,
    recordEvent: mocks.recordEvent,
  };
});
vi.mock("@/server/storage/objects", () => ({
  getObject: mocks.getObject,
  putObject: mocks.putObject,
  removeObject: mocks.removeObject,
}));
vi.mock("@/server/storage/validation", async () => {
  const actual = await vi.importActual<typeof import("@/server/storage/validation")>("@/server/storage/validation");
  return {
    ...actual,
    scanObject: mocks.scanObject,
  };
});
vi.mock("@/features/assets/queries", () => ({ scopedAsset: mocks.scopedAsset }));
vi.mock("@/features/assets/service", () => ({ lockAsset: mocks.lockAsset }));

import { attachFile } from "@/features/assets/files";

function sqlText(query: unknown): string {
  if (!query || typeof query !== "object" || !("queryChunks" in query)) return "";
  return (query as { queryChunks: unknown[] }).queryChunks
    .map((chunk) => {
      if (chunk && typeof chunk === "object" && "value" in chunk && Array.isArray((chunk as { value: unknown }).value)) {
        return (chunk as { value: string[] }).value.join("");
      }
      return "";
    })
    .join("?");
}

const actor: Actor = {
  id: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  workspaceName: "Test",
  role: "manager",
  name: "Asset Manager",
  departmentId: null,
  department: null,
  timezone: "UTC",
  currency: "USD",
};

const asset = {
  id: "33333333-3333-4333-8333-333333333333",
  tag: "AF-0001",
  name: "Test Device",
  home_department_id: null,
  lifecycle: null,
  version: 1,
};

const pdfBytes = Buffer.from("%PDF-1.7\nclean fixture");
const makeFile = () => new File([pdfBytes], "manual.pdf", { type: "application/pdf" });

function setupPreflight(options: {
  membership?: { active: boolean; role: Actor["role"]; department_id: string | null; display_name: string } | undefined;
  receipt?: { payload_hash: string; result: { id: string; version: number } } | undefined;
  assetRow?: typeof asset | undefined;
  auditMatch?: boolean;
}) {
  mocks.withWorkspace.mockImplementation(async (_db: unknown, _ws: string, work: (tx: { execute: (q: unknown) => Promise<{ rows: unknown[] }> }) => Promise<unknown>) => {
    mocks.events.push("preflight:start");
    const tx = {
      execute: async (query: unknown) => {
        const text = sqlText(query);
        mocks.txQueries.push(text);
        if (text.includes("FROM memberships")) {
          return { rows: options.membership === undefined ? [{ active: true, role: "manager", department_id: null, display_name: "Asset Manager" }] : options.membership ? [options.membership] : [] };
        }
        if (text.includes("FROM command_receipts")) {
          return { rows: options.receipt ? [options.receipt] : [] };
        }
        if (text.includes("FROM assets")) {
          return { rows: options.assetRow === undefined ? [asset] : options.assetRow ? [options.assetRow] : [] };
        }
        if (text.includes("FROM audit_items")) {
          return { rows: options.auditMatch ? [{ id: "audit-item-1" }] : [] };
        }
        return { rows: [] };
      },
    };
    const result = await work(tx);
    mocks.events.push("preflight:end");
    return result;
  });
}

describe("attachFile short transaction flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.events.length = 0;
    mocks.txQueries.length = 0;
    mocks.scopedAsset.mockResolvedValue({ id: asset.id });
    mocks.lockAsset.mockResolvedValue({ ...asset });
    mocks.recordEvent.mockResolvedValue("event-1");
    mocks.scanObject.mockImplementation(async () => {
      mocks.events.push("scan");
      return true;
    });
    mocks.putObject.mockImplementation(async () => {
      mocks.events.push("putObject");
    });
    mocks.removeObject.mockImplementation(async () => {
      mocks.events.push("removeObject");
    });
    mocks.runCommand.mockImplementation(async (_opts: unknown, work: (ctx: unknown) => Promise<unknown>) => {
      mocks.events.push("commit:start");
      const tx = {
        execute: async (query: unknown) => {
          const text = sqlText(query);
          if (text.includes("FROM audit_items")) return { rows: [{ id: "audit-item-1" }] };
          if (text.includes("INSERT INTO attachments")) return { rows: [{ id: "attachment-1" }] };
          return { rows: [] };
        },
      };
      const result = await work({ actor, tx, now: new Date("2026-12-22T12:00:00Z"), correlationId: "corr-1" });
      mocks.events.push("commit:end");
      return result;
    });
  });

  it("releases preflight without locking the asset before scanning and staging", async () => {
    setupPreflight({});
    const result = await attachFile({ actor, key: "k1" }, {
      assetId: asset.id, expectedVersion: 1, purpose: "asset", file: makeFile(),
    });
    expect(result).toEqual({ id: "attachment-1", version: 2 });
    expect(mocks.events).toEqual(["preflight:start", "preflight:end", "scan", "putObject", "commit:start", "commit:end"]);
    expect(mocks.txQueries.some((q) => /FOR UPDATE/i.test(q))).toBe(false);
    expect(mocks.removeObject).not.toHaveBeenCalled();
  });

  it("returns a matching preflight receipt without scanning or staging", async () => {
    const checksum = createHash("sha256").update(pdfBytes).digest("hex");
    const hash = createHash("sha256").update(JSON.stringify({
      assetId: asset.id, expectedVersion: 1, checksum, name: "manual.pdf", purpose: "asset",
    })).digest("hex");
    setupPreflight({ receipt: { payload_hash: hash, result: { id: "existing-id", version: 2 } } });
    const result = await attachFile({ actor, key: "k1" }, {
      assetId: asset.id, expectedVersion: 1, purpose: "asset", file: makeFile(),
    });
    expect(result).toEqual({ id: "existing-id", version: 2 });
    expect(mocks.scanObject).not.toHaveBeenCalled();
    expect(mocks.putObject).not.toHaveBeenCalled();
    expect(mocks.runCommand).not.toHaveBeenCalled();
  });

  it("rejects unsafe files before writing anything to object storage", async () => {
    setupPreflight({});
    mocks.scanObject.mockResolvedValueOnce(false);
    await expect(attachFile({ actor, key: "k2" }, {
      assetId: asset.id, expectedVersion: 1, purpose: "asset", file: makeFile(),
    })).rejects.toMatchObject({ status: 422, code: "FILE_REJECTED" });
    expect(mocks.putObject).not.toHaveBeenCalled();
    expect(mocks.runCommand).not.toHaveBeenCalled();
  });

  it("removes staged files when the final transaction rejects due to a concurrent change", async () => {
    setupPreflight({});
    mocks.lockAsset.mockResolvedValueOnce({ ...asset, version: 2 });
    await expect(attachFile({ actor, key: "k3" }, {
      assetId: asset.id, expectedVersion: 1, purpose: "asset", file: makeFile(),
    })).rejects.toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect(mocks.putObject).toHaveBeenCalledOnce();
    const [storedKey] = mocks.putObject.mock.calls[0];
    expect(mocks.removeObject).toHaveBeenCalledWith(storedKey);
  });

  it("removes unlinked staged files when a concurrent replay wins the final transaction", async () => {
    setupPreflight({});
    mocks.runCommand.mockResolvedValueOnce({ id: "winner-id", version: 2 });
    const result = await attachFile({ actor, key: "k4" }, {
      assetId: asset.id, expectedVersion: 1, purpose: "asset", file: makeFile(),
    });
    expect(result).toEqual({ id: "winner-id", version: 2 });
    const [storedKey] = mocks.putObject.mock.calls[0];
    expect(mocks.removeObject).toHaveBeenCalledWith(storedKey);
  });

  it("requires an active audit assignment when attaching audit evidence", async () => {
    setupPreflight({ auditMatch: false });
    await expect(attachFile({ actor: { ...actor, role: "employee" }, key: "k5" }, {
      assetId: asset.id, expectedVersion: 1, purpose: "audit", file: makeFile(),
    })).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(mocks.txQueries.some((q) => q.includes("FROM audit_items") && q.includes("aa.active"))).toBe(true);
    expect(mocks.scanObject).not.toHaveBeenCalled();
  });
});

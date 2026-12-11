import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { afterEach, expect, test, vi } from "vitest";
import { detectMime, scanObject } from "../../src/server/storage/validation";

afterEach(() => vi.unstubAllEnvs());

test("attachment signatures accept the four allowed formats and require exact bytes", () => {
  expect(detectMime(Buffer.from("89504e470d0a1a0a", "hex"))).toBe("image/png");
  expect(detectMime(Buffer.from("ffd8ffe0", "hex"))).toBe("image/jpeg");
  expect(detectMime(Buffer.from("RIFF\x04\0\0\0WEBP", "latin1"))).toBe("image/webp");
  expect(detectMime(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
  expect(detectMime(Buffer.from("a55044462d", "hex"))).toBeNull();
  expect(detectMime(Buffer.from("RIFF\x04\0\0\0WAVE", "latin1"))).toBeNull();
  expect(detectMime(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
});

test.each([
  { reply: ["stream: ", "OK\0"], verdict: true },
  { reply: ["stream: Test.Signature FOUND\0"], verdict: false },
  { reply: ["stream: scan interrupted ERROR\0"], error: "did not complete" },
  { reply: ["stream: OK"], error: "closed" },
  { reply: ["x".repeat(4_097)], error: "too large" },
])("scanner validates framed reply $verdict $error", async ({ reply, verdict, error }) => {
  const bytes = Buffer.from("%PDF-1.7\nfixture");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  const frame = Buffer.concat([Buffer.from("zINSTREAM\0"), length, bytes, Buffer.alloc(4)]);
  const received: Buffer[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("data", (chunk) => {
      received.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      if (Buffer.concat(received).length < frame.length) return;
      for (const part of reply.slice(0, -1)) socket.write(part);
      socket.end(reply.at(-1) ?? "");
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    vi.stubEnv("CLAMD_HOST", "127.0.0.1");
    vi.stubEnv("CLAMD_PORT", String((server.address() as AddressInfo).port));
    if (error) await expect(scanObject(bytes)).rejects.toThrow(error);
    else await expect(scanObject(bytes)).resolves.toBe(verdict);
    expect(Buffer.concat(received)).toEqual(frame);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("a missing scanner cannot mark an attachment clean", async () => {
  vi.stubEnv("CLAMD_HOST", undefined);
  await expect(scanObject(Buffer.from("%PDF-1.7"))).rejects.toThrow("not configured");
});

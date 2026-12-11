import { Socket } from "node:net";

export const maxFileSize = 5 * 1024 * 1024;
const png = Buffer.from("89504e470d0a1a0a", "hex");
const jpeg = Buffer.from("ffd8ff", "hex");
const riff = Buffer.from("RIFF");
const webp = Buffer.from("WEBP");
const pdf = Buffer.from("%PDF-");
const maxScanResponseSize = 4_096;

export function detectMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(png)) return "image/png";
  if (bytes.subarray(0, 3).equals(jpeg)) return "image/jpeg";
  if (bytes.subarray(0, 4).equals(riff) && bytes.subarray(8, 12).equals(webp)) return "image/webp";
  if (bytes.subarray(0, 5).equals(pdf)) return "application/pdf";
  return null;
}

export function scanObject(data: Buffer) {
  const address = process.env.CLAMD_HOST;
  if (!address) return Promise.reject(new Error("Private scanner not configured"));
  return new Promise<boolean>((resolve, reject) => {
    const socket = new Socket();
    const header = Buffer.alloc(4);
    header.writeUInt32BE(data.length);
    let output = Buffer.alloc(0);
    const deadline = setTimeout(() => socket.destroy(new Error("Private scan timed out")), 20_000);
    socket.once("connect", () => {
      socket.write("zINSTREAM\0");
      socket.write(header);
      socket.write(data);
      socket.write(Buffer.alloc(4));
    });
    socket.on("data", (chunk) => {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      if (output.length + bytes.length > maxScanResponseSize) {
        socket.destroy(new Error("Private scanner response was too large"));
        return;
      }
      output = Buffer.concat([output, bytes]);
      const end = output.indexOf(0);
      if (end === -1) return;
      const response = output.toString("utf8", 0, end);
      socket.destroy();
      if (response === "stream: OK") resolve(true);
      else if (/^stream: [^\r\n]+ FOUND$/.test(response)) resolve(false);
      else reject(new Error("Private scanner did not complete"));
    });
    socket.once("error", reject);
    socket.once("close", () => {
      clearTimeout(deadline);
      reject(new Error("Private scanner closed"));
    });
    socket.connect(Number(process.env.CLAMD_PORT ?? "3310"), address);
  });
}

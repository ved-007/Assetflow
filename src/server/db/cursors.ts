import { z } from "zod";
import { HttpError } from "../http";

export function encodeCursor(value: object) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function decodeCursor<T extends z.ZodType>(value: string | undefined, schema: T): z.infer<T> | undefined {
  if (!value) return;
  try {
    if (!/^[\w-]+$/.test(value)) throw new Error("Invalid format");
    return schema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  } catch {
    throw new HttpError(422, "INVALID_CURSOR", "Clear the current page and try again.");
  }
}

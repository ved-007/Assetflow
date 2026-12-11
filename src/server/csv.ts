export function csvCell(value: string | number | boolean | null | undefined) {
  const plain = value === null || value === undefined ? "" : String(value);
  const safe = typeof value === "string" && /^[\s\u0000-\u001f]*[=+\-@\t\r]/.test(plain) ? `'${plain}` : plain;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function csvResponse(name: string, rows: (string | number | boolean | null | undefined)[][]) {
  const content = rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  return new Response(content, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}

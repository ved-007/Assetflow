import { createHash } from "node:crypto";

function inspectionPdf() {
  const content = "BT /F1 18 Tf 54 756 Td (AssetFlow upload verification) Tj 0 -36 Td /F1 12 Tf (Field equipment inspection record) Tj 0 -23 Td (Condition: Good. Checked for signs of wear.) Tj 0 -23 Td (Synthetic upload test data.) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let document = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(document.length).padStart(10, "0")} 00000 n \n`);
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return Buffer.from(`${document}xref\n0 6\n${offsets.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${document.length}\n%%EOF\n`);
}

export function fixtureFile(id: string) {
  if (id !== "inspection") return null;
  const bytes = inspectionPdf();
  return {
    bytes, filename: "equipment-inspection.pdf", mime: "application/pdf",
    checksum: createHash("sha256").update(bytes).digest("hex"),
  };
}

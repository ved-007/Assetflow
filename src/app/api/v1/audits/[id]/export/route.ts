import { auditDetail } from "@/features/audits/queries";
import { requireApiActor } from "@/server/auth/actor";
import { recordId } from "@/server/auth/requests";
import { missing } from "@/server/db/commands";
import { csvResponse } from "@/server/csv";
import { handle } from "@/server/http";

export function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const actor = await requireApiActor();
    const id = recordId((await context.params).id);
    const audit = await auditDetail(actor, id);
    if (!audit) missing("audit");
    return csvResponse(`assetflow-audit-${id}.csv`, [
      ["Asset tag","Asset","Discrepancy","Expected location","Observed location","Observation","Status","Reviewer","Decision reason"],
      ...audit.items.flatMap(item => item.revisions.flatMap(r => r.reviews.map(f => [
        item.expected_tag,item.expected_name,f.kind,item.expected_location,r.location,r.notes,`Earlier check ${r.version} · ${f.state}`,f.reviewer,f.reason,
      ]))),
      ...audit.findings.map((item) => [item.expected_tag,item.expected_name,item.kind,item.expected_location,item.observed_location,
        item.notes,item.state,item.reviewer_label,item.decision_reason]),
    ]);
  });
}

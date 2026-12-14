// A scheduled check of your AbuseZero integration, every hour, alongside your own alerts on failed
// AbuseZero calls. With a healthy integration, it sends no alerts. It needs a key with the
// operations:general scope.

import { AbuseZero } from "abusezero/server";
import { alertTeam } from "./your-app";

const abusezero = new AbuseZero({ key: process.env.ABUSEZERO_SECRET_KEY!, outage: "throw" });

type Part = { state: string; next_step: string | null };
type SkippedEvaluation = { benefit: string; claim_id: string; reason: string; created_at: string };

export async function checkAbuseZeroHealth() {
  // Each part of the integration has a state, and a next step to show your team when it needs attention.
  const status = await abusezero.integrationStatus() as Record<string, unknown>;
  for (const [name, part] of Object.entries(status)) {
    const step = (part as Part | null)?.next_step;
    if (step) await alertTeam(`AbuseZero ${name}: ${step}`);
  }

  // Claims your workspace couldn't evaluate in the last day, such as while credits ran out.
  const skipped = await abusezero.skippedEvaluations({ days: 1, limit: 100 }) as { data: SkippedEvaluation[]; next_cursor: string | null };
  if (skipped.data.length) {
    const reasons = [...new Set(skipped.data.map(skip => skip.reason))].join(", ");
    const more = skipped.next_cursor ? " or more" : "";
    await alertTeam(`AbuseZero skipped ${skipped.data.length}${more} evaluations in the last day (${reasons}).`);
  }
}

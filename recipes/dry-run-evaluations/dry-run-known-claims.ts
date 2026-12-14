// Runs dry-run evaluations of claims whose right result you already know, and tells your team about any
// that come out differently. It's for after you change a benefit's settings, or before you move it to a
// new policy. A dry-run evaluation runs the full evaluation without recording a claim, an evaluation or an
// outcome. It needs a key with the operations:general scope.

import { AbuseZero } from "abusezero/server";
import { knownClaims, reportToTeam } from "./your-app";

const abusezero = new AbuseZero({ key: process.env.ABUSEZERO_SECRET_KEY!, outage: "throw" });

export async function dryRunKnownClaims(run: string) {
  const differences: string[] = [];

  for (const claim of await knownClaims()) {
    // The same input your app sends when it evaluates the claim for real. The key includes the run, so
    // each run evaluates the claim again, and a retry within a run returns the same answer.
    const dryRun = await abusezero.dryRunEvaluation(claim.input, `dry-run:${run}:${claim.input.claim_id}`);

    if ("status" in dryRun) {
      // The workspace couldn't evaluate the claim, for example while credits ran out.
      differences.push(`${claim.label}: not evaluated (${dryRun.reason})`);
      continue;
    }
    if (dryRun.result !== claim.expected) {
      differences.push(`${claim.label}: ${dryRun.result}, expected ${claim.expected}`);
    }
  }

  if (differences.length) await reportToTeam(`Dry run ${run} found differences:\n${differences.join("\n")}`);
}

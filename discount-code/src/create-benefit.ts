import { routeClient } from "./abusezero.js";

// Creates the benefit once. You can create it on the Benefits page of the
// AbuseZero dashboard instead. Every evaluation refers to it by its key.
export function createLaunchDiscountBenefit() {
  return routeClient.createBenefit(
    {
      name: "Launch discount",
      key: "launch_discount",
      policy_key: "balanced",
      protection_mode: "protect",
      config: {
        eligibility: { kind: "once" },
        // An applied code isn't a delivered discount: the payment can still fail
        // or the person can leave. AbuseZero waits for your report of each
        // allowed claim.
        outcome_tracking: "report_outcome",
        // If no report arrives by the evaluation's outcome.due_at, the claim stops
        // counting and the person can claim again.
        missing_outcome_behavior: "release_eligibility",
      },
    },
    "create-benefit-launch-discount",
  );
}

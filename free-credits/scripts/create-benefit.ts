import { jobClient } from "@/lib/abusezero";

// Creates the benefit both routes evaluate. A workspace needs it once, so the idempotency key is
// fixed: a retry returns the original result instead of creating the benefit twice.
export async function createSignupCreditsBenefit() {
  return jobClient.createBenefit(
    {
      name: "Sign-up credits",
      // The key every evaluation sends as `benefit`. It's unique in the workspace and fixed after creation.
      key: "signup_credits",
      // A protection level. You choose the level, and AbuseZero handles what it contains.
      policy_key: "balanced",
      protection_mode: "protect",
      config: {
        // One award per user, ever. Eligibility is fixed after creation.
        eligibility: { kind: "once" },
        // An allowed claim counts as granted at once, and you report only exceptions.
        // In this sample, the only exception is a grant your own ledger couldn't complete.
        outcome_tracking: "assume_granted",
      },
    },
    "create-benefit-signup-credits",
  );
}

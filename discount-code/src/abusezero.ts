import { AbuseZero } from "abusezero/server";

// Two clients, because the outage setting belongs to a client and the two places
// that evaluate claims answer an outage differently.

// For routes where a person is waiting. A promotional code can be used up at once,
// so "deny" applies no discount while AbuseZero can't be reached.
export const routeClient = new AbuseZero({
  key: process.env.ABUSEZERO_SECRET_KEY!,
  outage: "deny",
});

// For background jobs. No one is waiting, so the job retries instead of deciding
// the claim locally.
export const jobClient = new AbuseZero({
  key: process.env.ABUSEZERO_SECRET_KEY!,
  outage: "throw",
});

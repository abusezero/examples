// Stand-ins for your own code. Replace each one with your app's equivalent.

import type { EvaluationRequest } from "abusezero/server";

export type KnownClaim = {
  // A name your team recognizes, such as "Returning user, new device".
  label: string;
  // The evaluation input as your app builds it, with a claim ID of its own, such as dry-run-returning-user.
  input: EvaluationRequest;
  // The result this claim should get.
  expected: "allow" | "deny";
};

// The known claims to evaluate, with the result each one should get. Keep them few: dry-run evaluations use
// credits like evaluations.
export async function knownClaims(): Promise<KnownClaim[]> {
  throw new Error("Return the known claims to evaluate, with the result each one should get.");
}

// Tells your team, through your own alerting.
export async function reportToTeam(message: string): Promise<void> {
  throw new Error(`Send this to your team: ${message}`);
}

// Everything in this file stands in for your own application code: sessions, claims, database
// transactions, the credit ledger and the job queue. It keeps state in memory so the sample stays
// short. NOTES.md says what to replace each part with.

import { randomUUID } from "node:crypto";
import type { EvaluationRequest } from "abusezero/server";

// Your own copy: one neutral message for every denied claim, in both patterns.
export const NOT_AVAILABLE_MESSAGE = "Sign-up credits aren't available for this account.";

// Your own session lookup.
export type User = { id: string; email: string; emailVerified: boolean };

export async function currentUser(): Promise<User> {
  return { id: "user_4821", email: "user@example.com", emailVerified: true };
}

// Your own proxy setup. Read the visitor's IP address from the header your trusted proxy chain
// sets and overwrites, never from a header the visitor could set. Without an address, return
// undefined: context.ip stays out and the evaluation still runs.
const TRUSTED_CLIENT_IP_HEADER = "x-your-proxy-client-ip";

export function clientIp(request: Request): string | undefined {
  return request.headers.get(TRUSTED_CLIENT_IP_HEADER) ?? undefined;
}

// Your own claims table. One claim ID per award, and every retry reuses it.
export type ClaimRoute = "evaluate_first" | "grant_first";
export type StoredRequest = { method: string; url: string; headers: Record<string, string> };
export type ClaimAttempt = { idempotencyKey: string; input: EvaluationRequest; request: StoredRequest };
export type Claim = { id: string; userId: string; route?: ClaimRoute; attempt?: ClaimAttempt };

const claims = new Map<string, Claim>();

// Returns this user's open claim, or issues a new one. A reloaded page gets the same claim ID.
export async function claimFor(userId: string): Promise<Claim> {
  const existing = [...claims.values()].find(claim => claim.userId === userId);
  if (existing) return existing;

  const claim: Claim = { id: `credits_${randomUUID()}`, userId };
  claims.set(claim.id, claim);
  return claim;
}

// Returns the claim when it belongs to this user and this route. One pattern per claim: the first
// route to use a claim is recorded, and the other route gets nothing back.
export async function findClaim(claimId: string, userId: string, route: ClaimRoute): Promise<Claim | undefined> {
  const claim = claims.get(claimId);
  if (claim?.userId !== userId) return undefined;

  claim.route ??= route;
  return claim.route === route ? claim : undefined;
}

// Stores the first attempt with the claim and returns it on every later one, so a retry always
// sends the same idempotency key with the same body.
export async function saveClaimAttempt(
  claim: Claim,
  input: EvaluationRequest,
  request: StoredRequest,
): Promise<ClaimAttempt> {
  claim.attempt ??= { idempotencyKey: `evaluate:${claim.id}`, input, request };
  return claim.attempt;
}

// Closes a claim, so the next page render issues a new claim ID.
export async function releaseClaim(claim: Claim): Promise<void> {
  claims.delete(claim.id);
}

// Your own database transaction. Replace it with a real one, so a grant and its job are saved
// together or not at all.
export type Transaction = object;

export const db = {
  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return work({});
  },
};

// Your own credit ledger. Each entry belongs to one claim and records how much was already used.
type LedgerEntry = { userId: string; used: number; removed: boolean };

const ledger = new Map<string, LedgerEntry>();

// Adds the sign-up credits once per claim. Returns false when this claim already added them, so a
// resubmitted form can't add credits twice.
export async function grantCredits(_tx: Transaction, userId: string, claimId: string): Promise<boolean> {
  if (ledger.has(claimId)) return false;
  ledger.set(claimId, { userId, used: 0, removed: false });
  return true;
}

// Removes whatever is left of a claim's credits, and says whether all of them came back. Safe to
// run twice, so a retried job gets the same answer.
export async function removeUnusedCredits(claimId: string): Promise<{ fullyTakenBack: boolean }> {
  const entry = ledger.get(claimId);
  if (!entry) return { fullyTakenBack: true };

  entry.removed = true;
  return { fullyTakenBack: entry.used === 0 };
}

// Reads where a claim's credits stand in your ledger.
export async function creditStatus(claimId: string): Promise<"none" | "added" | "removed"> {
  const entry = ledger.get(claimId);
  if (!entry) return "none";
  return entry.removed ? "removed" : "added";
}

// Your own job queue. A job runs as soon as a worker is free, and can run again.
type JobRunner<Job> = (job: Job) => Promise<void>;

const MAX_ATTEMPTS = 5;
const attempts = new WeakMap<object, number>();

export async function enqueue<Job extends object>(_tx: Transaction, run: JobRunner<Job>, job: Job): Promise<void> {
  setTimeout(() => void run(job).catch(console.error), 0);
}

// Your own queue's backoff and attempt limit. A claim that reaches the limit goes to your review.
export async function retryLater<Job extends { claimId: string }>(run: JobRunner<Job>, job: Job): Promise<void> {
  const attempt = (attempts.get(job) ?? 0) + 1;
  if (attempt >= MAX_ATTEMPTS) return reviewClaim(job.claimId, "attempts_exhausted");

  attempts.set(job, attempt);
  setTimeout(() => void run(job).catch(console.error), 30_000);
}

// Your own review process.
export async function reviewClaim(claimId: string, why: string, requestId?: string): Promise<void> {
  console.warn("Claim needs review", { claimId, why, requestId });
}

// Your own alerting.
export async function alertWorkspaceOwner(reason: string): Promise<void> {
  console.error("AbuseZero skipped an evaluation", { reason });
}

// Your own email or in-app notice. The once key means a redelivered job sends one notice.
const sentNotices = new Set<string>();

export async function notifyUser(userId: string, message: string, onceKey: string): Promise<void> {
  if (sentNotices.has(onceKey)) return;

  sentNotices.add(onceKey);
  console.info("Notice for user", { userId, message });
}

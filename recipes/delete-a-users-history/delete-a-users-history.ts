// Deletes one user's claim history, in two steps. The first step runs a dry-run deletion and returns what
// the deletion would remove. The second step, once someone has checked those counts, runs the dry-run
// deletion again and requests the deletion only if nothing changed in between. A deletion is permanent
// and can't be undone. It needs a key with the operations:general scope.

import { AbuseZero, AbuseZeroError } from "abusezero/server";

const abusezero = new AbuseZero({ key: process.env.ABUSEZERO_SECRET_KEY!, outage: "throw" });

// How often to read a deletion while it runs.
const POLL_INTERVAL_MS = 5000;

export type Selector = { kind: "subject"; user: string; email: boolean };
export type DeletionDryRun = {
  counts: { claims: number; outcomes: number; files: number };
  // Identifies this dry-run deletion. It changes whenever the counts change.
  confirmation: string;
};
type Deletion = { id: string; status_url: string };
type DeletionStatus = { id: string; state: "pending" | "blocked" | "complete"; completed_at: string | null };

export type DeletionResult =
  | { kind: "changed"; dryRun: DeletionDryRun }
  | { kind: "busy"; message: string }
  | { kind: "finished"; deletion: DeletionStatus };

// Names the user the way your evaluations did: your user ID when they sent subject.external_id,
// otherwise the email address.
export function selectorFor(user: { externalId?: string; email: string }): Selector {
  return user.externalId
    ? { kind: "subject", user: user.externalId, email: false }
    : { kind: "subject", user: user.email, email: true };
}

// Step 1. Show the counts to the person who asked for the deletion. files is the number of export files
// and uploaded import files the deletion also removes, because they can hold this user's data.
export async function dryRunDeletion(selector: Selector): Promise<DeletionDryRun> {
  return await abusezero.dryRunDataDeletion({ selector }) as DeletionDryRun;
}

// Step 2. Pass the confirmation from the dry run that was checked.
export async function deleteUsersHistory(selector: Selector, checkedConfirmation: string): Promise<DeletionResult> {
  const dryRun = await dryRunDeletion(selector);
  // New claims or outcomes arrived since the counts were checked. Show the new counts first.
  if (dryRun.confirmation !== checkedConfirmation) return { kind: "changed", dryRun };

  let deletion: Deletion;
  try {
    // The key comes from the confirmation, so a retry returns the same deletion, and the key never holds
    // the user's email address.
    deletion = await abusezero.requestDataDeletion({ selector }, `delete-user:${dryRun.confirmation}`) as Deletion;
  } catch (error) {
    // An import is adding its rows, or this user's history is already being deleted. Try again later.
    if (error instanceof AbuseZeroError && (error.code === "IMPORTS_IN_PROGRESS" || error.code === "DELETION_IN_PROGRESS")) {
      return { kind: "busy", message: error.message };
    }
    throw error;
  }

  return { kind: "finished", deletion: await waitUntilFinished(deletion.status_url) };
}

// Reads the deletion until it's complete or blocked. A blocked deletion needs help from AbuseZero support.
async function waitUntilFinished(statusUrl: string): Promise<DeletionStatus> {
  for (;;) {
    const status = await abusezero.call(statusUrl) as DeletionStatus;
    if (status.state !== "pending") return status;
    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

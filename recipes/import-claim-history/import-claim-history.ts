// Imports the trials your app granted before AbuseZero, so a user who already had one is recognized from
// their first evaluation. It sends the rows in batches, waits until each import is ready to review, lists
// the rows that need attention, then confirms. It needs a key with the operations:general scope.

import { AbuseZero, type ClaimHistoryRow } from "abusezero/server";
import { loadGrantedTrials, reportToTeam } from "./your-app";

const abusezero = new AbuseZero({ key: process.env.ABUSEZERO_SECRET_KEY!, outage: "throw" });

// The benefit every row belongs to, and the time zone your dates are in.
const BENEFIT_KEY = "pro_trial";
const TIME_ZONE = "Europe/London";
// An import takes up to 1,000 rows.
const BATCH_SIZE = 1000;
// How often to read an import while its rows are being checked.
const POLL_INTERVAL_MS = 5000;

type ImportStatus = {
  id: string;
  state: string;
  rows: { total: number; ready: number; present: number; attention: number; skipped: number; added: number } | null;
  failure: { code: string; message: string } | null;
};
type ImportProblem = { row: number; kind: string; field: string | null; group: string };
type ProblemPage = { data: ImportProblem[]; next_cursor: string | null };

export async function importClaimHistory() {
  // Each batch is read from your database after the last trial of the batch before it, so a rerun
  // sends the same batches with the same idempotency keys, and AbuseZero returns the same imports.
  let after: string | null = null;
  for (let batch = 1; ; batch += 1) {
    const trials = await loadGrantedTrials(after, BATCH_SIZE);
    if (!trials.length) return;
    after = trials[trials.length - 1].claimId;

    const rows: ClaimHistoryRow[] = trials.map(trial => ({
      subject: { external_id: trial.userId, email: trial.email },
      granted_on: trial.grantedOn,
      granted_time: trial.grantedTime,
      // The same claim ID your evaluations send, so a later evaluation of the same claim recognizes it.
      claim_id: trial.claimId,
    }));

    const created = await abusezero.importClaimHistory(
      { benefit: BENEFIT_KEY, time_zone: TIME_ZONE, file_name: `trials-batch-${batch}`, rows },
      `import-trials-batch-${batch}`,
    ) as { id: string };

    await reviewAndConfirm(await waitUntilChecked(created.id));
  }
}

// Every row is checked in the background. Nothing is added until the import is confirmed.
async function waitUntilChecked(id: string): Promise<ImportStatus> {
  for (;;) {
    const status = await abusezero.getImport(id) as ImportStatus;
    if (status.state !== "processing") return status;
    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

async function reviewAndConfirm(status: ImportStatus) {
  if (status.state !== "ready_to_review") {
    // A failed import says why in failure. Nothing from it was added.
    await reportToTeam(`Claim history import ${status.id} ended as ${status.state}: ${status.failure?.message ?? "no details"}`);
    return;
  }

  // Each problem gives the row number, the kind of problem and the field, never the value.
  if (status.rows && status.rows.attention > 0) {
    const problems: ImportProblem[] = [];
    let cursor: string | undefined;
    do {
      const page = await abusezero.listImportProblems(status.id, { cursor, limit: 100 }) as ProblemPage;
      problems.push(...page.data);
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    await reportToTeam(`Claim history import ${status.id} skips ${problems.length} rows: ${problems.map(problem => `row ${problem.row} (${problem.kind}, ${problem.field ?? "row"})`).join(", ")}`);
  }

  // Confirming adds the ready rows and skips the ones that need attention. Once confirmed, it runs to the end.
  await abusezero.confirmImport(status.id, `confirm:${status.id}`);
}

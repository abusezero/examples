import { AbuseZeroError } from "abusezero/server";
import { jobClient } from "../abusezero.js";
import {
  MAX_JOB_ATTEMPTS,
  enqueue,
  flagForReview,
  retryLater,
  reviewClaim,
  type Order,
  type Transaction,
} from "../stand-ins.js";

export type OutcomeReport = {
  outcome: "granted" | "not_granted" | "reversed";
  reason?: string;
  external_outcome_id?: string;
};

export type ReportOutcomesJob = {
  evaluationId: string;
  reports: OutcomeReport[];
  attempts: number;
};

function startReports(tx: Transaction, job: ReportOutcomesJob): void {
  enqueue(tx, "report-outcomes", job);
}

// A reason is needed only for a grant after a deny. The report is saved with the
// order, so a refund can send the identical report again.
export function reportGranted(
  tx: Transaction,
  order: Order,
  evaluationId: string,
  reason?: string,
): void {
  const report: OutcomeReport = {
    outcome: "granted",
    external_outcome_id: order.id,
    ...(reason ? { reason } : {}),
  };
  order.evaluationId = evaluationId;
  order.grantReport = report;
  startReports(tx, { evaluationId, reports: [report], attempts: 0 });
}

export function reportNotGranted(tx: Transaction, evaluationId: string, reason: string): void {
  startReports(tx, { evaluationId, reports: [{ outcome: "not_granted", reason }], attempts: 0 });
}

// On this benefit, reversed is accepted only once the outcome is granted. Sending
// the saved grant first covers a grant report that's still waiting on your queue,
// and repeating one that already arrived changes nothing. An order without a report
// had no discount.
export function reportReversed(tx: Transaction, order: Order, reason: string): void {
  if (!order.evaluationId || !order.grantReport) return;
  startReports(tx, {
    evaluationId: order.evaluationId,
    reports: [order.grantReport, { outcome: "reversed", reason }],
    attempts: 0,
  });
}

// Reports run in order and stop at the first failure, so a retry sends them all
// again. Each one keeps its key and body, so a repeat changes nothing.
export async function reportOutcomesJob(job: ReportOutcomesJob): Promise<void> {
  for (const report of job.reports) {
    try {
      const result = await jobClient.outcome(
        job.evaluationId,
        report,
        `outcome:${job.evaluationId}:${report.outcome}`,
      );

      // A report that arrives after outcome.due_at, or a grant after a deny, can
      // list later outcomes that share identifiers with this claim. Your team
      // reviews each one before acting on it.
      if (result.conflicts.length > 0) await flagForReview(job.evaluationId, result.conflicts);
    } catch (error) {
      if (!(error instanceof AbuseZeroError)) throw error;

      if (error.retryable && job.attempts < MAX_JOB_ATTEMPTS) {
        retryLater("report-outcomes", { ...job, attempts: job.attempts + 1 });
        return;
      }

      await reviewClaim(job.evaluationId, error.code, error.requestId);
      return;
    }
  }
}

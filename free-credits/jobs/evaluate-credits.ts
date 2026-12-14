// The background half of the grant-first pattern. Credits are already added, so this job evaluates
// the claim and acts on the result. Every step is safe to run twice, so the queue can retry the job.

import { AbuseZeroError } from "abusezero/server";
import { jobClient } from "@/lib/abusezero";
import {
  NOT_AVAILABLE_MESSAGE,
  alertWorkspaceOwner,
  notifyUser,
  removeUnusedCredits,
  retryLater,
  reviewClaim,
} from "@/lib/your-app";

export type EvaluateCreditsJob = {
  claimId: string;
  idempotencyKey: string;
  userId: string;
  email: string;
  emailVerified: boolean;
  ip?: string;
  userAgent?: string;
  deviceToken: string;
  request: { method: string; url: string; headers: Record<string, string> };
};

export async function evaluateCreditsJob(job: EvaluateCreditsJob): Promise<void> {
  try {
    const evaluation = await jobClient.evaluate(
      {
        benefit: "signup_credits",
        claim_id: job.claimId,
        subject: { external_id: job.userId, email: job.email, email_verified: job.emailVerified },
        context: { ip: job.ip, user_agent: job.userAgent },
        identifiers: { device_token: job.deviceToken },
      },
      job.idempotencyKey,
      // A Fetch Request rebuilt from the stored method, URL and headers.
      { request: new Request(job.request.url, { method: job.request.method, headers: job.request.headers }) },
    );

    // Skipped: no allow or deny was decided, and the credits are already added. Decide in advance
    // what a skipped claim gets. This job keeps the credits and sends the claim to your review.
    if ("status" in evaluation) {
      await alertWorkspaceOwner(evaluation.reason);
      await reviewClaim(job.claimId, `skipped:${evaluation.reason}`);
      return;
    }

    // Only with outage "allow" or "deny". This client throws instead, so the branch stays for a
    // client whose setting changes later.
    if (evaluation.source === "local_outage") {
      await retryLater(evaluateCreditsJob, job);
      return;
    }

    // Allow: the credits stay. This benefit uses assume_granted, so there's nothing to report.
    if (evaluation.result === "allow") return;

    // Deny: act on result. Log the reason code for your team.
    console.info("Claim denied", {
      evaluationId: evaluation.id,
      claimId: job.claimId,
      reasonCode: evaluation.reason?.code,
    });

    // Take back what you can. When every credit comes back, a denied evaluation has no outcome and
    // there's nothing to report.
    const { fullyTakenBack } = await removeUnusedCredits(job.claimId);

    // Some credits were already spent, so the person kept part of the benefit. Record a grant after
    // a deny, so the claim counts in your claim history like any granted claim.
    if (!fullyTakenBack) {
      const report = await jobClient.outcome(
        evaluation.id,
        { outcome: "granted", reason: "Some credits were used before the result arrived." },
        `outcome:${evaluation.id}:granted`,
      );

      // Outcomes recorded in the meantime that share identifiers with this claim. Review each one
      // before you act on it.
      if (report.conflicts.length > 0) {
        await reviewClaim(job.claimId, `conflicts:${report.conflicts.join(",")}`);
      }
    }

    // Tell the person last, after the report. The once key means a redelivered job sends one notice.
    await notifyUser(job.userId, NOT_AVAILABLE_MESSAGE, `credits-denied:${job.claimId}`);
  } catch (error) {
    if (!(error instanceof AbuseZeroError)) throw error;

    // Retryable errors run the same job again. It sends the stored key, so a retry never runs or
    // bills a second evaluation.
    if (error.retryable) {
      await retryLater(evaluateCreditsJob, job);
      return;
    }

    // Non-retryable error, such as an invalid request. No result will arrive for this claim, so
    // take back what's unused and send the claim to your review.
    await removeUnusedCredits(job.claimId);
    await reviewClaim(job.claimId, error.code, error.requestId);
  }
}

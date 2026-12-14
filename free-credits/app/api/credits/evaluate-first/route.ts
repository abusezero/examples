// Evaluate first: AbuseZero evaluates the claim, and credits are added only on allow.
// This is the pattern the AbuseZero docs recommend for credits.

import { AbuseZeroError } from "abusezero/server";
import { captureRequest, routeClient } from "@/lib/abusezero";
import {
  NOT_AVAILABLE_MESSAGE,
  alertWorkspaceOwner,
  clientIp,
  creditStatus,
  currentUser,
  db,
  findClaim,
  grantCredits,
  releaseClaim,
  saveClaimAttempt,
} from "@/lib/your-app";

const ADDED = "Your sign-up credits are ready.";
const TRY_AGAIN = "Your credits couldn't be added right now. Try again in a minute.";
const RELOAD = "Reload this page and try again.";

export async function POST(request: Request) {
  const { claimId, deviceToken } = (await request.json()) as { claimId: string; deviceToken: string };
  const user = await currentUser();

  // The claim ID comes back from the browser, so confirm it belongs to this user and this route.
  const claim = await findClaim(claimId, user.id, "evaluate_first");
  if (!claim) return Response.json({ message: RELOAD }, { status: 409 });

  // A retry must send the same idempotency key with the same body. A later submission can differ
  // from the first, so the route stores the first attempt and sends it every time.
  const attempt = await saveClaimAttempt(claim, {
    benefit: "signup_credits",
    claim_id: claim.id,
    subject: {
      external_id: user.id,
      email: user.email,
      // true only when your app has verified the address.
      email_verified: user.emailVerified,
    },
    context: {
      // The visitor's address from your trusted proxy chain, not your server's.
      ip: clientIp(request),
      // context.user_agent accepts up to 512 characters.
      user_agent: request.headers.get("user-agent")?.slice(0, 512),
    },
    // The token the AbuseZero browser SDK returned, unchanged, whatever its status.
    identifiers: { device_token: deviceToken },
  }, captureRequest(request));

  try {
    // Passing { request } sends the incoming request with the evaluation. Send it for every claim.
    // It's rebuilt from the first attempt, so a retry sends the same body.
    const evaluation = await routeClient.evaluate(attempt.input, attempt.idempotencyKey, {
      request: new Request(attempt.request.url, { method: attempt.request.method, headers: attempt.request.headers }),
    });

    // Skipped: AbuseZero decided nothing, and the outage setting doesn't apply. New skip reasons
    // can appear, so handle every skip the same way. Nothing is added. The same key can return
    // this skip again, so the claim is released and the next page render issues a new claim ID.
    if ("status" in evaluation) {
      await alertWorkspaceOwner(evaluation.reason);
      await releaseClaim(claim);
      return Response.json({ message: RELOAD }, { status: 503 });
    }

    // Local outage: AbuseZero couldn't be reached, and this client's "deny" setting answered. It
    // isn't a decision about the person, so test for it before reading result. Trying again
    // sends the stored key and body, and returns AbuseZero's own result.
    if (evaluation.source === "local_outage") {
      console.warn("AbuseZero outage", { claimId: claim.id, code: evaluation.error.code });
      return Response.json({ message: TRY_AGAIN }, { status: 503 });
    }

    // Deny: nothing is added. The person sees one neutral message. Act on result. Log the reason
    // code for your team.
    if (evaluation.result === "deny") {
      console.info("Claim denied", {
        evaluationId: evaluation.id,
        claimId: claim.id,
        reasonCode: evaluation.reason?.code,
      });
      return Response.json({ message: NOT_AVAILABLE_MESSAGE }, { status: 403 });
    }

    // Allow: add the credits. This benefit uses assume_granted, so a grant needs no report.
    try {
      await db.transaction(tx => grantCredits(tx, user.id, claim.id));
    } catch (grantError) {
      // A replayed allow can reach this point after an earlier attempt added the credits.
      // Those credits exist, so there's nothing to report.
      if ((await creditStatus(claim.id)) === "added") return Response.json({ message: ADDED });

      // The allow couldn't be delivered. Report not_granted so the claim stops counting and the
      // person can claim again. The same key would return this allow again, so the claim is
      // released and the next page render issues a new claim ID.
      console.error("Credit grant failed", { evaluationId: evaluation.id, claimId: claim.id, grantError });
      await routeClient.outcome(
        evaluation.id,
        { outcome: "not_granted", reason: "The credit ledger couldn't add the credits." },
        `outcome:${evaluation.id}:not_granted`,
      );
      await releaseClaim(claim);
      return Response.json({ message: RELOAD }, { status: 503 });
    }

    return Response.json({ message: ADDED });
  } catch (error) {
    if (!(error instanceof AbuseZeroError)) throw error;

    // Keep the code and request ID for your team. Nothing was added.
    console.error("AbuseZero call failed", {
      claimId: claim.id,
      code: error.code,
      requestId: error.requestId,
    });

    // Retryable errors include rate limits, which are always thrown, whatever the outage setting.
    // Only these keep the claim. Trying again sends the stored key and body, so nothing runs twice.
    if (error.retryable) return Response.json({ message: TRY_AGAIN }, { status: 503 });

    // Non-retryable error, such as an invalid request. The stored body would fail the same way, so
    // the claim is released and the next page render issues a new claim ID.
    await releaseClaim(claim);
    return Response.json({ message: RELOAD }, { status: 500 });
  }
}

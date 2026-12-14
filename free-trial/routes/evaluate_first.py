"""Evaluate first: the trial starts only after AbuseZero returns allow.

This is the recommended pattern. The person waits for one call, and nothing is
granted until the result is known.
"""

import logging

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from abusezero_client import AbuseZeroError, rest_client
from jobs import report_outcome
from trial_claim import TrialClaim, evaluation_body, request_within_limits
from your_app import (
    TRIAL_UNAVAILABLE_MESSAGE,
    TrialNotStarted,
    alert_workspace_owner,
    claim_uses_route,
    close_claim,
    current_user,
    grant_trial,
    open_claim_id,
    save_claim_attempt,
)

log = logging.getLogger("abusezero")
router = APIRouter()

NOT_EVALUATED_MESSAGE = "Trials aren't available right now. Try again later."
TRY_AGAIN_MESSAGE = "Your trial didn't start. Try again in a moment."

# A retried report sends the same body with the same key, so this text never changes.
NOT_STARTED_REASON = "The trial couldn't be started after the claim was allowed."


def reply(status: str, message: str, status_code: int = 200) -> JSONResponse:
    return JSONResponse({"status": status, "message": message}, status_code=status_code)


@router.post("/api/trial/evaluate-first")
async def start_trial_evaluate_first(claim: TrialClaim, request: Request) -> JSONResponse:
    user = current_user(request)

    # The claim ID comes back from the browser. Accept only the one issued to this
    # user, in a request within the limits, on the route this claim started on.
    if (
        claim.claim_id != open_claim_id(user.id)
        or not request_within_limits(request)
        or not claim_uses_route(claim.claim_id, "evaluate_first")
    ):
        return reply("reload", "Reload the page and try again.", status_code=409)

    # Store the key and body on the first attempt, and send exactly those on every
    # later attempt of this claim. The same key with a different body is refused.
    attempt = save_claim_attempt(
        claim.claim_id,
        f"evaluate:{claim.claim_id}",
        evaluation_body(claim.claim_id, user, request, claim.device_token),
    )

    try:
        evaluation = await rest_client.evaluate(attempt["body"], attempt["idempotency_key"])
    except AbuseZeroError as error:
        # An error is never an allow, so no trial starts on either branch.
        if error.retryable:
            # The claim stays open. The next attempt sends the same key and body.
            return reply("try_again", TRY_AGAIN_MESSAGE, status_code=503)

        # A non-retryable error. Log it for your team and close the claim, so the
        # next attempt gets a new claim ID and a new key.
        log.error("Evaluation refused: code=%s request_id=%s", error.code, error.request_id)
        close_claim(user.id)
        return reply("not_evaluated", NOT_EVALUATED_MESSAGE)

    # A skipped evaluation has a status and no result: no allow or deny was decided.
    # This sample's fallback starts no trial. Decide your own in advance.
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        close_claim(user.id)
        return reply("not_evaluated", NOT_EVALUATED_MESSAGE)

    if evaluation["result"] == "deny":
        # Log the reason code for your team. The person sees one neutral message.
        reason = evaluation.get("reason") or {}
        log.info("Claim denied: evaluation=%s reason=%s", evaluation["id"], reason.get("code"))
        return reply("denied", TRIAL_UNAVAILABLE_MESSAGE)

    try:
        grant_trial(user.id, claim.claim_id)
    except TrialNotStarted:
        # The claim was allowed, but the trial didn't start. Report that, so the claim
        # stops counting and the person can claim again with a new claim ID.
        try:
            await rest_client.report_outcome(evaluation["id"], "not_granted", NOT_STARTED_REASON)
        except AbuseZeroError:
            # The report hasn't landed, so the claim stays open. The next attempt sends
            # the same key and body, and reports again.
            return reply("try_again", TRY_AGAIN_MESSAGE, status_code=503)

        close_claim(user.id)
        return reply("not_started", TRY_AGAIN_MESSAGE)

    # The benefit uses report_outcome, so tell AbuseZero the trial started.
    await report_outcome(evaluation["id"], "granted")
    return reply("started", "Your trial has started.")

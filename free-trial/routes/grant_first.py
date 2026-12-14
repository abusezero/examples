"""Grant first: the trial starts at once, and a background job evaluates the claim.

Evaluating first is the recommended pattern. This one suits benefits you can take
back in full, such as a trial. The job handles errors and skipped evaluations.
The evaluation.completed webhook in webhooks.py handles allow and deny.
"""

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from jobs import TrialJob, evaluate_trial
from trial_claim import TrialClaim, evaluation_body, request_within_limits
from your_app import (
    TRIAL_UNAVAILABLE_MESSAGE,
    TrialNotStarted,
    claim_uses_route,
    current_user,
    enqueue,
    grant_trial,
    open_claim_id,
    save_trial_job,
    transaction,
    trial_is_active,
)

router = APIRouter()


@router.post("/api/trial/grant-first")
async def start_trial_grant_first(claim: TrialClaim, request: Request) -> JSONResponse:
    user = current_user(request)

    # The claim ID comes back from the browser. Accept only the one issued to this
    # user, in a request within the limits, on the route this claim started on.
    if (
        claim.claim_id != open_claim_id(user.id)
        or not request_within_limits(request)
        or not claim_uses_route(claim.claim_id, "grant_first")
    ):
        return JSONResponse(
            {"status": "reload", "message": "Reload the page and try again."},
            status_code=409,
        )

    job: TrialJob = {
        "claim_id": claim.claim_id,
        "user_id": user.id,
        # Stored with the job, so every run sends the same key.
        "idempotency_key": f"evaluate:{claim.claim_id}",
        # Captured now, because the job runs on your server. The body holds the visitor's
        # IP, user agent and this request, without its Authorization, Cookie or
        # Proxy-Authorization header.
        "body": evaluation_body(claim.claim_id, user, request, claim.device_token),
        "attempts": 0,
    }

    try:
        # The job, the trial and the queued work are saved together, so every trial you
        # grant is evaluated. The claim ID is unique in the job table, so only the
        # insert that succeeds grants the trial. The job starts as soon as this block
        # ends, with no delay or batching, because the device token is short-lived.
        with transaction() as tx:
            if save_trial_job(job, tx=tx):
                grant_trial(user.id, claim.claim_id, tx=tx)
                enqueue(evaluate_trial, job, tx=tx)
    except TrialNotStarted:
        # No evaluation has run yet, so there's no outcome to report.
        return JSONResponse(
            {"status": "not_started", "message": "Your trial didn't start. Try again."},
        )

    # Reply from the trial's actual state. A repeated submission can arrive after the
    # trial has ended.
    if not trial_is_active(claim.claim_id):
        return JSONResponse({"status": "ended", "message": TRIAL_UNAVAILABLE_MESSAGE})
    return JSONResponse({"status": "started", "message": "Your trial has started."})

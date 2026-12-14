"""Background work: the evaluation behind a grant-first claim, and outcome reports."""

from typing import TypedDict

from abusezero_client import AbuseZeroError, rest_client
from your_app import (
    TRIAL_UNAVAILABLE_MESSAGE,
    alert_workspace_owner,
    end_trial,
    flag_for_review,
    notify_user,
    retry_later,
    review_claim,
)

# Set a limit that suits your queue. Work that reaches it goes to your review.
MAX_JOB_ATTEMPTS = 10


class TrialJob(TypedDict):
    claim_id: str
    user_id: str
    idempotency_key: str
    body: dict
    attempts: int


async def evaluate_trial(job: TrialJob) -> None:
    """Sends the stored evaluation, and handles what only this response can say."""
    try:
        # Every run sends the stored key and body, so a retry returns the original
        # result instead of evaluating the claim twice.
        evaluation = await rest_client.evaluate(job["body"], job["idempotency_key"])
    except AbuseZeroError as error:
        # This client always raises on failure. No one is waiting, so the job runs
        # again instead of deciding the claim locally.
        if error.retryable and job["attempts"] < MAX_JOB_ATTEMPTS:
            retry_later(evaluate_trial, job, delay=error.retry_after)
            return

        # A retry can't fix a non-retryable error and no result will arrive, so the
        # trial ends. The claim goes to your review.
        if not error.retryable:
            end_trial(job["claim_id"])
            notify_user(job["user_id"], TRIAL_UNAVAILABLE_MESSAGE, once_key=f"ended:{job['claim_id']}")
        review_claim(job, error.code or "no_response", error.request_id)
        return

    # A skipped evaluation has a status and no result, and the job already holds
    # its claim. The trial is already active, so decide in advance what a skipped
    # claim gets. This sample sends it to your review.
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        review_claim(job, f"skipped:{evaluation['reason']}")
        return

    # allow and deny: the evaluation.completed event applies the result in webhooks.py.


async def report_outcome_job(job: dict) -> bool:
    """Reports one outcome, runs again if AbuseZero can't take it yet, and says if it landed."""
    try:
        report = await rest_client.report_outcome(
            job["evaluation_id"],
            job["outcome"],
            job["reason"],
        )
    except AbuseZeroError as error:
        # A failed report never changes the trial. Keep trying before the
        # evaluation's outcome.due_at.
        if error.retryable and job["attempts"] < MAX_JOB_ATTEMPTS:
            retry_later(report_outcome_job, job, delay=error.retry_after)
        else:
            review_claim(job, error.code or "no_response", error.request_id)
        return False

    # Filled when a claim starts counting late, as a grant after a deny does.
    # Review the listed outcomes before you act on them.
    if report["conflicts"]:
        flag_for_review(job["evaluation_id"], report["conflicts"])
    return True


async def report_outcome(evaluation_id: str, outcome: str, reason: str | None = None) -> bool:
    """Runs once right away, with the client's short retries, and leaves any later retry to jobs.py."""
    return await report_outcome_job(
        {"evaluation_id": evaluation_id, "outcome": outcome, "reason": reason, "attempts": 0}
    )

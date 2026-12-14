"""Background work: the evaluation behind a grant-first claim, and outcome reports."""

from typing import TypedDict

from abusezero import AbuseZeroError

from .abusezero_client import job_client
from .your_app import (
    FREE_PLAN_UNAVAILABLE_MESSAGE,
    alert_workspace_owner,
    end_free_plan,
    flag_for_review,
    notify_user,
    retry_later,
    review_claim,
)

# Set a limit that suits your queue. Work that reaches it goes to your review.
MAX_JOB_ATTEMPTS = 10


class FreePlanJob(TypedDict):
    claim_id: str
    user_id: str
    idempotency_key: str
    input: dict
    attempts: int


def evaluate_free_plan(job: FreePlanJob) -> None:
    """Sends the stored evaluation, and handles what only this response can say."""
    try:
        # Every run sends the stored key and input, so a retry returns the original
        # result instead of evaluating the claim twice.
        evaluation = job_client.evaluate(job["input"], idempotency_key=job["idempotency_key"])
    except AbuseZeroError as error:
        # This client uses outage "throw". No one is waiting, so the job runs again
        # instead of deciding the claim locally.
        if error.retryable and job["attempts"] < MAX_JOB_ATTEMPTS:
            retry_later(evaluate_free_plan, job)
            return

        # A retry can't fix a non-retryable error and no result will arrive, so the
        # free plan ends. The claim goes to your review.
        if not error.retryable:
            end_free_plan(job["claim_id"])
            notify_user(
                job["user_id"],
                FREE_PLAN_UNAVAILABLE_MESSAGE,
                once_key=f"free-plan-ended:{job['claim_id']}",
            )
        review_claim(job, error.code, error.request_id)
        return

    # A skipped evaluation has a status and no result, and the job already holds its
    # claim. The free plan is already active, so decide in advance what a skipped
    # claim gets. This sample sends it to your review.
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        review_claim(job, f"skipped:{evaluation['reason']}")
        return

    # allow and deny: the evaluation.completed event applies the result in webhooks.py.


def report_outcome_job(job: dict) -> None:
    """Reports one outcome, and runs again if AbuseZero can't take it yet."""
    report_input = {"outcome": job["outcome"]}
    if job["reason"] is not None:
        report_input["reason"] = job["reason"]

    try:
        report = job_client.outcome(
            report_input,
            path={"id": job["evaluation_id"]},
            idempotency_key=f"outcome:{job['evaluation_id']}:{job['outcome']}",
        )
    except AbuseZeroError as error:
        # A failed report never changes the free plan. Keep trying, and send what
        # can't land to your review.
        if error.retryable and job["attempts"] < MAX_JOB_ATTEMPTS:
            retry_later(report_outcome_job, job)
        else:
            review_claim(job, error.code, error.request_id)
        return

    # Filled when a claim starts counting late, as a grant after a deny does. Review
    # the listed outcomes before you act on them.
    if report["conflicts"]:
        flag_for_review(job["evaluation_id"], report["conflicts"])


def report_outcome(evaluation_id: str, outcome: str, reason: str | None = None) -> None:
    """Runs once right away, with the client's short retries, and leaves any later retry to the job queue."""
    report_outcome_job(
        {"evaluation_id": evaluation_id, "outcome": outcome, "reason": reason, "attempts": 0}
    )

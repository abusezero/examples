"""Receives AbuseZero webhooks, and applies each grant-first result.

verify_webhook from the AbuseZero Python SDK checks the signature, the timestamp and
the body of every request before anything reads it.
"""

import logging
import os

from django.http import HttpRequest, HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from abusezero import WebhookVerificationError, verify_webhook

from .claims import BENEFIT_KEY
from .jobs import report_outcome
from .your_app import (
    FREE_PLAN_UNAVAILABLE_MESSAGE,
    end_free_plan,
    enqueue,
    event_already_handled,
    find_free_plan_job,
    mark_event_handled,
    notify_user,
)

log = logging.getLogger("abusezero")

# A retried report sends the same body with the same key, so this text never changes.
PARTLY_USED_REASON = "Part of the free plan's allowance was used before the result arrived."


# AbuseZero signs every request instead of sending a CSRF token.
@csrf_exempt
@require_POST
def receive_abusezero_webhook(request: HttpRequest) -> HttpResponse:
    try:
        # request.body holds the exact bytes AbuseZero sent, which the signature covers.
        # After a rotation, both secrets are set for 24 hours. Once you delete the
        # previous one, its place in the list is None.
        event = verify_webhook(
            payload=request.body,
            headers=dict(request.headers),
            secret=[
                os.environ["ABUSEZERO_WEBHOOK_SECRET"],
                os.environ.get("ABUSEZERO_WEBHOOK_SECRET_PREVIOUS"),
            ],
        )
    except WebhookVerificationError:
        # A missing header, an old timestamp, a signature that doesn't match or a
        # changed body. Any other error, such as a signing secret that isn't set
        # correctly, isn't caught here. It returns a 5xx, so AbuseZero retries the
        # delivery while you fix the setting.
        return HttpResponse(status=400)

    # Reply within 10 seconds and do the work afterwards. Other event types get the
    # same 2xx, because new types can be added within v1.
    enqueue(handle_abusezero_event, event)
    return HttpResponse(status=204)


def handle_abusezero_event(event: dict) -> None:
    # A test event's data is a sample, so it never reaches your records.
    if event.get("test"):
        return

    # Delivery is at least once, and a repeat carries the same event ID.
    if event_already_handled(event["id"]):
        return

    if event["type"] == "evaluation.completed":
        apply_evaluation_result(event["data"])

    # Recorded after the work, so an event that fails partway can run again.
    mark_event_handled(event["id"])


def apply_evaluation_result(evaluation: dict) -> None:
    if evaluation["benefit"] != BENEFIT_KEY:
        return

    # Find the claim by the claim_id you sent. A claim with no job went through the
    # evaluate-first route, which already acted on its result.
    job = find_free_plan_job(evaluation["claim_id"])
    if job is None:
        return

    # The endpoint receives denied evaluations only. An allow needs nothing anyway:
    # the free plan stays, and with assume_granted the claim already counts.
    if evaluation["result"] != "deny":
        return

    # Log the reason code for your team. The person sees one neutral message.
    reason = evaluation.get("reason") or {}
    log.info("Claim denied: evaluation=%s reason=%s", evaluation["id"], reason.get("code"))

    fully_taken_back = end_free_plan(job["claim_id"])

    # A denied evaluation has no outcome, so a free plan taken back in full needs no
    # report. When part of its allowance was already used, record a grant after a deny.
    if not fully_taken_back:
        report_outcome(evaluation["id"], "granted", PARTLY_USED_REASON)

    # Every step above is safe to run again if this work is retried, and the key keeps
    # the message to one, so notifying the person comes last.
    notify_user(
        job["user_id"],
        FREE_PLAN_UNAVAILABLE_MESSAGE,
        once_key=f"free-plan-ended:{job['claim_id']}",
    )

"""Receives AbuseZero webhooks, and applies each grant-first result.

Signature verification follows the steps in "Verify in other languages" in the
Receive webhooks guide, with HMAC-SHA256 from the Python standard library.
"""

import base64
import binascii
import hashlib
import hmac
import json
import logging
import os
import time

from fastapi import APIRouter, Request, Response

from jobs import report_outcome
from trial_claim import BENEFIT_KEY
from your_app import (
    TRIAL_UNAVAILABLE_MESSAGE,
    end_trial,
    enqueue,
    event_already_handled,
    find_trial_job,
    mark_event_handled,
    notify_user,
)

log = logging.getLogger("abusezero")
router = APIRouter()

WEBHOOK_SECRET = os.environ["ABUSEZERO_WEBHOOK_SECRET"]

# A retried report sends the same body with the same key, so this text never changes.
PARTLY_USED_REASON = "Part of the trial was used before the result arrived."


def webhook_key(secret: str) -> bytes:
    secret = secret.strip()
    try:
        key = (
            base64.b64decode(secret.removeprefix("whsk_"), validate=True)
            if secret.startswith("whsk_")
            else b""
        )
    except binascii.Error:
        key = b""
    if len(key) != 32:
        raise RuntimeError("Set the endpoint's complete whsk_ signing secret.")
    return key


def verify_abusezero_webhook(body: bytes, headers, secret: str, tolerance: int = 300) -> dict:
    key = webhook_key(secret)
    if tolerance < 0:
        raise RuntimeError("Set the tolerance to 0 or more seconds.")
    event_id = headers["abusezero-webhook-id"]
    timestamp = headers["abusezero-webhook-timestamp"]
    if abs(time.time() - int(timestamp)) > tolerance:
        raise ValueError("The webhook timestamp is outside the tolerance.")

    signed = f"{event_id}.{timestamp}.".encode() + body
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()

    offered = [
        value[3:]
        for value in headers["abusezero-webhook-signature"].split(" ")
        if value.startswith("v1,")
    ]
    if not any(hmac.compare_digest(expected, value) for value in offered):
        raise ValueError("The webhook signature doesn't match.")

    event = json.loads(body)
    if event.get("id") != event_id:
        raise ValueError("The webhook body doesn't match its headers.")
    return event


@router.post("/webhooks/abusezero")
async def receive_abusezero_webhook(request: Request) -> Response:
    # The signature covers the exact bytes AbuseZero sent, so read them before
    # anything parses the body.
    body = await request.body()

    try:
        event = verify_abusezero_webhook(body, request.headers, WEBHOOK_SECRET)
    except (KeyError, ValueError, TypeError):
        # A missing header, an old timestamp or a signature that doesn't match.
        # A secret that's set wrongly raises RuntimeError instead and returns a
        # 5xx, so AbuseZero retries the delivery while you fix the setting.
        return Response(status_code=400)

    # Reply within 10 seconds and do the work afterwards. Other event types get
    # the same 2xx, because new types can be added within v1.
    enqueue(handle_abusezero_event, event)
    return Response(status_code=204)


async def handle_abusezero_event(event: dict) -> None:
    # A test event's data is a sample, so it never reaches your records.
    if event.get("test"):
        return

    # Delivery is at least once, and a repeat carries the same event ID.
    if event_already_handled(event["id"]):
        return

    if event["type"] == "evaluation.completed":
        await apply_evaluation_result(event["data"])

    # Recorded after the work, so an event that fails partway can run again.
    mark_event_handled(event["id"])


async def apply_evaluation_result(evaluation: dict) -> None:
    if evaluation["benefit"] != BENEFIT_KEY:
        return

    # Find the claim by the claim_id you sent. A claim with no job went through the
    # evaluate-first route, which already acted on its result.
    job = find_trial_job(evaluation["claim_id"])
    if job is None:
        return

    if evaluation["result"] == "allow":
        # The trial stays. The benefit uses report_outcome, so report the grant.
        await report_outcome(evaluation["id"], "granted")
        return

    # Log the reason code for your team. The person sees one neutral message.
    reason = evaluation.get("reason") or {}
    log.info("Claim denied: evaluation=%s reason=%s", evaluation["id"], reason.get("code"))

    fully_taken_back = end_trial(job["claim_id"])

    # A denied evaluation has no outcome, so a trial taken back in full needs no report.
    # When part of it can't be taken back, record a grant after a deny.
    if not fully_taken_back:
        await report_outcome(evaluation["id"], "granted", PARTLY_USED_REASON)

    # Every step above is safe to run again if this work is retried, and the key
    # keeps the message to one, so notifying the person comes last.
    notify_user(
        job["user_id"],
        TRIAL_UNAVAILABLE_MESSAGE,
        once_key=f"trial-ended:{job['claim_id']}",
    )

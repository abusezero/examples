"""The free plan page and its two claim routes, one for each pattern.

Evaluate first is the recommended pattern: the free plan starts only after AbuseZero
returns allow. Grant first suits benefits you can take back in full, such as a free
plan: the free plan starts at once, and a background job evaluates the claim.
Your app ships one of the two routes.
"""

import logging
import os

from django.db import transaction
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_GET, require_POST

from abusezero import AbuseZeroError

from .abusezero_client import route_client
from .claims import evaluation_input
from .jobs import FreePlanJob, evaluate_free_plan
from .your_app import (
    FREE_PLAN_UNAVAILABLE_MESSAGE,
    FreePlanNotActivated,
    User,
    activate_free_plan,
    alert_workspace_owner,
    claim_uses_route,
    close_claim,
    current_user,
    enqueue,
    free_plan_is_active,
    open_claim_id,
    save_claim_attempt,
    save_free_plan_job,
)

log = logging.getLogger("abusezero")

RELOAD_MESSAGE = "Reload the page and try again."
NOT_EVALUATED_MESSAGE = "Free plans aren't available right now. Try again later."
TRY_AGAIN_MESSAGE = "Your free plan didn't start. Try again in a moment."
STARTED_MESSAGE = "Your free plan is active."

# A retried report sends the same body with the same key, so this text never changes.
NOT_ACTIVATED_REASON = "The free plan couldn't be activated after the claim was allowed."


def reply(message: str, status: int = 200) -> JsonResponse:
    return JsonResponse({"message": message}, status=status)


@require_GET
def start_free_plan_page(request: HttpRequest) -> HttpResponse:
    user = current_user(request)

    # Your server issues the claim ID and renders it into the page, so the browser
    # and your server use the same one. A publishable key is safe in page code.
    return render(
        request,
        "free_plan/start_free_plan.html",
        {
            "claim_id": open_claim_id(user.id),
            "publishable_key": os.environ["ABUSEZERO_PUBLISHABLE_KEY"],
        },
    )


def read_claim(request: HttpRequest, user: User, route: str) -> tuple[str, dict] | None:
    """Returns the claim ID the page posted and its evaluation input, or None.

    The claim ID comes back from the browser. Only the one issued to this user is
    accepted, in a request within the limits, on the route this claim started on.
    """
    claim_id = request.POST.get("claim_id", "")
    if claim_id != open_claim_id(user.id):
        return None
    claim_input = evaluation_input(claim_id, user, request, request.POST.get("device_token", ""))
    if claim_input is None or not claim_uses_route(claim_id, route):
        return None
    return claim_id, claim_input


@require_POST
def start_free_plan_evaluate_first(request: HttpRequest) -> JsonResponse:
    user = current_user(request)
    claim = read_claim(request, user, "evaluate_first")
    if claim is None:
        return reply(RELOAD_MESSAGE, status=409)
    claim_id, claim_input = claim

    # Store the key and input on the first attempt, and send exactly those on every
    # later attempt of this claim. The same key with a different body is refused.
    attempt = save_claim_attempt(claim_id, f"evaluate:{claim_id}", claim_input)

    try:
        evaluation = route_client.evaluate(attempt["input"], idempotency_key=attempt["idempotency_key"])
    except AbuseZeroError as error:
        # An error is never an allow, so no free plan starts on either branch. With
        # outage "deny", a rate limit is the only retryable error evaluate still raises.
        if error.retryable:
            # The claim stays open. The next attempt sends the same key and input.
            return reply(TRY_AGAIN_MESSAGE, status=503)

        # A non-retryable error. Log it for your team and close the claim, so the next
        # attempt gets a new claim ID and a new key.
        log.error("Evaluation refused: code=%s request_id=%s", error.code, error.request_id)
        close_claim(user.id)
        return reply(NOT_EVALUATED_MESSAGE)

    # A skipped evaluation has a status and no result: no allow or deny was decided.
    # This sample's fallback starts no free plan. Decide your own in advance.
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        close_claim(user.id)
        return reply(NOT_EVALUATED_MESSAGE)

    # AbuseZero couldn't be reached, and this client's "deny" setting answered. That
    # isn't a decision about the person, so it's tested before the result. The claim
    # stays open, and the next attempt gets AbuseZero's own result.
    if evaluation["source"] == "local_outage":
        log.warning("AbuseZero outage: claim=%s", claim_id)
        return reply(TRY_AGAIN_MESSAGE, status=503)

    if evaluation["result"] == "deny":
        # Log the reason code for your team. The person sees one neutral message.
        reason = evaluation.get("reason") or {}
        log.info("Claim denied: evaluation=%s reason=%s", evaluation["id"], reason.get("code"))
        return reply(FREE_PLAN_UNAVAILABLE_MESSAGE)

    try:
        activate_free_plan(user.id, claim_id)
    except FreePlanNotActivated:
        # The claim was allowed, so it already counts as granted, but the free plan
        # didn't start. Report that, so the claim stops counting and the person can
        # claim again with a new claim ID.
        try:
            route_client.outcome(
                {"outcome": "not_granted", "reason": NOT_ACTIVATED_REASON},
                path={"id": evaluation["id"]},
                idempotency_key=f"outcome:{evaluation['id']}:not_granted",
            )
        except AbuseZeroError as error:
            # The report hasn't landed, so the claim stays open. The next attempt sends
            # the same key and input, and reports again.
            log.error("Report not sent: code=%s request_id=%s", error.code, error.request_id)
            return reply(TRY_AGAIN_MESSAGE, status=503)

        close_claim(user.id)
        return reply(TRY_AGAIN_MESSAGE)

    # The benefit uses assume_granted, so the allowed claim already counts as granted.
    # There's nothing to report.
    return reply(STARTED_MESSAGE)


@require_POST
def start_free_plan_grant_first(request: HttpRequest) -> JsonResponse:
    user = current_user(request)
    claim = read_claim(request, user, "grant_first")
    if claim is None:
        return reply(RELOAD_MESSAGE, status=409)
    claim_id, claim_input = claim

    job: FreePlanJob = {
        "claim_id": claim_id,
        "user_id": user.id,
        # Stored with the job, so every run sends the same key.
        "idempotency_key": f"evaluate:{claim_id}",
        # Built now, because the job runs on your server. The input holds the visitor's
        # IP address, user agent and this request, without its credential headers.
        "input": claim_input,
        "attempts": 0,
    }

    try:
        # The job and the free plan commit together, so every free plan you grant is
        # evaluated. The claim ID is unique in the job table, so only the insert that
        # succeeds activates the free plan. The job starts as soon as the transaction
        # commits, with no delay or batching, because the device token is short-lived.
        with transaction.atomic():
            if save_free_plan_job(job):
                activate_free_plan(user.id, claim_id)
                transaction.on_commit(lambda: enqueue(evaluate_free_plan, job))
    except FreePlanNotActivated:
        # No evaluation has run yet, so there's no outcome to report.
        return reply(TRY_AGAIN_MESSAGE)

    # Reply from the free plan's actual state. A repeated submission can arrive after
    # the free plan has ended.
    if not free_plan_is_active(claim_id):
        return reply(FREE_PLAN_UNAVAILABLE_MESSAGE)
    return reply(STARTED_MESSAGE)

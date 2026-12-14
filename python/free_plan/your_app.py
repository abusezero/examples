"""Stand-ins for your own code: sessions, models, job queue, messaging and secret store.

Everything here is in memory, so the views stay short. Nothing in this file calls
the API. Replace each part with your own. NOTES.md lists what to use instead.
"""

import logging
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass

from django.http import HttpRequest

log = logging.getLogger("your_app")

# Your own wording. One neutral message for every denied claim.
FREE_PLAN_UNAVAILABLE_MESSAGE = "This free plan isn't available for your account."

Handler = Callable[[dict], None]


# Your own user record.
@dataclass
class User:
    id: str
    email: str
    email_verified: bool


# Your own session lookup, such as the user Django's authentication attaches to the request.
def current_user(request: HttpRequest) -> User:
    return User(id="user_4821", email="jordan@example.com", email_verified=True)


# Your own proxy setup. Return the address your trusted proxy chain reports, never a
# header the visitor could set. This stand-in reads what your own middleware recorded.
def client_ip(request: HttpRequest) -> str | None:
    return getattr(request, "client_ip", None)


_open_claims: dict[str, str] = {}
_claim_attempts: dict[str, dict] = {}
_claim_routes: dict[str, str] = {}


# Your own free plan request records. One claim ID per award, and the same one for
# every attempt at that award.
def open_claim_id(user_id: str) -> str:
    if user_id not in _open_claims:
        _open_claims[user_id] = f"free_plan_{uuid.uuid4().hex}"
    return _open_claims[user_id]


# Your own free plan request records. The next attempt gets a new claim ID.
def close_claim(user_id: str) -> None:
    claim_id = _open_claims.pop(user_id, None)
    _claim_attempts.pop(claim_id, None)
    _claim_routes.pop(claim_id, None)


# Your own free plan request records. Records the route a claim used first,
# evaluate_first or grant_first, and says whether this is that route. Your app ships
# one route, so it doesn't need this.
def claim_uses_route(claim_id: str, route: str) -> bool:
    return _claim_routes.setdefault(claim_id, route) == route


# Your own storage. Keeps the first key and input saved for a claim, and returns them.
def save_claim_attempt(claim_id: str, idempotency_key: str, evaluation_input: dict) -> dict:
    return _claim_attempts.setdefault(
        claim_id,
        {"idempotency_key": idempotency_key, "input": evaluation_input},
    )


# Your own plan code raises this when the free plan can't be activated.
class FreePlanNotActivated(Exception):
    pass


_free_plans: dict[str, dict] = {}


# Your own plan code. Activates the free plan and its free allowance, inside the
# caller's transaction when there is one. Safe to run twice for one claim.
def activate_free_plan(user_id: str, claim_id: str) -> None:
    _free_plans.setdefault(claim_id, {"user_id": user_id, "active": True, "allowance_used": False})


# Your own plan code. Ends the free plan and says whether it was taken back in full,
# which is when none of its allowance was used. Safe to run twice for one claim.
def end_free_plan(claim_id: str) -> bool:
    plan = _free_plans[claim_id]
    plan["active"] = False
    return not plan["allowance_used"]


# Your own plan code. Says whether the free plan is active now.
def free_plan_is_active(claim_id: str) -> bool:
    return claim_id in _free_plans and _free_plans[claim_id]["active"]


_free_plan_jobs: dict[str, dict] = {}


# Your own model, saved in the same transaction as the free plan. The claim ID is a
# unique key, so this returns True only for the insert that succeeds.
def save_free_plan_job(job: dict) -> bool:
    if job["claim_id"] in _free_plan_jobs:
        return False
    _free_plan_jobs[job["claim_id"]] = job
    return True


# Your own lookup of the job you saved when you activated the free plan.
def find_free_plan_job(claim_id: str) -> dict | None:
    return _free_plan_jobs.get(claim_id)


# Your own job queue. Starts the job as soon as a worker is free.
def enqueue(handler: Handler, payload: dict) -> None:
    threading.Thread(target=handler, args=(payload,), daemon=True).start()


# Your own job queue. Runs the same job again after a delay.
def retry_later(handler: Handler, job: dict, delay: float = 30.0) -> None:
    job["attempts"] += 1
    timer = threading.Timer(delay, handler, args=(job,))
    timer.daemon = True
    timer.start()


# Your own review process, for claims that need a person.
def review_claim(job: dict, reason: str, request_id: str | None = None) -> None:
    log.warning(
        "Needs review: claim=%s evaluation=%s reason=%s request_id=%s",
        job.get("claim_id"),
        job.get("evaluation_id"),
        reason,
        request_id,
    )


# Your own review process, for outcomes listed in conflicts.
def flag_for_review(evaluation_id: str, conflicts: list[str]) -> None:
    log.warning("Outcomes to review: evaluation=%s conflicts=%s", evaluation_id, conflicts)


# Your own alerting.
def alert_workspace_owner(reason: str) -> None:
    log.error("Evaluation skipped: reason=%s", reason)


_sent_messages: set[str] = set()


# Your own messaging, such as an email or an in-app notice. Sends once for each key.
def notify_user(user_id: str, message: str, once_key: str) -> None:
    if once_key in _sent_messages:
        return
    _sent_messages.add(once_key)
    log.info("Message for user=%s: %s", user_id, message)


_handled_events: set[str] = set()


# Your own storage for the event IDs you've finished.
def event_already_handled(event_id: str) -> bool:
    return event_id in _handled_events


# Your own storage for the event IDs you've finished.
def mark_event_handled(event_id: str) -> None:
    _handled_events.add(event_id)


_settings: dict[str, str] = {}


# Your own secret store: the place your server reads its settings from. Never log
# or print the value.
def save_secret(name: str, value: str) -> None:
    _settings[name] = value

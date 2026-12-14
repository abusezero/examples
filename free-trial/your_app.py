"""Stand-ins for your own code: sessions, database, job queue and trial records.

Everything here is in memory, so the routes stay short. Nothing in this file calls
AbuseZero. Replace each part with your own. NOTES.md lists what to use instead.
"""

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable, Coroutine, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field

from fastapi import Request

log = logging.getLogger("your_app")

# Your own wording. One neutral message for every denied claim.
TRIAL_UNAVAILABLE_MESSAGE = "This trial isn't available for your account."

Handler = Callable[[dict], Awaitable[object]]


# Your own user record.
@dataclass
class User:
    id: str
    email: str
    email_verified: bool


# Your own session lookup.
def current_user(request: Request) -> User:
    return User(id="user_4821", email="jordan@example.com", email_verified=True)


# Your own proxy setup. Return the address your trusted proxy chain reports,
# never a header the visitor could set.
def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


_open_claims: dict[str, str] = {}
_claim_attempts: dict[str, dict] = {}
_claim_routes: dict[str, str] = {}


# Your own trial request records. One claim ID per award, and the same one for
# every attempt at that award.
def open_claim_id(user_id: str) -> str:
    if user_id not in _open_claims:
        _open_claims[user_id] = f"trial_{uuid.uuid4().hex}"
    return _open_claims[user_id]


# Your own trial request records. The next attempt gets a new claim ID.
def close_claim(user_id: str) -> None:
    claim_id = _open_claims.pop(user_id, None)
    _claim_attempts.pop(claim_id, None)
    _claim_routes.pop(claim_id, None)


# Your own trial request records. Records the route a claim used first, and says
# whether this is that route. Your app ships one route, so it doesn't need this.
def claim_uses_route(claim_id: str, route: str) -> bool:
    return _claim_routes.setdefault(claim_id, route) == route


# Your own storage. Keeps the first key and body saved for a claim, and returns them.
def save_claim_attempt(claim_id: str, idempotency_key: str, body: dict) -> dict:
    return _claim_attempts.setdefault(
        claim_id,
        {"idempotency_key": idempotency_key, "body": body},
    )


# Your own database transaction: the writes and the jobs commit together, or not at all.
@dataclass
class Transaction:
    jobs: list[tuple[Handler, dict]] = field(default_factory=list)
    undo: list[Callable[[], object]] = field(default_factory=list)


# Your own database transaction. Queued jobs start once the block ends, and a
# block that fails undoes its writes.
@contextmanager
def transaction() -> Iterator[Transaction]:
    tx = Transaction()
    try:
        yield tx
    except Exception:
        for undo in tx.undo:
            undo()
        raise
    for handler, payload in tx.jobs:
        _start(handler(payload))


# Your own trial code raises this when a trial can't start, such as on a failed card check.
class TrialNotStarted(Exception):
    pass


_trials: dict[str, dict] = {}


# Your own trial code. Safe to run twice for one claim.
def grant_trial(user_id: str, claim_id: str, tx: Transaction | None = None) -> None:
    _trials.setdefault(claim_id, {"user_id": user_id, "active": True, "used": False})


# Your own trial code. Ends the trial and says whether it was taken back in full.
# Safe to run twice for one claim.
def end_trial(claim_id: str) -> bool:
    trial = _trials[claim_id]
    trial["active"] = False
    return not trial["used"]


# Your own trial code. Says whether the trial is running now.
def trial_is_active(claim_id: str) -> bool:
    return claim_id in _trials and _trials[claim_id]["active"]


_trial_jobs: dict[str, dict] = {}


# Your own job storage, written in the same transaction as the grant. The claim ID
# is a unique key, so this returns True only for the insert that succeeds.
def save_trial_job(job: dict, tx: Transaction) -> bool:
    claim_id = job["claim_id"]
    if claim_id in _trial_jobs:
        return False
    _trial_jobs[claim_id] = job
    tx.undo.append(lambda: _trial_jobs.pop(claim_id, None))
    return True


# Your own lookup of the job you stored when you granted the trial.
def find_trial_job(claim_id: str) -> dict | None:
    return _trial_jobs.get(claim_id)


_running: set[asyncio.Task] = set()


# Your own workers. Keeps a reference to each task until it finishes.
def _start(work: Coroutine) -> None:
    task = asyncio.create_task(work)
    _running.add(task)
    task.add_done_callback(_running.discard)


# Your own job queue. Starts the job as soon as a worker is free.
def enqueue(handler: Handler, payload: dict, tx: Transaction | None = None) -> None:
    if tx is not None:
        tx.jobs.append((handler, payload))
    else:
        _start(handler(payload))


# Your own job queue. Runs the same job again after a delay.
def retry_later(handler: Handler, job: dict, delay: float | None = None) -> None:
    job["attempts"] += 1

    async def run_after_delay() -> None:
        await asyncio.sleep(delay if delay is not None else 30.0)
        await handler(job)

    _start(run_after_delay())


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

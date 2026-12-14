"""A small client for the AbuseZero REST API, written with httpx and no SDK.

Any language can do what this file does: send a bearer credential, put an
Idempotency-Key on every write, retry with that same key, and read one error
envelope.
"""

import asyncio
import logging
import os

import httpx

log = logging.getLogger("abusezero")

API_BASE_URL = "https://api.abusezero.com"

# Attempts for one call, counting the first.
MAX_ATTEMPTS = 3

# A person may be waiting on this call, so it never sleeps longer than this.
# A longer Retry-After ends the call with a retryable error, and the caller
# decides when to try again.
MAX_WAIT_SECONDS = 5.0


class AbuseZeroError(Exception):
    """A failed call. Status and code are None when no response arrived."""

    def __init__(
        self,
        message: str,
        *,
        retryable: bool,
        status: int | None = None,
        error_type: str | None = None,
        code: str | None = None,
        field: str | None = None,
        request_id: str | None = None,
        retry_after: float | None = None,
    ) -> None:
        super().__init__(message)
        self.retryable = retryable
        self.status = status
        self.error_type = error_type
        self.code = code
        self.field = field
        self.request_id = request_id
        self.retry_after = retry_after


def parse_error(response: httpx.Response) -> AbuseZeroError:
    """Reads the error envelope that every AbuseZero REST API error uses."""
    try:
        envelope = response.json()
    except ValueError:
        # A response that isn't JSON has no error envelope.
        envelope = {}

    error = envelope.get("error") or {}
    retry_after = response.headers.get("Retry-After", "")

    return AbuseZeroError(
        error.get("message", "AbuseZero returned an error."),
        # Retry 429 and 5xx responses, and any error marked retryable.
        retryable=(
            response.status_code == 429
            or response.status_code >= 500
            or error.get("retryable") is True
        ),
        status=response.status_code,
        error_type=error.get("type"),
        code=error.get("code"),
        field=error.get("field"),
        request_id=response.headers.get("X-Request-ID") or envelope.get("request_id"),
        retry_after=float(retry_after) if retry_after.isdigit() else None,
    )


class AbuseZeroClient:
    def __init__(self, secret_key: str) -> None:
        self._http = httpx.AsyncClient(
            base_url=API_BASE_URL,
            headers={"Authorization": f"Bearer {secret_key}"},
            # A call that times out is safe to retry with the same key.
            timeout=10.0,
        )

    async def post(self, path: str, body: dict, idempotency_key: str) -> dict:
        """Sends one write, and retries it with the same key and body."""
        attempt = 1
        while True:
            try:
                return await self._send(path, body, idempotency_key)
            except AbuseZeroError as error:
                # Keep the X-Request-ID of every failed response. Support asks for it.
                log.warning(
                    "AbuseZero call failed: path=%s status=%s code=%s retryable=%s request_id=%s",
                    path,
                    error.status,
                    error.code,
                    error.retryable,
                    error.request_id,
                )
                # Wait as long as Retry-After asks. Without it, back off a little more each time.
                wait = error.retry_after if error.retry_after is not None else 0.5 * attempt
                if not error.retryable or attempt >= MAX_ATTEMPTS or wait > MAX_WAIT_SECONDS:
                    raise
                await asyncio.sleep(wait)
                attempt += 1

    async def _send(self, path: str, body: dict, idempotency_key: str) -> dict:
        try:
            response = await self._http.post(
                path,
                json=body,
                headers={"Idempotency-Key": idempotency_key},
            )
        except httpx.TransportError as cause:
            # No response arrived, so the write may or may not have happened.
            # The same key makes the retry safe either way.
            raise AbuseZeroError("AbuseZero couldn't be reached.", retryable=True) from cause

        if response.is_success:
            try:
                return response.json()
            except ValueError as cause:
                # A 2xx without JSON says nothing about the result. The same key makes
                # the retry safe.
                raise AbuseZeroError(
                    "AbuseZero returned a response that couldn't be read.",
                    retryable=True,
                    status=response.status_code,
                    request_id=response.headers.get("X-Request-ID"),
                ) from cause
        raise parse_error(response)

    async def evaluate(self, body: dict, idempotency_key: str) -> dict:
        """POST /v1/evaluations. Returns the evaluation, or a skipped evaluation."""
        return await self.post("/v1/evaluations", body, idempotency_key)

    async def report_outcome(
        self,
        evaluation_id: str,
        outcome: str,
        reason: str | None = None,
    ) -> dict:
        """POST /v1/evaluations/{id}/outcome. Reporting the same outcome again changes nothing."""
        body = {"outcome": outcome}
        if reason is not None:
            body["reason"] = reason
        return await self.post(
            f"/v1/evaluations/{evaluation_id}/outcome",
            body,
            f"outcome:{evaluation_id}:{outcome}",
        )

    async def aclose(self) -> None:
        await self._http.aclose()


# One client, reused for every call. The secret key stays on your server.
rest_client = AbuseZeroClient(os.environ["ABUSEZERO_SECRET_KEY"])

"""The claim both routes receive, and the evaluation body both routes send."""

from fastapi import Request
from pydantic import BaseModel, Field

from your_app import User, client_ip

BENEFIT_KEY = "pro_trial"

# AbuseZero doesn't need these three headers, so they're left out of the request object.
CREDENTIAL_HEADERS = {"authorization", "cookie", "proxy-authorization"}

# The limits of the evaluation's request object.
MAX_REQUEST_URL = 4096
MAX_HEADERS = 64
MAX_HEADER_NAME = 128
MAX_HEADER_VALUE = 8192
MAX_HEADERS_TOTAL = 32768


class TrialClaim(BaseModel):
    """What the page posts. The limits are the ones the evaluation fields accept."""

    claim_id: str = Field(min_length=1, max_length=128)
    device_token: str = Field(min_length=1, max_length=4096)


def incoming_request(request: Request) -> dict:
    """Returns the request object for the evaluation.

    A request over the limits is refused before anything is granted.
    """
    return {
        "method": request.method,
        "url": str(request.url),
        "headers": {
            name: value
            for name, value in request.headers.items()
            if name.lower() not in CREDENTIAL_HEADERS
        },
    }


def request_within_limits(request: Request) -> bool:
    headers = incoming_request(request)["headers"]
    return (
        len(str(request.url)) <= MAX_REQUEST_URL
        and len(headers) <= MAX_HEADERS
        and all(len(name) <= MAX_HEADER_NAME for name in headers)
        and all(len(value) <= MAX_HEADER_VALUE for value in headers.values())
        and sum(len(name) + len(value) for name, value in headers.items()) <= MAX_HEADERS_TOTAL
    )


def evaluation_body(
    claim_id: str,
    user: User,
    request: Request,
    device_token: str,
) -> dict:
    """Builds the POST /v1/evaluations body from the request that carries the claim.

    Both patterns send this same body. It's built while the claim's own request
    is in hand, so a background job can send it later with the visitor's details
    instead of your server's.
    """
    context = {
        "ip": client_ip(request),
        # context.user_agent accepts up to 512 characters.
        "user_agent": request.headers.get("user-agent", "")[:512],
    }
    return {
        "benefit": BENEFIT_KEY,
        "claim_id": claim_id,
        "subject": {
            "external_id": user.id,
            "email": user.email,
            # True only when your app has verified the address.
            "email_verified": user.email_verified,
        },
        # A value you don't have is left out. The evaluation still runs.
        "context": {name: value for name, value in context.items() if value},
        # The device token the page sent, unchanged: the one the AbuseZero browser SDK
        # returned, whatever its status, or unavailable:not_loaded when the script
        # didn't load on the page.
        "identifiers": {"device_token": device_token},
        "request": incoming_request(request),
    }

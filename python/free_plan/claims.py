"""The evaluation input both routes send."""

from django.http import HttpRequest

from abusezero import incoming_request

from .your_app import User, client_ip

BENEFIT_KEY = "free_plan"

# The limits of the evaluation's fields.
MAX_DEVICE_TOKEN = 4096
MAX_REQUEST_URL = 4096
MAX_HEADERS = 64
MAX_HEADER_VALUE = 8192
MAX_HEADERS_TOTAL = 32768


def evaluation_input(
    claim_id: str,
    user: User,
    request: HttpRequest,
    device_token: str,
) -> dict | None:
    """Builds the evaluation input from the request that carries the claim.

    Both patterns send this same input. It's built while the claim's own request is
    in hand, so a background job can send it later with the visitor's details
    instead of your server's. Returns None for a request over the limits, which is
    refused before anything is granted or evaluated.
    """
    url = request.build_absolute_uri()
    if not 0 < len(device_token) <= MAX_DEVICE_TOKEN or len(url) > MAX_REQUEST_URL:
        return None

    # The method, full URL and headers of this request. incoming_request leaves out
    # credential headers, such as Authorization and Cookie.
    incoming = incoming_request(request.method, url, dict(request.headers))
    headers = incoming["headers"]
    if (
        len(headers) > MAX_HEADERS
        or any(len(value) > MAX_HEADER_VALUE for value in headers.values())
        or sum(len(name) + len(value) for name, value in headers.items()) > MAX_HEADERS_TOTAL
    ):
        return None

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
        # The device token the page posted, unchanged: the one the AbuseZero browser
        # SDK returned, whatever its status, or unavailable:not_loaded when the script
        # didn't load on the page.
        "identifiers": {"device_token": device_token},
        "request": incoming,
    }

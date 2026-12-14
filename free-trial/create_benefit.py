"""Creates the benefit both routes evaluate, with POST /v1/benefits.

Do this once for each workspace. This call needs a key with the
operations:configuration scope. The routes and jobs need only operations:general.
"""

import asyncio

from abusezero_client import rest_client
from trial_claim import BENEFIT_KEY

BENEFIT = {
    "name": "Pro trial",
    "key": BENEFIT_KEY,
    "policy_key": "balanced",
    "protection_mode": "protect",
    "config": {
        "eligibility": {"kind": "once"},
        # Starting a trial can still fail after an allow, so each allowed claim
        # waits for a report from your code.
        "outcome_tracking": "report_outcome",
        # A claim with no report by its due_at keeps counting.
        "missing_outcome_behavior": "hold_eligibility",
    },
}


async def main() -> None:
    benefit = await rest_client.post("/v1/benefits", BENEFIT, "create-benefit-pro-trial")
    print(f"Created benefit {benefit['id']}, revision {benefit['revision']}.")
    await rest_client.aclose()


if __name__ == "__main__":
    asyncio.run(main())

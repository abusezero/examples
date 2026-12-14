"""Creates the free_plan benefit and the webhook endpoint for grant-first claims.

A workspace needs it once. Both calls need a key with the operations:configuration
scope. The views and jobs need only operations:general.
"""

from django.core.management.base import BaseCommand, CommandError

from abusezero import AbuseZeroError

from free_plan.abusezero_client import job_client
from free_plan.claims import BENEFIT_KEY
from free_plan.your_app import save_secret

BENEFIT = {
    "name": "Free plan",
    "key": BENEFIT_KEY,
    "policy_key": "balanced",
    "protection_mode": "protect",
    "config": {
        # One free plan per user, ever.
        "eligibility": {"kind": "once"},
        # Activating a free plan is a write in your own database, so an allowed claim
        # counts as granted at once. Your code reports only the exceptions.
        "outcome_tracking": "assume_granted",
    },
}


class Command(BaseCommand):
    help = "Creates the free_plan benefit and its webhook endpoint."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "url",
            help="The public HTTPS address of webhooks.py, exactly as your server answers it.",
        )

    def handle(self, *args, **options) -> None:
        # A fixed key, so running the command again returns the same benefit.
        benefit = job_client.create_benefit(BENEFIT, idempotency_key="create-benefit-free-plan")

        try:
            endpoint = job_client.create_webhook_endpoint(
                {
                    "url": options["url"],
                    "events": ["evaluation.completed"],
                    # Only this benefit, and only its denied evaluations: an allowed
                    # grant-first claim needs nothing from the webhook.
                    "benefit_ids": [benefit["id"]],
                    "denied_only": True,
                },
                idempotency_key="create-webhook-endpoint-free-plan",
            )
        except AbuseZeroError as error:
            # The signing secret is shown once, so the same key can't add the endpoint
            # again. Delete the endpoint, change the key above and run this again.
            if error.code == "SECRET_ALREADY_SHOWN":
                raise CommandError("This endpoint was already added, and its signing secret isn't shown again.") from error
            raise

        # The response that adds the endpoint is the only one that carries its signing
        # secret. Store it now, where webhooks.py reads it. Reading it again later needs
        # operations:management.
        save_secret("ABUSEZERO_WEBHOOK_SECRET", endpoint["secret"])
        self.stdout.write(f"Created benefit {benefit['id']} and webhook endpoint {endpoint['id']}.")

<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Python sample

AbuseZero is an abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

This sample protects a free plan, one benefit with the key `free_plan`. It uses Django and the [AbuseZero Python SDK](https://docs.abusezero.com/docs/tools/python-sdk?utm_source=github&utm_medium=readme) 0.2.0.

A free plan comes with a free allowance, and every extra account someone creates gets that allowance again. Each claim of the free plan is evaluated, so one person can't multiply it.

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## What this sample shows

- The AbuseZero Python SDK in a Django app: two clients, one for each [`outage` behavior](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#choose-your-outage-behavior-step), created once per worker process.
- The standalone browser script of the [AbuseZero browser SDK](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#standalone-browser-script) on a Django template, with one claim ID per award, shared by the browser and your server.
- Consent on the page: the script loads only when your consent tool allows it, the page sends `unavailable:not_loaded` when the script didn't load, a `consent` callback covers each claim, and `forgetBrowser()` runs when a visitor withdraws consent.
- Every result handled: skipped, a local outage, a retryable error, a non-retryable error, `deny` and `allow`.
- A benefit that uses `assume_granted`: an allowed claim counts as granted at once, and the code reports only the exceptions. It reports `not_granted` when the free plan can't be activated after an `allow`, and records a grant after a deny when part of the allowance was already used.
- Webhook signatures checked with the SDK's `verify_webhook`, with room for a second secret during a rotation.
- Acting on `evaluation.completed`, skipping test events and skipping duplicates by event ID.
- A management command that creates the benefit and its webhook endpoint, and stores the signing secret that's returned once.

Evaluating first is the recommended pattern. Granting first suits benefits you can take back in full, such as a free plan, so this sample shows both on one benefit.

## The two patterns

| Pattern | View | When the free plan starts | What happens on a `deny` |
|---|---|---|---|
| Evaluate first | `start_free_plan_evaluate_first` in `free_plan/views.py` | After AbuseZero returns `allow`. | The free plan never starts. The person sees one neutral message. |
| Grant first | `start_free_plan_grant_first` in `free_plan/views.py` | At once, in the request that receives the claim. | `free_plan/webhooks.py` ends the free plan and sends the person one neutral message. If part of the allowance was used, it records a grant after a deny. |

## Files

| File | What it does |
|---|---|
| `free_plan/urls.py` | The page, the two claim routes and the webhook route. |
| `free_plan/views.py` | Renders the page with its claim ID, and holds the evaluate-first and grant-first views. |
| `free_plan/templates/free_plan/start_free_plan.html` | The page. Loads the standalone browser script when your consent tool allows it, calls `observe()` and posts the claim with the device token. |
| `free_plan/abusezero_client.py` | The two AbuseZero Python SDK clients, `route_client` and `job_client`, one for each `outage` behavior. |
| `free_plan/claims.py` | The evaluation input both routes send. |
| `free_plan/jobs.py` | The background evaluation for grant-first claims, and outcome reports with their retries. |
| `free_plan/webhooks.py` | Checks webhook signatures and applies `evaluation.completed` to grant-first claims. |
| `free_plan/management/commands/set_up_abusezero.py` | Creates the `free_plan` benefit and its webhook endpoint, and stores the signing secret. |
| `free_plan/your_app.py` | In-memory stand-ins for your own sessions, models, job queue, messaging and secret store. |
| `requirements.txt` | The Python dependencies. |

[GUIDE.md](GUIDE.md) walks through both routes in the order the code runs. [NOTES.md](NOTES.md) covers what to replace, why the code works this way and the edge cases.

## Related guides

- [AbuseZero Python SDK](https://docs.abusezero.com/docs/tools/python-sdk?utm_source=github&utm_medium=readme)
- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme)
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme)
- [Act on results from a webhook](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#act-on-results-from-a-webhook)
- [Receive webhooks](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme)
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

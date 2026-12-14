<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Free trial sample

AbuseZero is an abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

This sample protects a Pro trial, one benefit with the key `pro_trial`. It uses Python and FastAPI, and calls the [AbuseZero REST API](https://docs.abusezero.com/docs/api-reference?utm_source=github&utm_medium=readme) directly with `httpx` and no SDK, so the same calls work from any language. If your server runs Python, the [`python`](../python/) sample uses the [AbuseZero Python SDK](https://docs.abusezero.com/docs/tools/python-sdk?utm_source=github&utm_medium=readme) instead.

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## What this sample shows

- A REST client with no SDK: a bearer credential, an `Idempotency-Key` on every write, retries that reuse the key and honor `Retry-After`, the error envelope and a logged `X-Request-ID`.
- The standalone browser script of the [AbuseZero browser SDK](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#standalone-browser-script) on a plain HTML page, with one claim ID per award, shared by the browser and your server.
- Consent on the page: the script loads only when your consent tool allows it, the page sends `unavailable:not_loaded` when it doesn't, a `consent` callback covers each claim, and `forgetBrowser()` runs when a visitor withdraws consent.
- Every result handled: skipped, retryable error, non-retryable error, `deny` and `allow`.
- A benefit that uses `report_outcome`: reporting `granted`, reporting `not_granted` when a trial can't start after an `allow`, and recording a grant after a deny.
- Webhook signatures verified without an SDK, including the `whsk_` signing secret.
- Acting on `evaluation.completed`, skipping test events and skipping duplicates by event ID.

Evaluating first is the recommended pattern. Granting first suits benefits you can take back in full, such as a trial, so this sample shows both on one benefit.

## The two patterns

| Pattern | Route file | When the trial starts | What happens on a `deny` |
|---|---|---|---|
| Evaluate first | `routes/evaluate_first.py` | After AbuseZero returns `allow`. | The trial never starts. The person sees one neutral message. |
| Grant first | `routes/grant_first.py` | At once, in the request that receives the claim. | `webhooks.py` ends the trial and sends the person one neutral message. If part of the trial was used and can't be taken back, it records a grant after a deny. |

## Files

| File | What it does |
|---|---|
| `main.py` | Wires up the app and renders the page with its claim ID. |
| `templates/start_trial.html` | The page. Loads the standalone browser script when your consent tool allows it, calls `observe()` and posts the claim with the device token. |
| `abusezero_client.py` | The REST client: `POST /v1/evaluations`, `POST /v1/evaluations/{id}/outcome`, retries and the error envelope. |
| `create_benefit.py` | Creates the `pro_trial` benefit with `POST /v1/benefits`. |
| `trial_claim.py` | The claim both routes receive, and the evaluation body both routes send. |
| `routes/evaluate_first.py` | The evaluate-first route. |
| `routes/grant_first.py` | The grant-first route. |
| `jobs.py` | The background evaluation for grant-first claims, and outcome reports with their retries. |
| `webhooks.py` | Verifies webhook signatures and applies `evaluation.completed` to grant-first claims. |
| `your_app.py` | In-memory stand-ins for your own sessions, database, job queue and trial records. |
| `requirements.txt` | The pinned Python dependencies. |

[GUIDE.md](GUIDE.md) walks through both routes in the order the code runs. [NOTES.md](NOTES.md) covers what to replace, why the code works this way and the edge cases.

## Related guides

- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme)
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme)
- [Act on results from a webhook](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#act-on-results-from-a-webhook)
- [Receive webhooks](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme)
- [Verify in other languages](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#verify-in-other-languages)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme)
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Go API credits sample

AbuseZero is an abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

This sample protects the introductory API credits of a product people use through its API, one benefit with the key `api_credits`. It uses Go's `net/http` and `html/template`, the AbuseZero Go SDK (`github.com/abusezero/abusezero-go`) and the standalone browser script of the AbuseZero browser SDK. Besides the SDK, it uses only the Go standard library.

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## What this sample shows

- **Both patterns on one benefit.** One route evaluates the claim before adding credits. The other adds credits at once, evaluates the claim in a background job and applies the result from a webhook.
- **Every result.** Each path handles an allow, a deny, a skipped evaluation, a local outage and an error, retryable or not.
- **Choosing an `Outage` behavior.** The evaluate-first route's client uses `"deny"`. The job's client uses `"throw"`.
- **A stable claim ID and its keys.** The server issues one claim ID per award. The evaluation's idempotency key is `evaluate:<claim id>`, and each outcome report's is `outcome:<evaluation id>:<outcome>`.
- **What goes with each evaluation.** The user, the visitor's IP address and user agent, the device token and the incoming request.
- **Results from a webhook.** The grant-first route's allow and deny arrive in the `evaluation.completed` event. The receiver verifies each request with `VerifyWebhook` and skips duplicate deliveries.
- **Setup in code.** `cmd/setup` creates the benefit and the webhook endpoint, and stores the endpoint's signing secret, which is returned once.
- **Consent.** The page loads the browser script only when your consent tool allows it, sends `unavailable:not_loaded` when the script didn't load, and calls `forgetBrowser()` when a visitor withdraws consent.
- **A neutral message on a deny.** The person sees one message. Act on `result`. `reason.code` is for your team.

Evaluating first is the recommended pattern, and the one the [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step) guide recommends for API credits, because they can be used up at once. The grant-first route is here so you can compare the two.

## The two patterns

| Pattern | Route file | When credits are added | What happens on a deny |
|---|---|---|---|
| Evaluate first | `evaluate_first.go` | After AbuseZero returns `allow` | Nothing is added. The person sees one neutral message. |
| Grant first | `grant_first.go` | At once, saved together with the job that evaluates the claim | The webhook removes the unused credits and tells the person with one neutral message. If some were already spent, it records a grant after a deny, with a reason. |

## Files

| File | What it does |
|---|---|
| `main.go` | Creates the two clients, renders the page with its claim ID and serves the routes. Closes the clients at shutdown. |
| `abusezero.go` | The two AbuseZero Go SDK clients, `newRouteClient` and `newJobClient`, one for each `Outage` behavior. Helpers for errors, denied claims and outcome reports. |
| `claim.go` | Reads the posted claim, and builds the evaluation input both routes send. |
| `evaluate_first.go` | Evaluates the claim, then adds credits on `allow`. |
| `grant_first.go` | Adds credits at once and starts the job. |
| `jobs.go` | Evaluates the claim for the grant-first route. Handles errors and skipped evaluations. |
| `webhooks.go` | Verifies each webhook with `VerifyWebhook`, skips duplicates and applies `allow` and `deny` to grant-first claims. |
| `your_app.go` | In-memory stand-ins for your own sessions, claims, credit ledger, transactions, job queue, review, alerting and notices. |
| `templates/claim_credits.html` | The page. Loads the standalone browser script when your consent tool allows it, and posts the claim with the device token. |
| `cmd/setup/main.go` | Creates the `api_credits` benefit and its webhook endpoint, and stores the signing secret. |
| `go.mod` | The module and its one requirement, the AbuseZero Go SDK v0.3.0. |

[GUIDE.md](GUIDE.md) walks through the code in the order it runs. [NOTES.md](NOTES.md) covers what to replace, why the code works this way and the edge cases.

## Related guides

- [AbuseZero Go SDK](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme)
- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme)
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme)
- [Receive webhooks](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme)
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

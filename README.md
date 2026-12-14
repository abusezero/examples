<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/abusezero-lockup-dark.svg"><img src="assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Sample apps

Abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

[Docs](https://docs.abusezero.com/docs?utm_source=github&utm_medium=readme) · [Quickstart](https://docs.abusezero.com/docs/quickstart?utm_source=github&utm_medium=readme) · [API reference](https://docs.abusezero.com/docs/api-reference?utm_source=github&utm_medium=readme)

One API returns allow or deny, using rules you control in AbuseZero. This repo shows that integration from end to end, in seven small apps and five recipes. Each app protects one benefit and puts the whole flow in one place: where the call sits in a real sign-up, trial or checkout, what your code does on each result, and how the outcome is recorded.

A benefit is what you protect. A claim is one person's request for it. An evaluation returns `allow` or `deny`. An outcome records whether the person received it. See the [Glossary](https://docs.abusezero.com/docs/glossary?utm_source=github&utm_medium=readme).

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## How it works

Your app sends a claim. AbuseZero returns `allow` or `deny`. On `allow`, your app grants the benefit. On `deny`, it shows one neutral message. [How it works](https://docs.abusezero.com/docs/how-it-works?utm_source=github&utm_medium=readme) has the details.

## Find your sample

Each sample protects one benefit in two ways, side by side, so you can compare them and copy the one you want. Evaluating first is the recommended default. [Choosing a pattern](CHOOSING-A-PATTERN.md) compares it with granting first. Start with the sample closest to your benefit, or the one in your language.

### By benefit

| Benefit | Sample | Built with | Outcome tracking |
|---|---|---|---|
| Sign-up credits (`signup_credits`) | [`free-credits`](free-credits/) | Next.js, the AbuseZero Node.js SDK and browser SDK | `assume_granted` |
| A Pro trial (`pro_trial`) | [`free-trial`](free-trial/) | Python, FastAPI and the AbuseZero REST API, with no SDK | `report_outcome` |
| A launch discount (`launch_discount`) | [`discount-code`](discount-code/) | Express, the AbuseZero Node.js SDK and browser SDK | `report_outcome` with `release_eligibility` |
| A free plan (`free_plan`) | [`python`](python/) | Django and the AbuseZero Python SDK | `assume_granted` |
| Introductory API credits (`api_credits`) | [`go`](go/) | Go's standard library and the AbuseZero Go SDK | `assume_granted` |
| A paid introductory trial (`intro_trial`) | [`php`](php/) | Laravel and the AbuseZero PHP SDK | `report_outcome` with `hold_eligibility` |
| A referral reward (`referral_reward`) | [`ruby`](ruby/) | Rails and the AbuseZero Ruby SDK | `assume_granted` |

### By language

| Language | Sample | SDK |
|---|---|---|
| TypeScript | [`free-credits`](free-credits/) with Next.js, [`discount-code`](discount-code/) with Express | [AbuseZero Node.js SDK](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme) |
| Python | [`python`](python/) with Django | [AbuseZero Python SDK](https://docs.abusezero.com/docs/tools/python-sdk?utm_source=github&utm_medium=readme) |
| Go | [`go`](go/) with `net/http` | [AbuseZero Go SDK](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme) |
| PHP | [`php`](php/) with Laravel | [AbuseZero PHP SDK](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme) |
| Ruby | [`ruby`](ruby/) with Rails | [AbuseZero Ruby SDK](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme) |
| Any other language | [`free-trial`](free-trial/), which calls the REST API directly | [AbuseZero REST API](https://docs.abusezero.com/docs/api-reference?utm_source=github&utm_medium=readme) |

### What each sample adds

- **[`free-credits`](free-credits/)** handles all four results: allow, deny, skipped and error. It shows how to choose an `outage` behavior, keep a stable `claim_id`, and send the IP address, device token and incoming request.
- **[`free-trial`](free-trial/)** handles idempotency and retries by hand, and verifies webhook signatures without an SDK, so the same calls work from any language. It acts on `evaluation.completed` and skips duplicates.
- **[`discount-code`](discount-code/)** reports every outcome: `granted` on payment, `not_granted` on an abandoned checkout and `reversed` on a refund. It checks `conflicts`.
- **[`python`](python/)** protects a free allowance that extra accounts would multiply, and reports only the exceptions to `assume_granted`.
- **[`go`](go/)** protects a product people use through its API, with the Go standard library and nothing else besides the SDK.
- **[`php`](php/)** follows a small payment: an allowed claim is reported `granted` once the trial starts, or `not_granted` when the payment is declined.
- **[`ruby`](ruby/)** protects a payout to two accounts, with a webhook endpoint that sends only denied evaluations.

The four language samples each create their benefit and webhook endpoint in code, and keep the signing secret that's returned once.

Outcome tracking is a benefit setting. [Choose how the benefit tracks outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#choose-how-the-benefit-tracks-outcomes-step) explains each value.

## Evaluate first or grant first

Every sample shows both patterns. [Choosing a pattern](CHOOSING-A-PATTERN.md) helps you pick one.

| | Evaluate first | Grant first |
|---|---|---|
| **When the claim arrives** | Evaluate it in the request. | Grant the benefit and start a background job. |
| **On `allow`** | Grant the benefit. | The benefit stays. |
| **On `deny`** | Show one neutral message. | Take the benefit back. |

## How each sample is organized

Every sample folder has the same parts, and you read them in this order.

| Part | What it's for |
|---|---|
| `README.md` | Start here: what the sample shows and where each part is. |
| `GUIDE.md` | Follow both routes through the code. |
| `NOTES.md` | What to replace, and what to do before production. |
| Code | The page, both routes, the background job and the AbuseZero client. The language samples add a webhook receiver and a setup script. |

## What the samples have in common

- **Two routes, one benefit.** Each sample has an evaluate-first route and a grant-first route for the same benefit. The file names tell you which pattern you're reading.
- **One pattern per claim.** Each claim uses one pattern. Your app ships one of the routes, and both are here so you can compare them.
- **One stand-in file.** One small file holds stand-ins for your own database, job queue and sessions, plus payments in `discount-code` and `php`, so the AbuseZero calls stay in view. Replace them when you copy the code.
- **One claim ID per award.** Each award has one `claim_id`, the same in the browser and on the server, and the same on every retry.
- **Two idempotency key formats.** Evaluations use `evaluate:<claim id>`, and outcome reports use `outcome:<evaluation id>:<outcome>`. A retry sends the same key, so AbuseZero returns the original response instead of repeating the write.
- **A branch for every result.** Every evaluation has a branch for skipped, error, deny and allow. In the grant-first routes of `free-trial` and the language samples, the job handles errors and skips, and the webhook handles `deny` and `allow`. The `ruby` endpoint receives only denied evaluations, because an allowed reward stays as it is.
- **Consent on every page.** Each page passes a `consent` callback to `observe()` and calls `forgetBrowser()` when a visitor withdraws consent. The samples that use the standalone browser script, `free-trial` and the language samples, load it only when your consent tool allows it, and send `unavailable:not_loaded` when it doesn't.
- **One neutral message on a deny.** The person sees the same neutral message every time, and the code logs the evaluation ID with its reason code. Act on `result`. `reason.code` is for your team.
- **Grant-first routes capture the visitor's details.** The job runs on your server, so the route captures the visitor's IP address, user agent and incoming request when the claim arrives, and leaves out credential headers. It saves the grant and the job together, and starts the job at once. A job that uses an AbuseZero SDK sets its `outage` behavior to `throw`, because no one is waiting.

## Recipes

A recipe is one task beyond the claim itself, in a README and one or two Node.js files. Each follows the guide it's named after.

| Recipe | What it shows | Guide |
|---|---|---|
| [`send-identifiers`](recipes/send-identifiers/) | Hash and send a phone number, register and send a custom identifier, and send a payment fingerprint. | [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme) |
| [`import-claim-history`](recipes/import-claim-history/) | Send past claims from code, wait until they're ready to review, report the problems and confirm. | [Import claim history](https://docs.abusezero.com/docs/guides/import-claim-history?utm_source=github&utm_medium=readme) |
| [`monitor-your-integration`](recipes/monitor-your-integration/) | A scheduled check of integration status and skipped evaluations, and a worker that follows account events. | [Monitor your integration](https://docs.abusezero.com/docs/guides/monitor-your-integration?utm_source=github&utm_medium=readme) |
| [`dry-run-evaluations`](recipes/dry-run-evaluations/) | Dry-run evaluations of claims whose right result you already know. | [Test changes safely](https://docs.abusezero.com/docs/guides/test-changes-safely?utm_source=github&utm_medium=readme) |
| [`delete-a-users-history`](recipes/delete-a-users-history/) | Run a dry-run deletion, request the deletion and follow it until it finishes. | [Export and delete data](https://docs.abusezero.com/docs/guides/export-and-delete-data?utm_source=github&utm_medium=readme) |

## License

The [MIT License](LICENSE) covers the sample code in this repo and nothing else. The `abusezero` package, the AbuseZero service, the AbuseZero name and the AbuseZero logo have their own terms.

## AbuseZero developer docs

- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme): the evaluate-first flow, from the first claim to the recorded outcome.
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme): the grant-first flow, with a job or a webhook.
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme): every outcome report, including a grant after a deny.
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme): every identifier you can send with an evaluation.
- [Import claim history](https://docs.abusezero.com/docs/guides/import-claim-history?utm_source=github&utm_medium=readme): the benefits you granted before AbuseZero, from code, a CSV file or the dashboard.
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme): the AbuseZero browser SDK on the page where a person claims a benefit.
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme): outage behavior, safe retries and skipped evaluations.
- [Receive webhooks](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme): signature verification and duplicate handling.
- [Monitor your integration](https://docs.abusezero.com/docs/guides/monitor-your-integration?utm_source=github&utm_medium=readme): status reads, account events and scheduled checks.
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme): everything to confirm before real users claim a protected benefit.
- [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme): every code your team can see in `reason.code`.

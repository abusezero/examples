<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# PHP paid trial sample

AbuseZero is an abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

This sample protects a paid introductory trial, one benefit with the key `intro_trial`. It uses Laravel 13 and the [AbuseZero PHP SDK](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme) 0.3.0.

A paid introductory trial costs little, and every extra account someone creates gets the introductory price again. Each claim is evaluated, so one person can't keep paying the trial price instead of the full one.

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## What this sample shows

- **Both patterns on one benefit.** One route evaluates the claim before it charges the trial fee and starts the trial. The other charges the fee and starts the trial at once, evaluates the claim in a queued job and applies the result from a webhook.
- **An outcome that follows a payment.** The benefit uses `report_outcome`. An allowed claim is reported `granted` once the trial starts, or `not_granted` when the payment is declined, which lets the person claim again.
- **Every result.** Each path handles an allow, a deny, a skipped evaluation, a local outage and an error, retryable or not.
- **Choosing an `outage` behavior.** The evaluate-first route's client uses `"allow"`, so a paying person still gets the trial while AbuseZero can't be reached. A job evaluates the claim once AbuseZero answers, with the same key and body, and acts on the result. The jobs' client uses `"throw"`.
- **A stable claim ID and its keys.** The server issues one claim ID per award. The evaluation's idempotency key is `evaluate:<claim id>`, and each outcome report's is `outcome:<evaluation id>:<outcome>`.
- **What goes with each evaluation.** The user, the visitor's IP address and user agent, the device token and the incoming request.
- **Results from a webhook.** The grant-first route's allow and deny arrive in the `evaluation.completed` event. The controller checks each request with `Helpers::verifyWebhook`, and the job skips test events and duplicate deliveries.
- **Setup in code.** An Artisan command creates the benefit and the webhook endpoint, and stores the endpoint's signing secret, which is returned once.
- **Consent.** The page loads the browser script only when your consent tool allows it, sends `unavailable:not_loaded` when the script didn't load, and calls `forgetBrowser()` when a visitor withdraws consent.
- **A neutral message on a deny.** The person sees one message. Act on `result`. `reason.code` is for your team.

A trial can be taken back in full, so both patterns suit it. Evaluating first is the recommended pattern, and the [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step) guide covers when granting first fits.

## The two patterns

| Pattern | Route | When the fee is charged and the trial starts | What happens on a deny |
|---|---|---|---|
| Evaluate first | `evaluateFirst` in `IntroTrialController.php` | After AbuseZero returns `allow` | Nothing is charged. The person sees one neutral message. |
| Grant first | `grantFirst` in `IntroTrialController.php` | At once, with the job that evaluates the claim | The webhook refunds the fee, ends the trial and tells the person with one neutral message. |

## Files

| File | What it does |
|---|---|
| `routes/web.php` | The page, the two claim routes and the webhook route. |
| `app/Http/Controllers/IntroTrialController.php` | Renders the page with its claim ID, and holds the evaluate-first and grant-first routes. |
| `app/Http/Controllers/AbuseZeroWebhookController.php` | Checks each webhook request with `Helpers::verifyWebhook` and queues the event. |
| `app/AbuseZero/TrialClaims.php` | Builds the evaluation input both routes send, and applies a result to a trial that started before it. |
| `app/Jobs/EvaluateTrialClaim.php` | Evaluates grant-first claims, and claims whose trial started during an outage. Handles errors and skipped evaluations. |
| `app/Jobs/ReportTrialOutcome.php` | Reports one outcome, with retries, and sends any `conflicts` to your review. |
| `app/Jobs/HandleAbuseZeroEvent.php` | Skips test events and duplicates, and applies `evaluation.completed` to grant-first claims. |
| `app/Providers/AbuseZeroServiceProvider.php` | The two AbuseZero PHP SDK clients, one for each `outage` behavior. |
| `app/Console/Commands/SetUpAbuseZero.php` | Creates the `intro_trial` benefit and its webhook endpoint, and stores the signing secret. |
| `app/YourApp.php` | Stand-ins for your own claims, trial, payment, review, alerting, notices and secret store. |
| `config/abusezero.php` | The keys and signing secrets, read from the environment. |
| `resources/views/intro-trial.blade.php` | The page. Loads the standalone browser script when your consent tool allows it, and posts the claim with the device token. |
| `composer.json` | The PHP dependencies. |

[GUIDE.md](GUIDE.md) walks through the code in the order it runs. [NOTES.md](NOTES.md) covers what to replace, why the code works this way and the edge cases.

## Related guides

- [AbuseZero PHP SDK](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme)
- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme)
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)
- [Receive webhooks](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme)
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme)
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

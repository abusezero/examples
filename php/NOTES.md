<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# PHP paid trial developer notes

Read this before you copy the sample into your own app. [GUIDE.md](GUIDE.md) explains what the code does. These notes explain what to change and why the code is written this way.

## Replace the stand-ins

Everything in `app/YourApp.php` stands in for your own code and keeps its state in your app's cache. Everything else in the sample is meant to carry over with few changes.

| Stand-in | What it stands in for | Replace it with |
|---|---|---|
| `claimFor`, `claim`, `findClaim`, `releaseClaim` | Your claims table. | A table with one open claim per user and benefit, recording which route each claim used. |
| `saveClaimAttempt` | Your storage for the first attempt. | A write in the same table, with the key and input stored together. Delete it with the claim, because it holds personal data. |
| `chargeTrialFee` | Your payment step. | Your payment code, charging once per claim ID. Return `false` only for a declined payment, and throw when the result isn't known yet. |
| `refundTrialFee` | Your refund. | A refund of the trial fee, once per claim ID. |
| `startTrial`, `endTrial`, `trialStatus` | Your trial. | Your subscription or plan records, with a unique constraint on the claim ID. |
| `markStartedBeforeResult`, `startedBeforeResult` | A record of trials that started before the result. | A column on the claim, written in the same transaction as the trial. |
| `reviewClaim` | Your review process. | The place your team reviews claims. |
| `alertWorkspaceOwner` | Your alerting. | The alert your workspace owner reads. |
| `notifyUser` | Your email or in-app notice. | Your own notice, sent once per key. |
| `eventHandled`, `markEventHandled` | Your storage for finished event IDs. | A table of event IDs, written after the work. |
| `NOT_AVAILABLE_MESSAGE` | Your copy for a denied claim. | Your own wording, still neutral and the same for every deny. |
| `storeSigningSecret` | Your secret store. | A write to the store your app reads `ABUSEZERO_WEBHOOK_SECRET` from. It writes the secret to a new file that only your user can read. |

`consentTool` in `resources/views/intro-trial.blade.php` is your consent tool. The page uses two parts of it: its check for a purpose, and its event for a withdrawn consent. Use your tool's own names for both, and the purpose your tool lists the AbuseZero browser SDK under.

The routes and the setup command read your app's origin from Laravel's `app.url` setting, the HTTPS address people open your app at. The routes build each incoming request's URL from it, and the command adds the webhook endpoint at that origin followed by `/webhooks/abusezero`. The endpoint's URL must be HTTPS on a public host name.

`config/abusezero.php` reads `ABUSEZERO_SECRET_KEY`, `ABUSEZERO_PUBLISHABLE_KEY`, `ABUSEZERO_WEBHOOK_SECRET` and, during a rotation, `ABUSEZERO_WEBHOOK_SECRET_PREVIOUS` from the environment. Load them the way your project loads its other secrets. `AbuseZeroServiceProvider` builds the two clients, and Laravel loads it from your app's `bootstrap/providers.php`.

## Integration decisions

**Your app ships one of these routes.** Both are here so you can compare them. One pattern per claim: `findClaim` records which route a claim used, and the other route gets the reload message.

**`report_outcome`, because delivery follows a payment.** An `allow` means the person may have the trial, not that they paid for it. [`report_outcome`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#choose-how-the-benefit-tracks-outcomes-step) keeps an allowed claim at `awaiting_outcome` until your report. `granted` confirms it, and `not_granted` stops it counting, so a declined payment never uses up the person's one trial.

**`hold_eligibility`, because every allowed claim gets a report.** Both routes and the outage job report each allowed claim, with retries. A claim whose report still never arrives keeps counting, so a lost report never lets the same person claim again. Choose `release_eligibility` instead if your app can leave allowed claims unreported in the normal course of its flow.

**Two clients, two `outage` settings.** `outage` decides what `evaluate()` returns when AbuseZero can't be reached. The route client uses `"allow"`: a trial can be taken back in full, so a paying person isn't turned away during an outage. The job client uses `"throw"`: no one is waiting, so the job runs again instead of deciding the claim locally. Rate limits are always thrown, whatever the setting. [Choose your outage behavior](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#choose-your-outage-behavior-step) compares all three settings.

**Contextual binding gives each place its client.** `Client::class` is bound to the job client, so the jobs and the setup command receive it in their `handle` methods. Only `IntroTrialController` receives the route client. A client holds your key and can't be serialized, so jobs carry only the claim ID and ask for their client when they run.

**The server issues the claim ID.** One claim ID per award. The page renders it, and the page sends it back with the device token, because the browser's `claimId` and the evaluation's `claim_id` have to be the same value. The routes confirm the claim belongs to the signed-in person, because the value comes back from the browser. A [claim ID used for a different user](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#re-evaluating-a-claim_id) returns `CLAIM_CONFLICT`.

**The first attempt is stored.** The idempotency key is `evaluate:<claim id>` and the outcome key is `outcome:<evaluation id>:<outcome>`. The same key with a different body returns `IDEMPOTENCY_CONFLICT`. A later submission can differ from the first, so the routes store the first attempt, and the route and the job send it every time.

**A released claim gets a new claim ID.** The routes release a claim after a skip, a non-retryable error, a `not_granted` report or a declined payment. After a skip or a `not_granted` report, the same key can return the same answer. After a non-retryable error, the stored body would fail the same way. The next page render issues a new claim ID and a new key.

**A local outage settles later.** With `outage: "allow"`, a local outage returns `result: "allow"` with no evaluation ID, so there's nothing to report yet. The route tests `source` first, starts the trial and queues a job that evaluates the claim with the same key and body. The job then acts on the result: it reports `granted`, reports `not_granted` when the payment was declined, or refunds the fee and ends the trial on a `deny`. See [Reconcile local decisions](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reconcile-local-decisions-step).

**Only `allow` keeps the trial.** The evaluate-first route charges the fee only when `result` is `allow`, and handles any other result as a deny. The webhook and the outage job keep the trial only on `allow`.

**One neutral message on a deny.** Act on `result`. `reason.code` is for your team. Both patterns show the same message, and the grant-first deny tells the person last.

**Each claim's result has one place that acts on it.** The evaluate-first route acts on its own result. Grant-first claims get `allow` and `deny` from the `evaluation.completed` event, and their job handles only errors and skipped evaluations. A claim that started during an outage gets its result from its job, because the first request's event may have arrived before the claim was marked. A retried job sends the same key and gets the original evaluation back, which sends no second event.

**The signing secret is returned once.** `createWebhookEndpoint()` returns it in `secret`, and the setup command stores it straight away and never logs it. Reading it again later needs `operations:management`. During a rotation, set `ABUSEZERO_WEBHOOK_SECRET_PREVIOUS` too: `Helpers::verifyWebhook` accepts either, and skips a secret that isn't set. See [Rotate the signing secret](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#rotate-the-signing-secret).

**`unavailable:not_loaded` means the script didn't load on the page,** whether your consent tool or the browser stopped it. The page sends it like any other device token, and the evaluation still runs. When the script loaded and your consent tool's `consent` callback resolves to `false`, the token is `unavailable:consent_declined`. Whether and how you ask for consent is your decision. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

**The try-again message is for your server.** The page shows it only when your own server can't be reached, or the payment's result isn't known yet. A script that didn't load never stops a claim.

**Identifiers.** Every evaluation sends everything the app has: the user ID, the email, whether your app verified it, the visitor's IP address, the user agent, the device token and the incoming request. [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme) covers each field, including the ones this sample doesn't send.

## Edge cases

- **A double click or a resubmitted form.** Both routes reuse one claim ID. The fee is charged once per claim, the trial starts once, and the grant-first route queues one job.
- **A form posted to the other route.** A claim keeps the route it used first. The other route returns the reload message.
- **A retried request while the first is still running.** AbuseZero returns `EVALUATION_PENDING`. With `outage: "allow"`, the route treats it like any other retryable failure and starts the trial during the outage, and the job settles the claim.
- **A payment whose result isn't known.** The route keeps the claim and asks the person to try again. The next attempt gets the original `allow`, and the fee is charged once per claim ID.
- **A declined payment during an outage.** The trial doesn't start, and the job still runs. If AbuseZero allowed the claim, the job reports `not_granted`.
- **A person who resubmits during an outage.** The trial starts once and the claim gets one job.
- **A retried job.** The evaluation returns the original result, and sends no second event.
- **A duplicate or late webhook delivery.** It carries the same event ID. The job skips an ID it finished, and the report, the refund, the trial's end and the notice are safe to run twice, so two deliveries handled at the same moment end the same way.
- **A webhook route that's down.** A failed delivery is retried for 12 hours. Until the event arrives, the grant-first trial stays. If your route is down for longer, send the failed deliveries again from **Developers → API & Webhooks → Webhooks**.
- **A report that arrives late.** `granted` and `not_granted` are still accepted from `outcome_unknown`.
- **No browser data.** `observe()` returns a device token that carries the reason. Send it unchanged. The evaluation still runs.
- **A visitor withdraws consent.** Your consent tool's event calls `forgetBrowser()`, which removes what the SDK stored in that browser. Claim history already recorded in your workspace stays.
- **A device token that reaches AbuseZero late.** The evaluation records it as `expired` and runs with everything else it received. Run the jobs at once. See [Grant the benefit and start the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#grant-the-benefit-and-start-the-job-step).
- **A skip reason you don't recognize.** New reasons can appear within API `v1`. Both patterns handle it like any other skip.
- **A signing secret that couldn't be stored.** Sending the same request again with the same idempotency key returns `SECRET_ALREADY_SHOWN`. Delete the endpoint and add it again with a new key.

## Before you use this in production

Work through the [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme). For this sample, pay particular attention to these items:

- Your secret key stays in server code, and your production service uses a restricted key with only the [scopes](https://docs.abusezero.com/docs/api-reference/authentication?utm_source=github&utm_medium=readme#scopes) it calls. The routes, the jobs and the webhook need `operations:general`. Creating the benefit and the webhook endpoint needs `operations:configuration`.
- Every site where people claim the benefit is in your site list, and your Content Security Policy includes the sources under **Content Security Policy** in **Developers → Browser SDK → Script → View install code**.
- `protection_mode` is `protect`.
- Every place a person can start the trial evaluates the claim.
- Laravel's trusted proxies are set, so `$request->ip()` is the visitor's address.
- The trial and its job share one real transaction.
- The webhook route reads `ABUSEZERO_WEBHOOK_SECRET` from your environment, and replies within 10 seconds.
- Your logs keep the request ID of every failed AbuseZero call, and your team can see `reason.code`.

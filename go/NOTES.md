<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Go API credits developer notes

Read this before you copy the sample into your own app. [GUIDE.md](GUIDE.md) explains what the code does. These notes explain what to change and why the code is written this way.

## Replace the stand-ins

Everything in `your_app.go` stands in for your own code and keeps its state in memory. Everything else in the sample is meant to carry over with few changes.

| Stand-in | What it stands in for | Replace it with |
|---|---|---|
| `currentUser` | Your session lookup. | A lookup that reads the real session, and refuses a request without one. |
| `clientIP` | The visitor's IP address. | The address your trusted proxy chain reports, never a header the visitor could set. |
| `claimFor`, `findClaim`, `releaseClaim` | Your claims table. | A table with one open claim per user and benefit, recording which route each claim used. |
| `saveClaimAttempt` | Your storage for the first attempt. | A write in the same table, with the key and input stored together. |
| `transaction` | Your database transaction. | A real transaction, so a grant and its job are saved together or not at all. |
| `grantCredits`, `creditStatus` | Adding and reading credits in your ledger. | Your credit ledger, with a unique constraint on the claim ID. |
| `removeUnusedCredits` | Taking credits back in your ledger. | One atomic ledger step that removes the unused balance and reports whether any was spent. |
| `saveCreditsJob`, `findCreditsJob` | Your job storage. | A table written in the same transaction as the grant, keyed by claim ID. |
| `enqueue` | Your job queue. | A job queue that stores each job, runs it as soon as it's added and runs it again after a failure, with backoff and an attempt limit. |
| `reviewClaim` | Your review process. | The place your team reviews claims. |
| `alertWorkspaceOwner` | Your alerting. | The alert your workspace owner reads. |
| `notifyUser` | Your email or in-app notice. | Your own notice, sent once per key. |
| `eventAlreadyHandled`, `markEventHandled` | Your storage for finished event IDs. | A table of event IDs, written after the work. |
| `notAvailableMessage` | Your copy for a denied claim. | Your own wording, still neutral and the same for every deny. |

`storeSigningSecret` in `cmd/setup/main.go` stands for your secret store. It writes the secret to a new file that only your user can read. Replace it with a write to the store your server reads `ABUSEZERO_WEBHOOK_SECRET` from.

`consentTool` in `templates/claim_credits.html` is your consent tool. The page uses two parts of it: its check for a purpose, and its event for a withdrawn consent. Use your tool's own names for both, and the purpose your tool lists the AbuseZero browser SDK under.

The server and `cmd/setup` read your app's origin, the HTTPS address people open it at, from `APP_ORIGIN`. The server builds each incoming request's URL from it, and `cmd/setup` adds the webhook endpoint at that origin followed by `/webhooks/abusezero`. The endpoint's URL must be HTTPS on a public host name.

## Integration decisions

**Your app ships one of these routes.** Both are here so you can compare them. Evaluating first is the recommended pattern for API credits. One pattern per claim: `findClaim` records which route a claim used, and the other route gets the reload message.

**Two clients, two `Outage` settings.** `Outage` decides what `Evaluate` returns when AbuseZero can't be reached. The right answer depends on who is waiting, so `abusezero.go` creates one client for each case. The route client uses `"deny"`: credits can be used up at once, so nothing is granted until AbuseZero answers. The job client uses `"throw"`: no one is waiting, so the job runs again instead of deciding the claim locally. [Choose your outage behavior](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#choose-your-outage-behavior-step) compares all three settings.

**One client each, for the life of the server.** `main.go` creates both clients when the server starts, reuses them for every request and calls `Close` at shutdown. Each handler passes its request's context, so a person who leaves stops the call.

**The server issues the claim ID.** One claim ID per award. The page renders it, and the page sends it back with the device token, because the browser's `claimId` and the evaluation's `claim_id` have to be the same value. The routes confirm the claim belongs to the signed-in user, because the value comes back from the browser. A [claim ID used for a different user](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#re-evaluating-a-claim_id) returns `CLAIM_CONFLICT`.

**The first attempt is stored.** The idempotency key is `evaluate:<claim id>` and the outcome key is `outcome:<evaluation id>:<outcome>`. The same key with a different body returns `IDEMPOTENCY_CONFLICT`. A later submission can differ from the first, so the route stores the first attempt and sends it every time. In the grant-first route, the job holds the same attempt, so every run sends the same body.

**A released claim gets a new claim ID.** The evaluate-first route releases the claim after a skip, a non-retryable error or a `not_granted` report. After a skip or a `not_granted` report, the same key can return the same answer. After a non-retryable error, the stored body would fail the same way. The next page render issues a new claim ID and a new key. Only retryable errors keep the claim, including the local outage behind `source: "local_outage"`.

**`assume_granted`.** An `allow` in this sample always leads to a grant, or to an exception the route reports. [`assume_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#choose-how-the-benefit-tracks-outcomes-step) fits that: every allowed claim counts as granted straight away, and you report only exceptions. Use `report_outcome` if granting can still fail after an `allow` in the normal course of your flow.

**A local outage isn't a deny.** With `Outage: "deny"`, a local outage returns `result: "deny"`. The route tests `source` first and shows a try-again message, so a person is never told credits aren't available because of an outage. [Results](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme#results) lists the three shapes `Evaluate` returns.

**Only `allow` adds credits.** The evaluate-first route adds credits only when `result` is `allow`, and handles any other result as a deny. The webhook keeps credits only on `allow`.

**One neutral message on a deny.** Act on `result`. `reason.code` is for your team. Both patterns show the same message, and the webhook reports first and tells the person last.

**The job and the webhook split the work.** Errors and skipped evaluations reach only the job's own response, and the job already holds the claim, so the job handles them. `allow` and `deny` arrive in the `evaluation.completed` event, so one place applies the result. Each claim's result arrives once: a retried job sends the same key and gets the original evaluation back, which sends no second event.

**Fields the Go SDK keeps in `Extra`.** Response structs type the fields whose shape is fixed. A benefit's `id` and an outcome report's `conflicts` stay in `Extra` as raw JSON, so `cmd/setup` and `reportOutcome` decode them with `encoding/json`. See [Types](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme#types).

**The signing secret is returned once.** `CreateWebhookEndpoint` returns it in `Secret`, and `cmd/setup` stores it straight away and never logs it. Reading it again later needs `operations:management`. During a rotation, set `ABUSEZERO_WEBHOOK_SECRET_PREVIOUS` too: `VerifyWebhook` accepts either, and skips a secret that isn't set. See [Rotate the signing secret](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#rotate-the-signing-secret).

**`unavailable:not_loaded` means the script didn't load on the page,** whether your consent tool or the browser stopped it. The page sends it like any other device token, and the evaluation still runs. When the script loaded and your consent tool's `consent` callback resolves to `false`, the token is `unavailable:consent_declined`. Whether and how you ask for consent is your decision. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

**The try-again message is for your server.** The page shows it only when your own server can't be reached. A script that didn't load never stops a claim.

**Identifiers.** Every evaluation sends everything the app has: the user ID, the email, whether your app verified it, the visitor's IP address, the user agent, the device token and the incoming request. [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme) covers each field, including the ones this sample doesn't send.

## Edge cases

- **A double click or a resubmitted form.** Both routes reuse one claim ID. `grantCredits` adds credits once per claim, and the grant-first route adds one job.
- **A form posted to the other route.** A claim keeps the route it used first. The other route returns the reload message.
- **A retried request while the first is still running.** AbuseZero returns `EVALUATION_PENDING`, which is retryable. The route shows its try-again message.
- **A person who leaves mid-request.** The canceled context stops the call, and `Evaluate` returns `context.Canceled`. The claim stays open, and the next attempt sends the same key and body.
- **A retried job.** The evaluation returns the original result, and sends no second event.
- **A duplicate or late webhook delivery.** It carries the same event ID. The handler skips an ID it finished, and `removeUnusedCredits`, the outcome report and the notice are safe to run twice, so two deliveries handled at the same moment end the same way.
- **A webhook route that's down.** A failed delivery is retried for 12 hours. Until the event arrives, the grant-first credits stay. If your route is down for longer, send the failed deliveries again from **Developers → API & Webhooks → Webhooks**.
- **A report that fails after a failed grant.** A retryable error keeps the claim. The next attempt gets the original `allow` and tries the grant again.
- **A replayed `allow` after credits were added.** If `grantCredits` fails on an existing entry, the route reads the ledger, returns the success message and reports nothing.
- **A person who leaves after an outage.** Nothing was granted, so there's nothing to reconcile.
- **No browser data.** `observe()` returns a device token that carries the reason. Send it unchanged. The evaluation still runs.
- **A visitor withdraws consent.** Your consent tool's event calls `forgetBrowser()`, which removes what the SDK stored in that browser. Claim history already recorded in your workspace stays.
- **A device token that reaches AbuseZero late.** The evaluation records it as `expired` and runs with everything else it received. Start the job at once. See [Grant the benefit and start the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#grant-the-benefit-and-start-the-job-step).
- **A skip reason you don't recognize.** New reasons can appear within API `v1`. Both patterns handle it like any other skip.
- **A signing secret that couldn't be stored.** Sending the same request again with the same idempotency key returns `SECRET_ALREADY_SHOWN`. Delete the endpoint and add it again with a new key.

## Before you use this in production

Work through the [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme). For this sample, pay particular attention to these items:

- Your secret key stays in server code, and your production service uses a restricted key with only the [scopes](https://docs.abusezero.com/docs/api-reference/authentication?utm_source=github&utm_medium=readme#scopes) it calls. The routes, the job and the webhook need `operations:general`. Creating the benefit and the webhook endpoint needs `operations:configuration`.
- Every site where people claim the benefit is in your site list, and your Content Security Policy includes the sources under **Content Security Policy** in **Developers → Browser SDK → Script → View install code**.
- `protection_mode` is `protect`.
- Every place a person can receive credits evaluates the claim.
- Grant and job writes share one real transaction.
- The webhook route reads `ABUSEZERO_WEBHOOK_SECRET` from your secret store, and replies within 10 seconds.
- Your logs keep the `RequestID` of every failed AbuseZero call, and your team can see `reason.code`.

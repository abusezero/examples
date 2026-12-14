<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Python developer notes

These notes cover what to replace with your own code, why the code works this way, the edge cases and what to do before you use a pattern in production. [GUIDE.md](GUIDE.md) walks through the code itself.

## Replace the stand-ins

Everything in `free_plan/your_app.py` is an in-memory stand-in, and each part is marked in a comment.

| Stand-in | What it stands in for | Replace it with |
|---|---|---|
| `current_user`, `User` | Your sessions and user records. | The user your authentication attaches to the request. Set `email_verified` from your own records. |
| `client_ip` | The visitor's address. | The address your [trusted proxy chain](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme#send-the-ip-address-step) reports. |
| `open_claim_id`, `close_claim` | Your free plan request records. | An ID your app already has for the request, such as a sign-up or upgrade request ID. |
| `claim_uses_route` | A record of the route each claim used. | Nothing. Your app ships one route, so remove it. |
| `save_claim_attempt` | Storage for a claim's key and input. | A row saved with the claim. |
| `activate_free_plan`, `end_free_plan`, `free_plan_is_active`, `FreePlanNotActivated` | Your plan records. | Your own models and code that start and end a free plan. `end_free_plan` says whether the plan was taken back in full, which is when none of its allowance was used. |
| `save_free_plan_job`, `find_free_plan_job` | Storage for grant-first jobs. | A model with a unique constraint on the claim ID, saved inside the same `transaction.atomic()` block as the free plan. |
| `enqueue`, `retry_later` | Your job queue. | A durable queue that runs a job as soon as it's added and can run it again. |
| `review_claim`, `flag_for_review` | Your review process. | A review queue your team reads. |
| `alert_workspace_owner` | Your alerting. | An alert that reaches the workspace owner. |
| `notify_user`, `FREE_PLAN_UNAVAILABLE_MESSAGE` | Your messaging and your wording. | An email or in-app notice in your own words, sent once for each key. Keep it neutral. |
| `event_already_handled`, `mark_event_handled` | Storage for finished event IDs. | A model with a unique constraint on the event ID. |
| `save_secret` | Your secret store. | The place your server reads its settings from. |

`consentTool` in `start_free_plan.html` is your consent tool. The page uses two parts of it: its check for a purpose, and its event for a withdrawn consent. Use your tool's own names for both, and the purpose your tool lists the AbuseZero browser SDK under.

The views read `ABUSEZERO_SECRET_KEY` and `ABUSEZERO_PUBLISHABLE_KEY`, and `webhooks.py` reads `ABUSEZERO_WEBHOOK_SECRET` and `ABUSEZERO_WEBHOOK_SECRET_PREVIOUS`, from the environment. Load them the way your project loads its other secrets.

## Integration decisions

**Your app ships one of these routes.** Both are here so you can compare them. Each claim records the route it used, and the other route refuses it with the reload message. The endpoint also sends `evaluation.completed` for denied evaluate-first claims. Those claims have no job, so the handler ignores them.

**One claim ID per award.** Your server issues it, and `start_free_plan_page` renders it into the page, so the browser's `claimId` and the evaluation's `claim_id` are the [same value](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#how-the-browser-sdk-works). The views accept only the ID issued to the signed-in user.

**`unavailable:not_loaded` means the script didn't load on the page.** The page loads the standalone browser script only when your consent tool allows it, so the script reports in only then. When it didn't load, whether your consent tool kept it from loading or the browser couldn't fetch it, there's no SDK to return a token, and `unavailable:not_loaded` is the one value the page sends itself. The claim then goes ahead without browser data. The `consent` callback still runs for every claim, for a visitor who withdraws consent after the page loads. Whether and how you ask for consent is your decision. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

**The CSRF token travels in the body.** The page posts its form as `FormData`, so Django's CSRF token arrives as a form field, not a header. Credential headers, such as `Authorization` and `Cookie`, stay out of the `request` object because `incoming_request` leaves them out. If your app sends other credential headers, leave those out too.

**Idempotency keys come from the IDs.** The keys are `evaluate:<claim id>` and `outcome:<evaluation id>:<outcome>`. Your code can rebuild them after a restart, and every retry gets the same one.

**The key and input are stored once.** A later attempt can differ from the first, so the view stores the first attempt and sends it every time. The same key with a different body returns `IDEMPOTENCY_CONFLICT`. The job stores its key and input too, and the outcome reasons are fixed text for the same reason.

**Two clients, two `outage` settings.** `outage` decides what `evaluate()` does when AbuseZero can't be reached. `route_client` uses `"deny"`, so nothing is granted until AbuseZero answers, and the view shows a try-again message instead of the deny message. `job_client` uses `"throw"`: no one is waiting, so the job runs again instead of deciding the claim locally. A free plan can be taken back in full, so `"allow"` also fits the evaluate-first route if you'd rather keep sign-ups going during an outage. Then evaluate the claim again later with the same key and input, as [Reconcile local decisions](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reconcile-local-decisions-step) describes. [Choose your outage behavior](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#choose-your-outage-behavior-step) compares all three settings.

**A rate limit is always an error.** With any `outage` setting, `evaluate()` raises `AbuseZeroError` for a rate limit, so request volume never switches protection off. The view asks the person to try again, and the job runs again.

**`assume_granted` means reporting only the exceptions.** An allowed claim counts as granted at once. The evaluate-first view reports `not_granted` when the free plan can't be activated after an `allow`, which is [allowed](https://docs.abusezero.com/docs/api-reference/outcomes?utm_source=github&utm_medium=readme#allowed-changes) from `assumed_granted`. The webhook handler records a grant after a deny when part of the allowance was used. Neither route reports anything when the free plan starts as expected.

**A failed report never changes the free plan.** `report_outcome` runs once right away, with the client's short retries, and leaves any later retry to the job queue. The `not_granted` report after a failed start is different: the view sends it directly, and the next attempt reports again if it didn't land.

**A grant after a deny can list conflicts.** The claim didn't count until you recorded it, so [`conflicts`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#check-for-conflicts-step) can list later outcomes. `report_outcome_job` sends them to `flag_for_review`.

**The job handles errors and skips, and the webhook handles a deny.** Errors return only to the job, and the job already holds the claim each skip belongs to. The `evaluation.completed` event carries `claim_id`, so `webhooks.py` applies a `deny`. The endpoint asks for denied evaluations only, because an `allow` needs nothing.

**On a deny, the person hears last.** The handler ends the free plan and records any grant after a deny before it sends the neutral message. Each step is safe to run again, and `notify_user` sends once for each key.

**A signing secret that's set wrongly is a setup error.** The view catches only `WebhookVerificationError`, which returns `400`. Any other error returns a `5xx`, so AbuseZero retries the delivery while you fix the setting.

**The signing secret is shown once.** The response that adds the endpoint is the only one that carries `secret`, so the setup command stores it straight away. To read it later, [show the signing secret](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#show-the-signing-secret) in the dashboard, or with a connection that has `operations:management`. Running the command again with the same key returns `SECRET_ALREADY_SHOWN`. To start over, delete the endpoint and use a new key.

## Edge cases

- **The page reloads.** `open_claim_id` returns the same claim ID until the claim closes, so a reload isn't a new award.
- **A person submits twice.** Both submissions carry one claim ID. The evaluate-first view sends the stored key and input. In the grant-first view, the second insert fails, so no second free plan or job starts, and the reply comes from the free plan's actual state.
- **A claim closes.** A non-retryable error, a skipped evaluation or a `not_granted` report that lands closes the claim. The old page then gets a `409` and asks for a reload, and the reload issues a new claim ID. See [Re-evaluating a `claim_id`](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#re-evaluating-a-claim_id).
- **A new skip reason appears.** Every skip takes the same path, and the reason goes to your alert and review as text.
- **AbuseZero can't be reached.** The evaluate-first view gets `source: "local_outage"`, keeps the claim and asks the person to try again. The job gets a retryable error and runs again.
- **An event type you don't handle arrives.** It's checked and answered with `204`, and the handler ignores it.
- **Events arrive out of order.** The handler acts on the `result` each event carries.
- **Your endpoint is down.** A failed delivery is retried for 12 hours. After that, send it again from the endpoint's delivery log in the dashboard.
- **You rotate the signing secret.** For 24 hours, every request is signed with both secrets. Set `ABUSEZERO_WEBHOOK_SECRET` to the new secret and `ABUSEZERO_WEBHOOK_SECRET_PREVIOUS` to the old one, then delete the old one. See [Rotate the signing secret](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#rotate-the-signing-secret).
- **A request is over the limits.** Both routes refuse it with the reload message, before anything is granted or evaluated. See [the `request` object](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#the-request-object).
- **The script didn't load on the page.** Whether your consent tool kept it from loading or the browser couldn't fetch it, the page sends `unavailable:not_loaded`, and the claim goes ahead without browser data.
- **A visitor declines consent after the page loads.** The [`consent`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#consent) callback resolves to `false`, and the token is `unavailable:consent_declined`. Your server sends it unchanged, and the evaluation still runs.
- **A visitor withdraws consent.** Your consent tool's event calls `forgetBrowser()`, which removes what the SDK stored in that browser. Claim history already recorded in your workspace stays.
- **Your server can't be reached.** The page shows a try-again message.

## Before you use this in production

- Ship one of the two routes, and remove `claim_uses_route`. Choose grant first only for a benefit you can [take back in full](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step).
- Replace every stand-in in `your_app.py`. The free plan and the job have to commit together, and the job has to start at once.
- Use a restricted key with only the [scopes](https://docs.abusezero.com/docs/api-reference/authentication?utm_source=github&utm_medium=readme#scopes) your service calls. The views and jobs need `operations:general`. Only the setup command needs `operations:configuration`.
- Send [every identifier you have](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme), and the visitor's real IP address.
- List your sites for [browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#list-your-sites-step).
- For grant first, give the setup command your endpoint's public HTTPS address, exactly as your server answers it, and [send a test event](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#send-a-test-event-step) to it.
- Decide what a skipped claim gets. See [Handle skipped evaluations](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#handle-skipped-evaluations-step).
- Keep the request ID of every failed call in your logs, and make sure your team can read `reason.code`.

Then work through the [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme).

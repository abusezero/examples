<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Free trial developer notes

These notes cover what to replace with your own code, why the code works this way, the edge cases and what to do before you use a pattern in production. [GUIDE.md](GUIDE.md) walks through the code itself.

## Replace the stand-ins

Everything in `your_app.py` is an in-memory stand-in, and each part is marked in a comment.

| Stand-in | What it stands in for | Replace it with |
|---|---|---|
| `current_user`, `User` | Your sessions and user records. | Your own session lookup. Set `email_verified` from your own records. |
| `client_ip` | The visitor's address. | The address your [trusted proxy chain](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme#send-the-ip-address-step) reports. |
| `open_claim_id`, `close_claim` | Your trial request records. | An ID your app already has for the request, such as a trial request ID. |
| `claim_uses_route` | A record of the route each claim used. | Nothing. Your app ships one route, so remove it. |
| `save_claim_attempt` | Storage for a claim's key and body. | A row saved with the claim. |
| `grant_trial`, `end_trial`, `trial_is_active`, `TrialNotStarted` | Your trial records. | Your own code that starts and ends a trial. `end_trial` says whether the trial was taken back in full. |
| `transaction`, `Transaction` | A database transaction. | One real transaction that holds the grant and the job. |
| `save_trial_job`, `find_trial_job` | Storage for grant-first jobs. | A table with a unique key on the claim ID. Enqueue the job only when the insert succeeds. |
| `enqueue`, `retry_later` | Your job queue. | A durable queue that runs a job as soon as it's added and can run it again. |
| `review_claim`, `flag_for_review` | Your review process. | A review queue your team reads. |
| `alert_workspace_owner` | Your alerting. | An alert that reaches the workspace owner. |
| `notify_user`, `TRIAL_UNAVAILABLE_MESSAGE` | Your messaging and your wording. | An email or in-app notice in your own words, sent once for each key. Keep it neutral. |
| `event_already_handled`, `mark_event_handled` | Storage for finished event IDs. | A table with a unique key on the event ID. |

`consentTool` in `templates/start_trial.html` is your consent tool. The page uses two parts of it: its check for a purpose, and its event for a withdrawn consent. Use your tool's own names for both, and the purpose your tool lists the AbuseZero browser SDK under.

## Integration decisions

**Your app ships one of these routes.** Both are here so you can compare them. Each claim records the route it used, and the other route refuses it with the reload message. `evaluation.completed` also arrives for evaluate-first claims. Those claims have no job, so the handler ignores them.

**One claim ID per award.** Your server issues it, and `main.py` renders it into the page, so the browser's `claimId` and the evaluation's `claim_id` are the [same value](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#how-the-browser-sdk-works). The routes accept only the ID issued to the signed-in user.

**Your consent tool decides whether the script loads.** The page loads the standalone browser script only when your consent tool allows it, so the script reports in only then. When it didn't load, whether your consent tool kept it from loading or the browser couldn't fetch it, there's no SDK to return a token, and `unavailable:not_loaded` is the one value the page sends itself. The `consent` callback still runs for every claim, for a visitor who withdraws consent after the page loads. Whether and how you ask for consent is your decision. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

**Idempotency keys come from the IDs.** The keys are `evaluate:<claim id>` and `outcome:<evaluation id>:<outcome>`. Your code can rebuild them after a restart, and every retry gets the same one.

**The key and body are stored once.** A later attempt can differ from the first, so the route stores the first attempt and sends it every time. The same key with a different body returns `IDEMPOTENCY_CONFLICT`. The job stores its key and body too, and the outcome reasons are fixed text for the same reason.

**Three headers are left out.** `trial_claim.py` leaves `Authorization`, `Cookie` and `Proxy-Authorization` out of the `request` object. If your app uses other headers for credentials, leave those out too.

**Retries have a limit, and the caller takes over.** `abusezero_client.py` makes up to `MAX_ATTEMPTS` attempts and waits as long as `Retry-After` asks. A wait over `MAX_WAIT_SECONDS` ends the call with a retryable error, because a person may be waiting. The route then asks the person to try again, and the job runs again after the delay.

**The client always raises.** It behaves like the [`outage: "throw"`](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme#the-outage-option) setting of the AbuseZero Node.js SDK. When you call the REST API directly, what your app does during an outage is your own code. In this sample, the evaluate-first route starts no trial and the job runs again.

**A failed report never changes the trial.** `report_outcome` runs once right away, with the client's short retries, and leaves any later retry to `jobs.py`. The `not_granted` report after a failed start is different: the route sends it directly, and the next attempt reports again if it didn't land. Reports need to arrive before the evaluation's `outcome.due_at`, as [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme) describes.

**A missing report keeps the claim counting.** With `hold_eligibility`, a claim with no report by `outcome.due_at` still counts. Use `release_eligibility` if the person should be able to claim again.

**A grant after a deny can list conflicts.** The claim didn't count until you recorded it, so [`conflicts`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#check-for-conflicts-step) can list later outcomes. `report_outcome_job` sends them to `flag_for_review`.

**The job handles errors and skips, and the webhook handles results.** Errors return only to the job, and the job already holds the claim each skip belongs to. The `evaluation.completed` event carries `claim_id`, so `webhooks.py` applies `allow` and `deny`.

**On a deny, the person hears last.** The handler ends the trial and records any grant after a deny before it sends the neutral message. Each step is safe to run again, and `notify_user` sends once for each key.

**A wrong signing secret is a setup error.** `webhook_key` raises `RuntimeError`, which returns a `5xx`, so AbuseZero retries the delivery while you fix the setting. Bad signatures return `400`.

## Edge cases

- **The page reloads.** `open_claim_id` returns the same claim ID until the claim closes, so a reload isn't a new award.
- **A person submits twice.** Both submissions carry one claim ID. The evaluate-first route sends the stored key and body. In the grant-first route, the second insert fails, so no second trial or job starts, and the reply comes from the trial's actual state.
- **A claim closes.** A non-retryable error, a skipped evaluation or a `not_granted` report that lands closes the claim. The old page then gets a `409` and asks for a reload, and the reload issues a new claim ID. See [Re-evaluating a `claim_id`](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#re-evaluating-a-claim_id).
- **A new skip reason appears.** Every skip takes the same path, and the reason goes to your alert and review as text.
- **An event type you don't handle arrives.** It's verified and answered with `204`, and the handler ignores it.
- **Events arrive out of order.** The handler acts on the `result` each event carries.
- **Your endpoint is down.** A failed delivery is retried for 12 hours. After that, send it again from the endpoint's delivery log in the dashboard. A late `granted` report is still [accepted](https://docs.abusezero.com/docs/api-reference/outcomes?utm_source=github&utm_medium=readme#allowed-changes) from `outcome_unknown`.
- **You rotate the signing secret.** For 24 hours, every request is signed with both secrets. Call `verify_abusezero_webhook` with the new secret, and if that raises `ValueError`, with the previous one. See [Rotate the signing secret](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#rotate-the-signing-secret).
- **A request is over the limits.** Both routes refuse it with the reload message, before anything is granted or evaluated. See [the `request` object](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#the-request-object).
- **A visitor declines consent.** When your consent tool kept the script from loading, the page sends `unavailable:not_loaded`. When the visitor withdraws consent after the page loads, the [`consent`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#consent) callback resolves to `false`, and the token is `unavailable:consent_declined`. Your server sends either one unchanged, and the evaluation still runs.
- **A visitor withdraws consent.** Your consent tool's event calls `forgetBrowser()`, which removes what the SDK stored in that browser. Claim history already recorded in your workspace stays.
- **A blocker or a network rule stops the script.** The page sends `unavailable:not_loaded`, and the evaluation still runs.
- **Your server can't be reached.** The page shows a try-again message.

## Before you use this in production

- Ship one of the two routes, and remove `claim_uses_route`. Choose grant first only for a benefit you can [take back in full](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step).
- Replace every stand-in in `your_app.py`. The grant and the job have to commit together, and the job has to start at once.
- Use a restricted key with only the [scopes](https://docs.abusezero.com/docs/api-reference/authentication?utm_source=github&utm_medium=readme#scopes) your service calls. The routes and jobs need `operations:general`. Only creating a benefit needs `operations:configuration`.
- Send [every identifier you have](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme), and the visitor's real IP address.
- List your sites for [browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#list-your-sites-step).
- For grant first, add a [webhook endpoint](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#add-an-endpoint-step) for `evaluation.completed`, limited to this benefit.
- Decide what a skipped claim gets. See [Handle skipped evaluations](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#handle-skipped-evaluations-step).
- Keep the `X-Request-ID` of every call in your logs, and make sure your team can read `reason.code`.

Then work through the [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme).

<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Ruby referral reward developer notes

Read this before you copy the sample into your own app. [GUIDE.md](GUIDE.md) explains what the code does. These notes explain what to change and why the code is written this way.

## Replace the stand-ins

Everything in `app/support/your_app.rb` stands in for your own code and keeps its state in `Rails.cache`. Everything else in the sample is meant to carry over with few changes.

| Stand-in | What it stands in for | Replace it with |
|---|---|---|
| `signed_in_user` | Your signed-in user. | Your authentication's user, with its ID, its email and whether your app verified the address. It reads `Current.user`, as Rails' authentication generator sets it. |
| `claim_for`, `find_claim`, `find_claim_by_id`, `release_claim` | Your claims table. | A table with one open claim per person who signed up through a referral link, recording which route each claim used and who shared the link. |
| `save_claim_attempt` | Your storage for the first attempt. | A write in the same table, with the key and input stored together. Delete it with the claim, because it holds personal data. |
| `add_reward`, `reward_status`, `take_back_reward` | Your reward balances. | Ledger rows in your database, with a unique constraint on the claim ID, for the new account and the account that shared the link. `take_back_reward` returns `false` when part of either reward was already withdrawn. |
| `review_claim` | Your review process. | The place your team reviews claims. |
| `alert_workspace_owner` | Your alerting. | The alert your workspace owner reads. |
| `notify_user` | Your email or in-app notice. | Your own notice, sent once per key. |
| `event_handled?`, `mark_event_handled` | Your storage for finished event IDs. | A table of event IDs, written after the work. |
| `NOT_AVAILABLE_MESSAGE` | Your copy for a denied claim. | Your own wording, still neutral and the same for every deny. |
| `store_signing_secret` | Your secret store. | A write to the store your app reads `ABUSEZERO_WEBHOOK_SECRET` from. It writes the secret to a new file that only your user can read. |

`consentTool` in `app/views/referral_rewards/show.html.erb` is your consent tool. The page uses two parts of it: its check for a purpose, and its event for a withdrawn consent. Use your tool's own names for both, and the purpose your tool lists the AbuseZero browser SDK under.

`APP_ORIGIN` is your app's origin, the HTTPS address people open your app at, with no path or trailing slash. The routes build each incoming request's URL from it, and the setup script adds the webhook endpoint at that origin followed by `/webhooks/abusezero`. The endpoint's URL must be HTTPS on a public host name.

`AbuseZeroClients` reads `ABUSEZERO_SECRET_KEY` from the environment. `ReferralRewardsController` reads `ABUSEZERO_PUBLISHABLE_KEY`, and `AbusezeroWebhooksController` reads `ABUSEZERO_WEBHOOK_SECRET` and, during a rotation, `ABUSEZERO_WEBHOOK_SECRET_PREVIOUS`. Load them the way your project loads its other secrets.

## Integration decisions

**Your app ships one of these routes.** Both are here so you can compare them. One pattern per claim: `find_claim` records which route a claim used, and the other route gets the reload message.

**Evaluate first, because a reward can be withdrawn.** A reward added before the result can be withdrawn before a deny arrives, so the grant-first route can only take back what's left. Evaluating first adds nothing until AbuseZero allows the claim.

**Both sides get the reward, and only the new account is evaluated.** The claim belongs to the person who signed up through the link. The evaluation describes them, and its result decides both rewards, because an account made to collect a reward pays the person who shared the link too.

**Two clients, two `outage` settings.** `outage` decides what `evaluate` returns when AbuseZero can't be reached. The route client uses `"deny"`: a reward can be withdrawn at once, so nothing is added during an outage, and the person tries again later. The job client uses `"throw"`: no one is waiting, so the job runs again instead of deciding the claim locally. Rate limits are always raised, whatever the setting. [Choose your outage behavior](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#choose-your-outage-behavior-step) compares all three settings.

**One client of each per thread.** A client sends one request at a time, so each server or job thread creates its own on first use, as the [Ruby SDK](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme#evaluate-and-report-a-grant) recommends, and reuses it for the life of the thread. Jobs carry only the claim ID, so their arguments never hold your key.

**The server issues the claim ID.** One claim ID per award. The page renders it, and the page sends it back with the device token, because the browser's `claimId` and the evaluation's `claim_id` have to be the same value. The routes confirm the claim belongs to the signed-in person, because the value comes back from the browser. A [claim ID used for a different user](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#re-evaluating-a-claim_id) returns `CLAIM_CONFLICT`.

**The first attempt is stored.** The idempotency key is `evaluate:<claim id>` and the outcome key is `outcome:<evaluation id>:<outcome>`. The same key with a different body returns `IDEMPOTENCY_CONFLICT`. A later submission can differ from the first, so the routes store the first attempt, and the route and the job send it every time.

**A released claim gets a new claim ID.** The evaluate-first route releases the claim after a skip, a non-retryable error or a `not_granted` report. After a skip or a `not_granted` report, the same key can return the same answer. After a non-retryable error, the stored body would fail the same way. The next page render issues a new claim ID and a new key. Only retryable errors keep the claim, including the local outage behind `source: "local_outage"`.

**`assume_granted`.** An `allow` in this sample always leads to a reward, or to an exception the route reports. [`assume_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#choose-how-the-benefit-tracks-outcomes-step) fits that: every allowed claim counts as granted straight away, and you report only exceptions. Use `report_outcome` if adding a reward can still fail after an `allow` in the normal course of your flow.

**A local outage isn't a deny.** With `outage: "deny"`, a local outage returns `result: "deny"`. The route tests `source` first and shows a try-again message, so a person is never told the reward isn't available because of an outage. [Retries and results](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme#retries-and-results) covers the three shapes `evaluate` returns.

**Only `allow` adds the reward.** The evaluate-first route adds the reward only when `result` is `allow`, and handles any other result as a deny. The webhook job keeps the reward only on `allow`.

**One neutral message on a deny.** Act on `result`. `reason.code` is for your team. Both patterns show the same message, and the webhook job reports first and tells the person last.

**The endpoint sends only denied evaluations.** With `assume_granted`, an allowed grant-first claim needs no action, so `denied_only` keeps allowed claims' events off your route. Errors and skipped evaluations reach only the job's own response, and the job already holds the claim, so the job handles them. Each claim's result arrives once: a retried job sends the same key and gets the original evaluation back, which sends no second event.

**The reward and the job commit together.** The grant-first route adds the reward and enqueues the job in one transaction. With a job backend that keeps its jobs in your app's database, the job is written in that same transaction. With a backend in another database or service, record with the reward that the claim still needs its evaluation, and enqueue the job from that record.

**The webhook controller skips your sign-in and CSRF check.** It inherits from `ActionController::API`, which applies neither. AbuseZero signs every request instead, and `AbuseZero.verify_webhook` checks that signature over `request.raw_post`, the exact bytes AbuseZero sent.

**The signing secret is returned once.** `create_webhook_endpoint` returns it in `secret`, and the setup script stores it straight away and never logs it. Reading it again later needs `operations:management`. During a rotation, set `ABUSEZERO_WEBHOOK_SECRET_PREVIOUS` too: `AbuseZero.verify_webhook` accepts either, and skips a secret that isn't set. See [Rotate the signing secret](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#rotate-the-signing-secret).

**`unavailable:not_loaded` means the script didn't load on the page,** whether your consent tool or the browser stopped it. The page sends it like any other device token, and the evaluation still runs. When the script loaded and your consent tool's `consent` callback resolves to `false`, the token is `unavailable:consent_declined`. Whether and how you ask for consent is your decision. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

**The try-again message is for your server.** The page shows it only when your own server can't be reached. A script that didn't load never stops a claim.

**Identifiers.** Every evaluation sends everything the app has: the user ID, the email, whether your app verified it, the visitor's IP address, the user agent, the device token and the incoming request. [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme) covers each field, including the ones this sample doesn't send.

## Edge cases

- **A double click or a resubmitted form.** Both routes reuse one claim ID. `add_reward` adds the reward once per claim, and the grant-first route enqueues one job.
- **A form posted to the other route.** A claim keeps the route it used first. The other route returns the reload message.
- **A retried request while the first is still running.** AbuseZero returns `EVALUATION_PENDING`, which is retryable. The route shows its try-again message.
- **A retried job.** The evaluation returns the original result, and sends no second event.
- **A duplicate or late webhook delivery.** It carries the same event ID. The job skips an ID it finished, and `take_back_reward`, the outcome report and the notice are safe to run twice, so two deliveries handled at the same moment end the same way.
- **A webhook route that's down.** A failed delivery is retried for 12 hours. Until the event arrives, the grant-first reward stays. If your route is down for longer, send the failed deliveries again from **Developers → API & Webhooks → Webhooks**.
- **A report that fails after a reward that couldn't be added.** A retryable error keeps the claim. The next attempt gets the original `allow` and tries the reward again.
- **A person who leaves after an outage.** Nothing was added, so there's nothing to reconcile.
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
- Every place a person can receive a referral reward evaluates the claim.
- Your trusted proxies are set, so `request.remote_ip` is the visitor's address.
- The reward and the job share one real transaction.
- The webhook route reads `ABUSEZERO_WEBHOOK_SECRET` from your environment, and replies within 10 seconds.
- Your logs keep the request ID of every failed AbuseZero call, and your team can see `reason.code`.

<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Ruby referral reward guide

This guide follows the sample in the order the code runs: the setup, what both routes share, the evaluate-first route, then the grant-first route with its job and its webhook. [What happens on each result](#what-happens-on-each-result) puts every result side by side.

## Set up the benefit and the webhook endpoint

`script/set_up_abusezero.rb` runs inside your Rails app. It creates the benefit with `create_benefit`. A workspace needs it once, and the key it uses needs the `operations:configuration` scope. Every evaluation then refers to the benefit by its `key`.

```ruby
"config" => {
  "eligibility" => { "kind" => "once" },
  # Every allowed claim counts as granted straight away, and you report only exceptions.
  "outcome_tracking" => "assume_granted"
}
```

With [`assume_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#choose-how-the-benefit-tracks-outcomes-step), an allowed claim counts as granted straight away. Your app reports only exceptions: `not_granted` when an allowed reward couldn't be added, and a grant after a deny when part of a taken-back reward was already withdrawn. See [Benefit configuration](https://docs.abusezero.com/docs/api-reference/benefits?utm_source=github&utm_medium=readme#benefit-configuration).

The script then adds a [webhook endpoint](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#add-a-webhook-endpoint) for `evaluation.completed`, limited to the new benefit and to denied evaluations.

```ruby
endpoint = abusezero.create_webhook_endpoint({
  # The endpoint's URL must be HTTPS on a public host name.
  "url" => "#{ENV.fetch("APP_ORIGIN")}/webhooks/abusezero",
  "events" => ["evaluation.completed"],
  # Limited to this benefit, so other benefits' events never reach this route. An allow needs no
  # action, so the endpoint sends only denied evaluations.
  "benefit_ids" => [benefit["id"]],
  "denied_only" => true
}, idempotency_key: "create-webhook-endpoint-referral-reward")
```

The response carries the endpoint's signing secret, `secret`, once. The script stores it straight away and never logs it. Your app reads it as `ABUSEZERO_WEBHOOK_SECRET`. Reading it again later needs `operations:management`. See [Show the signing secret](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#show-the-signing-secret).

## What both routes share

### Create the clients

`AbuseZeroClients` creates two clients with one key, because the right `outage` behavior depends on who is waiting.

```ruby
def route_client
  Thread.current.thread_variable_get(:abusezero_route) ||
    Thread.current.thread_variable_set(:abusezero_route, connect("deny"))
end
```

```ruby
def job_client
  Thread.current.thread_variable_get(:abusezero_job) ||
    Thread.current.thread_variable_set(:abusezero_job, connect("throw"))
end
```

The route client serves the evaluate-first route. A person is waiting, and a reward can be withdrawn at once, so with `"deny"` nothing is added until AbuseZero answers. The job client serves the jobs and the setup script. No one is waiting on a job, so it runs again instead of deciding the claim locally. See [Retries and results](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme#retries-and-results).

A client sends one request at a time, so each server or job thread gets its own of each, created on first use and reused for the life of the thread.

### Issue the claim ID

`show` in `referral_rewards_controller.rb` issues the claim ID and renders it into the page. Only a person who signed up through a referral link has a claim. One claim ID per award, so a reloaded page gets the same one until the claim is released. See [Assign a stable claim ID](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme#assign-a-stable-claim-id-step).

```ruby
claim = YourApp.claim_for(YourApp.signed_in_user)
```

### Collect the device token

`app/views/referral_rewards/show.html.erb` loads the [standalone browser script](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#standalone-browser-script) when your consent tool allows it. With the publishable key in its address, the script reports in by itself. When the person claims the reward, the page calls `observe()` with the claim ID and posts the claim ID and the device token, with Rails' CSRF token in the `X-CSRF-Token` header.

```js
const { deviceToken } = await loaded.observe({
  key: "<%= @publishable_key %>",
  claimId,
  consent: () => consentTool.allows("security"),
});
```

`observe()` never throws. Its token goes to your server whatever its status, and AbuseZero evaluates the claim with everything else it received. See [The observation](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#the-observation).

### Respect consent

`consentTool` stands for your consent tool. The page uses its check for a purpose and its event for a withdrawn consent.

- **The script loads only with consent.** `sdk` resolves to `null` when the script didn't load on the page: your consent tool kept it from loading, or the browser couldn't fetch it. The page then sends `unavailable:not_loaded`.
- **Consent is checked for each claim.** The `consent` callback runs again when the person claims the reward. When it resolves to `false`, the SDK sends no browser data for the claim, and the device token is `unavailable:consent_declined`.
- **A withdrawn consent forgets the browser.** `forgetBrowser()` removes what the SDK stored in the browser.

See [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme).

### Build the evaluation input

`ReferralClaims.attempt` builds what one claim sends: its idempotency key, `evaluate:<claim id>`, and the evaluation input. It's built while the request that carries the claim is in hand, so a job can send it later with the visitor's details instead of your server's.

```ruby
input = {
  "benefit" => BENEFIT_KEY,
  "claim_id" => claim_id,
  "subject" => {
    "external_id" => user.id.to_s,
    "email" => user.email,
    # True only when your app has verified the address.
    "email_verified" => user.email_verified
  },
  # The token the page sent, unchanged: the one the AbuseZero browser SDK returned, whatever its
  # status, or unavailable:not_loaded when the script didn't load on the page.
  "identifiers" => { "device_token" => device_token },
  "request" => incoming
}
```

- **`context.ip`** comes from `request.remote_ip`. Set your trusted proxies, so it's the visitor's address and not your proxy's. See [Send the IP address](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme#send-the-ip-address-step).
- **`context.user_agent`** is the visitor's user agent, up to 512 characters.
- **`request`** comes from `AbuseZero.incoming_request`, which leaves out credential headers, such as `Cookie` and the page's CSRF token, before the attempt is stored with the claim. Its URL starts with `APP_ORIGIN`, so it never comes from a header the visitor sent. See [Incoming requests and identifiers](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme#incoming-requests-and-identifiers).

## Evaluate first

`evaluate_first` in `referral_rewards_controller.rb` evaluates the claim, then adds the reward only on `allow`.

### 1. Confirm the claim

The claim ID comes back from the browser. The route accepts only one issued to this person, on the route this claim started on, and only values the evaluation accepts. Anything else gets "Reload this page and try again."

### 2. Store the first attempt

A retry must send the same idempotency key with the same body. A later submission can differ from the first, so the route stores the first attempt and sends it every time. See [Reuse the idempotency key on every retry](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reuse-the-idempotency-key-on-every-retry-step).

```ruby
attempt = YourApp.save_claim_attempt(claim, ReferralClaims.attempt(request, user, claim.id, params[:device_token]))
```

### 3. Evaluate the claim

```ruby
evaluation = abusezero.evaluate(attempt["input"], idempotency_key: attempt["key"])
```

`evaluate` returns a hash in one of three shapes: evaluated, skipped or a local outage. The route checks `status`, then `source`, before it reads `result`. A failed call raises an `AbuseZero::Error`.

### 4. Handle a skipped evaluation

A skipped evaluation means the workspace couldn't run it, so AbuseZero decided nothing. Nothing is added. The route alerts the workspace owner, and releases the claim, because the same key can return the same skip. The next page render issues a new claim ID. See [Skipped evaluations](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#skipped-evaluations).

### 5. Handle a local outage

`source: "local_outage"` means AbuseZero couldn't be reached, and the route client's `"deny"` setting answered. It isn't a decision about the person, so the route tests for it before reading `result`, and asks the person to try again in a minute. Nothing is added. Trying again sends the stored key and body, and returns AbuseZero's own result.

### 6. Handle a deny

Nothing is added. The route acts on `result` and shows one neutral message. The reason code is logged for your team, and the person never sees it. See [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme).

### 7. Add the reward on allow

```ruby
ActiveRecord::Base.transaction { YourApp.add_reward(claim) }
```

`add_reward` adds the reward to the new account and to the account that shared the link, once per claim ID. A replayed `allow` after an earlier attempt added it changes nothing. This benefit uses `assume_granted`, so a grant needs no report.

### 8. Report a reward that couldn't be added

```ruby
ReferralClaims.report_outcome(abusezero, evaluation["id"], "not_granted", NOT_GRANTED_REASON)
```

`not_granted` stops the claim counting, so the person can claim again. The same key would return this allow again, so the claim is released and the next page render issues a new claim ID. See [Report a benefit you didn't grant](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-benefit-you-didnt-grant-step).

### 9. Handle errors

`call_failed` handles every failed call. A retryable error, a rate limit included, keeps the claim, and the person can try again in a minute with the same key and body. A non-retryable error, such as an invalid request, would fail the same way again, so the route releases the claim. Both are logged with their code and request ID. See [Ruby SDK errors](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme#ruby-sdk-errors).

## Grant first

`grant_first` in `referral_rewards_controller.rb` adds the reward at once. A background job evaluates the claim, and the webhook applies a deny.

### 1. Confirm the claim and store the request details

The route confirms the claim as the evaluate-first route does, then stores the attempt with the claim. The IP address, user agent and incoming request come from this request. In the job, they would be your server's.

### 2. Save the reward and the job together

```ruby
added = ActiveRecord::Base.transaction do
  YourApp.add_reward(claim).tap { |added_now| EvaluateReferralClaimJob.perform_later(claim.id) if added_now }
end
```

Every reward you add is evaluated. The reward is added once per claim ID, so a resubmitted form adds no second reward and no second job. The device token is short-lived, so the job runs as soon as a worker is free. See [Grant the benefit and start the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#grant-the-benefit-and-start-the-job-step).

### 3. Evaluate in the job

`EvaluateReferralClaimJob` sends the stored key and body with the job client. See [Evaluate the claim in the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#evaluate-the-claim-in-the-job-step).

```ruby
evaluation = abusezero.evaluate(attempt["input"], idempotency_key: attempt["key"])
```

### 4. Handle errors and skipped evaluations in the job

Errors and skipped evaluations reach only the job, so it handles them.

- **A retryable error** is raised again, so `retry_on` runs the job again with the same key. A retry never runs or bills a second evaluation.
- **A non-retryable error** takes back what's left of the reward and sends the claim to your review. No result will arrive for this claim.
- **A skipped evaluation** alerts the workspace owner. The reward stays, and the claim goes to your review. See [Handle skipped evaluations](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#handle-skipped-evaluations-step).
- **Every attempt failing** sends the claim to your review, from the `retry_on` block.

### 5. Check the webhook

`AbusezeroWebhooksController` passes the raw body and the headers to `AbuseZero.verify_webhook`, with the current and the previous signing secret. The call checks the signature against the exact bytes AbuseZero sent and refuses a request more than 5 minutes old. Anything that fails gets a `400`. See [Credentials, public calls and webhooks](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme#credentials-public-calls-and-webhooks).

```ruby
event = AbuseZero.verify_webhook(
  payload: request.raw_post,
  headers: ReferralClaims.headers_of(request),
  secret: [ENV.fetch("ABUSEZERO_WEBHOOK_SECRET"), ENV["ABUSEZERO_WEBHOOK_SECRET_PREVIOUS"]]
)
```

The controller inherits from `ActionController::API`, so neither your sign-in nor Rails' CSRF check applies to it. AbuseZero signs every request, and the controller checks that signature. It queues the event and replies with a `204` straight away. Other event types get the same reply, because new types can be added within v1. See [Reply quickly, then process](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#reply-quickly-then-process-step).

### 6. Skip test events and duplicates

`HandleAbusezeroEventJob` skips test events, whose data is a sample. Delivery is at least once, and a repeat carries the same event ID, so the job skips IDs it already handled. It records the ID after the work, so an event that fails partway runs again. See [Skip duplicates](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#skip-duplicates-step).

### 7. Take the reward back on deny

The job finds the claim by the `claim_id` you sent, and applies only grant-first claims. Act on `result`. The job logs the reason code with the evaluation ID and takes back what's left of the reward in both accounts. See [Act on results from a webhook](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#act-on-results-from-a-webhook).

```ruby
record_partly_withdrawn(claim, evaluation) unless YourApp.take_back_reward(claim.id)
```

When all of it comes back, a denied evaluation has no outcome and there's nothing to report. When part of it was already withdrawn, the job [records a grant after a deny](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#record-a-grant-after-a-deny-step), so the claim counts in your claim history like any granted claim.

```ruby
conflicts = ReferralClaims.report_outcome(abusezero, evaluation["id"], "granted", PARTLY_WITHDRAWN_REASON)
```

Every step is safe to run again, and the once key keeps the notice to one, so telling the person comes last, with one neutral message.

### Reports and conflicts

`ReferralClaims.report_outcome` reports with the key `outcome:<evaluation id>:<outcome>`, so the same outcome reported again changes nothing. A report can list `conflicts`: outcomes recorded in the meantime that share identifiers with this claim. The job sends them to your review. See [Check for conflicts](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#check-for-conflicts-step).

## What happens on each result

| Result | Evaluate first | Grant first |
|---|---|---|
| `allow` | The reward is added to both accounts. Nothing to report. | The reward stays. The endpoint sends no event. |
| `allow`, and the reward couldn't be added | Reports `not_granted` with a reason and releases the claim. The person reloads and tries again with a new claim ID. | Doesn't apply: the reward comes before the evaluation. |
| `deny` | Nothing is added. One neutral message. The reason code is logged. | What's left of the reward is taken back. If part was withdrawn, records a grant after a deny, with a reason. One neutral message, sent last. The reason code is logged. |
| Skipped | Nothing is added. Alerts the workspace owner and releases the claim. The person reloads and tries again with a new claim ID. | The reward stays. Alerts the workspace owner and sends the claim to your review. |
| `local_outage` | Nothing is added. The person can try again, with the same key and body. | Doesn't happen with `outage: "throw"`. |
| Retryable error | Nothing is added. Logged. The person can try again, with the same key and body. | The job runs again, with the same key. |
| Non-retryable error | Nothing is added. Logged. Releases the claim. The person reloads and tries again with a new claim ID. | What's left of the reward is taken back, and the claim goes to your review. |

For what to replace and why the code works this way, see [NOTES.md](NOTES.md).

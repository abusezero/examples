<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# PHP paid trial guide

This guide follows the sample in the order the code runs: the setup, what both routes share, the evaluate-first route with its outage path, then the grant-first route with its job and its webhook. [What happens on each result](#what-happens-on-each-result) puts every result side by side.

## Set up the benefit and the webhook endpoint

`app/Console/Commands/SetUpAbuseZero.php` is an Artisan command. It creates the benefit with `createBenefit()`. A workspace needs it once, and the key it uses needs the `operations:configuration` scope. Every evaluation then refers to the benefit by its `key`.

```php
'config' => [
    'eligibility' => ['kind' => 'once'],
    // The fee is charged after the evaluation, and a payment can be declined. With
    // report_outcome, an allowed claim waits for your report: granted once the trial
    // starts, or not_granted when the payment is declined.
    'outcome_tracking' => 'report_outcome',
    // A claim whose report never arrives keeps counting, so a lost report never lets
    // the same person claim again.
    'missing_outcome_behavior' => 'hold_eligibility',
],
```

With [`report_outcome`](https://docs.abusezero.com/docs/concepts/outcomes?utm_source=github&utm_medium=readme#tracking-models), an allowed claim starts as `awaiting_outcome`, and your app reports `granted` or `not_granted` by the evaluation's `outcome.due_at`. Delivery here depends on a payment, so this is the model that fits.

The command then adds a [webhook endpoint](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#add-a-webhook-endpoint) for `evaluation.completed`, limited to the new benefit.

```php
$endpoint = $abusezero->createWebhookEndpoint([
    'url' => $webhookUrl,
    'events' => ['evaluation.completed'],
    // Limited to this benefit, so other benefits' events never reach this route.
    'benefit_ids' => [$benefit['id']],
], idempotencyKey: 'create-webhook-endpoint-intro-trial');
```

The response carries the endpoint's signing secret, `secret`, once. The command stores it straight away and never logs it. Your app reads it as `ABUSEZERO_WEBHOOK_SECRET`. Reading it again later needs `operations:management`. See [Show the signing secret](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#show-the-signing-secret).

## What both routes share

### Create the clients

`AbuseZeroServiceProvider` registers two clients with one key, because the right `outage` behavior depends on who is waiting.

```php
$this->app->singleton(Client::class, fn () => new Client([
    'key' => config('abusezero.key'),
    'outage' => 'throw',
]));
```

```php
$this->app->singleton('abusezero.route', fn () => new Client([
    'key' => config('abusezero.key'),
    'outage' => 'allow',
]));
$this->app->when(IntroTrialController::class)
    ->needs(Client::class)
    ->give(fn (Application $app) => $app->make('abusezero.route'));
```

The first is the job client, and the one anything that asks for a `Client` receives: the jobs and the setup command. No one is waiting on a job, so it runs again instead of deciding the claim locally. The second is the route client, which only `IntroTrialController` receives. A person is waiting to pay for a trial that can be taken back in full, so the trial starts during an outage, and a job settles the claim afterwards. See [The `outage` option](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme#the-outage-option).

A client holds your key and can't be serialized, so no job carries one. Each job asks for the job client in its `handle` method. A queue worker runs for a long time, so the provider closes its client when the worker stops.

### Issue the claim ID

`show` in `IntroTrialController.php` issues the claim ID and renders it into the page. One claim ID per award, so a reloaded page gets the same one until the claim is released. See [Assign a stable claim ID](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme#assign-a-stable-claim-id-step).

```php
$claim = YourApp::claimFor((string) $request->user()->getAuthIdentifier());
```

### Collect the device token

`resources/views/intro-trial.blade.php` loads the [standalone browser script](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#standalone-browser-script) when your consent tool allows it. With the publishable key in its address, the script reports in by itself. When the person starts the trial, the page calls `observe()` with the claim ID and posts the claim ID and the device token, with Laravel's CSRF token in the `X-CSRF-TOKEN` header.

```js
const { deviceToken } = await loaded.observe({
  key: "{{ $publishableKey }}",
  claimId,
  consent: () => consentTool.allows("security"),
});
```

`observe()` never throws. Its token goes to your server whatever its status, and AbuseZero evaluates the claim with everything else it received. See [The observation](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#the-observation).

### Respect consent

`consentTool` stands for your consent tool. The page uses its check for a purpose and its event for a withdrawn consent.

- **The script loads only with consent.** `sdk` resolves to `null` when the script didn't load on the page: your consent tool kept it from loading, or the browser couldn't fetch it. The page then sends `unavailable:not_loaded`.
- **Consent is checked for each claim.** The `consent` callback runs again when the person starts the trial. When it resolves to `false`, the SDK sends no browser data for the claim, and the device token is `unavailable:consent_declined`.
- **A withdrawn consent forgets the browser.** `forgetBrowser()` removes what the SDK stored in the browser.

See [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme).

### Build the evaluation input

`TrialClaims::attempt()` builds what one claim sends: its idempotency key, `evaluate:<claim id>`, and the evaluation input. It's built while the request that carries the claim is in hand, so a job can send it later with the visitor's details instead of your server's.

```php
$input = [
    'benefit' => self::BENEFIT_KEY,
    'claim_id' => $claimId,
    'subject' => [
        'external_id' => (string) $user->getAuthIdentifier(),
        'email' => $user->email,
        // True only when your app has verified the address.
        'email_verified' => $user->hasVerifiedEmail(),
    ],
    'identifiers' => ['device_token' => $deviceToken],
    'request' => [
        'method' => $request->method(),
        'url' => rtrim((string) config('app.url'), '/') . $request->getRequestUri(),
        'headers' => $headers,
    ],
];
```

- **`context.ip`** comes from `$request->ip()`. Set Laravel's trusted proxies, so it's the visitor's address and not your proxy's. See [Send the IP address](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme#send-the-ip-address-step).
- **`context.user_agent`** is the visitor's user agent, up to 512 characters.
- **`request`** is the [incoming request](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme#send-the-incoming-request). Its URL starts with your app's URL setting, so it never comes from a header the visitor sent. Credential headers and the page's CSRF token are left out before the attempt is stored with the claim.

## Evaluate first

`evaluateFirst` in `IntroTrialController.php` evaluates the claim, then charges the fee and starts the trial only on `allow`.

### 1. Confirm the claim

The claim ID comes back from the browser. The route accepts only one issued to this person, on the route this claim started on, and only values the evaluation accepts. Anything else gets "Reload this page and try again."

### 2. Store the first attempt

A retry must send the same idempotency key with the same body. A later submission can differ from the first, so the route stores the first attempt and sends it every time.

```php
$attempt = YourApp::saveClaimAttempt($claim, TrialClaims::attempt($request, $claimId, $deviceToken));
```

### 3. Evaluate the claim

```php
$evaluation = $this->abusezero->evaluate($attempt['input'], idempotencyKey: $attempt['key']);
```

`evaluate()` returns an array in one of three shapes: evaluated, skipped or a local outage. The route checks `status`, then `source`, before it reads `result`. See [Results](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme#results).

### 4. Handle a skipped evaluation

A skipped evaluation means the workspace couldn't run it, so AbuseZero decided nothing. Nothing is charged. The route alerts the workspace owner, and releases the claim, because the same key can return the same skip. The next page render issues a new claim ID. See [Handle skipped evaluations](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#handle-skipped-evaluations-step).

### 5. Handle a local outage

`source: "local_outage"` means AbuseZero couldn't be reached, and the route client's `"allow"` setting answered. It isn't a decision about the person. `startDuringOutage` charges the fee, starts the trial and queues `EvaluateTrialClaim` with `startedDuringOutage: true`, in one transaction.

```php
if (YourApp::markStartedBeforeResult($claim['id'], 'outage')) {
    EvaluateTrialClaim::dispatch($claim['id'], startedDuringOutage: true);
}
```

The job sends the stored key and body again once AbuseZero answers. If the first request did reach AbuseZero, the job gets that original result. Otherwise, the claim is evaluated then. The job acts on the result itself, because the first request's webhook event may have arrived before the claim was marked. See [Reconcile local decisions](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reconcile-local-decisions-step).

The job runs even when the payment was declined. If AbuseZero allowed the claim, it then reports `not_granted`, so the claim stops counting.

### 6. Handle a deny

Nothing is charged. The route acts on `result` and shows one neutral message. The reason code is logged for your team, and the person never sees it.

### 7. Charge the fee and start the trial on allow

```php
YourApp::startTrial($userId, $claimId);
ReportTrialOutcome::dispatch($claimId, $evaluation['id'], 'granted');
```

The fee is charged once per claim ID, and the trial starts once per claim ID, so a retried request charges and starts nothing twice. `ReportTrialOutcome` reports `granted` on the evaluation. See [Report a granted benefit](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-granted-benefit-step).

### 8. Handle a declined payment

```php
ReportTrialOutcome::dispatch($claimId, $evaluation['id'], 'not_granted', TrialClaims::FEE_DECLINED_REASON);
YourApp::releaseClaim($claim);
```

`not_granted` stops the claim counting, so the person can claim again. The same key would return this allow again, so the claim is released and the next page render issues a new claim ID. When the payment's result isn't known yet, the route asks the person to try again in a minute and keeps the claim. See [Report a benefit you didn't grant](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-benefit-you-didnt-grant-step).

### 9. Handle errors

With `outage: "allow"`, a rate limit is the only retryable error the route sees. The person can try again in a minute, with the same key and body. A non-retryable error, such as an invalid request, would fail the same way again, so the route releases the claim. Both are logged with their code and request ID. See [PHP SDK errors](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme#php-sdk-errors).

## Grant first

`grantFirst` in `IntroTrialController.php` charges the fee and starts the trial at once. A queued job evaluates the claim, and the webhook applies the result.

### 1. Confirm the claim and store the request details

The route confirms the claim as the evaluate-first route does, then stores the attempt with the claim. The IP address, user agent and incoming request come from this request. In the job, an address read from the connection would be your server's.

### 2. Charge the fee

A declined payment starts nothing, so there's nothing to evaluate. The route releases the claim, and the next page render issues a new claim ID for the next payment.

### 3. Save the trial and the job together

```php
$started = DB::transaction(function () use ($userId, $claimId) {
    if (! YourApp::startTrial($userId, $claimId)) {
        return false;
    }
    YourApp::markStartedBeforeResult($claimId, 'grant-first');
    EvaluateTrialClaim::dispatch($claimId);

    return true;
});
```

Every trial you start is evaluated. With a queue connection that keeps its jobs in your app's database, the job is written in the same transaction. The trial starts once per claim ID, so a resubmitted form starts no second trial and no second job. The device token is short-lived, so the job runs as soon as a worker is free. See [Grant the benefit and start the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#grant-the-benefit-and-start-the-job-step).

### 4. Evaluate in the job

`EvaluateTrialClaim` sends the stored key and body with the job client. Laravel runs the job again, after its backoff, when it throws.

```php
$evaluation = $abusezero->evaluate($attempt['input'], idempotencyKey: $attempt['key']);
```

### 5. Handle errors and skipped evaluations in the job

Errors and skipped evaluations reach only the job, so it handles them.

- **A retryable error** throws, so the job runs again with the same key. A retry never runs or bills a second evaluation.
- **A non-retryable error** sends the claim to your review. No result will arrive for this claim.
- **A skipped evaluation** alerts the workspace owner. The trial stays, and the claim goes to your review.
- **Every attempt failing** sends the claim to your review, from the job's `failed` method.

### 6. Check the webhook

`AbuseZeroWebhookController` passes the raw body and the headers to `Helpers::verifyWebhook`, with the current and the previous signing secret. The call checks the signature against the exact bytes AbuseZero sent and refuses a request more than 5 minutes old. Anything that fails gets a `400`. See [Verify webhooks](https://docs.abusezero.com/docs/tools/php-sdk?utm_source=github&utm_medium=readme#verify-webhooks).

The route takes no CSRF token, because AbuseZero signs every request and the controller checks that signature. It queues the event and replies with a `204` straight away. Other event types get the same reply, because new types can be added within v1.

### 7. Skip test events and duplicates

`HandleAbuseZeroEvent` skips test events, whose data is a sample. Delivery is at least once, and a repeat carries the same event ID, so the job skips IDs it already handled. It records the ID after the work, so an event that fails partway runs again. See [Skip duplicates](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#skip-duplicates-step).

### 8. Report the grant on allow

The job finds the claim by the `claim_id` you sent, and applies only grant-first claims. On `allow`, the trial stays, and `ReportTrialOutcome` reports `granted`.

### 9. Refund and end the trial on deny

```php
YourApp::refundTrialFee($claimId);
YourApp::endTrial($claimId);
YourApp::notifyUser(YourApp::claim($claimId)['user'], YourApp::NOT_AVAILABLE_MESSAGE, "trial-denied:{$claimId}");
```

The whole benefit comes back, so a denied evaluation has no outcome, and there's nothing to report. Every step is safe to run again, and the once key keeps the notice to one, so telling the person comes last, with one neutral message. See [Take the benefit back on deny](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#take-the-benefit-back-on-deny-step).

### Reports and conflicts

`ReportTrialOutcome` reports with the key `outcome:<evaluation id>:<outcome>`, so a retried job, or the same outcome reported again, changes nothing. If a report lists `conflicts`, the job sends them to your review. See [Check for conflicts](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#check-for-conflicts-step).

## What happens on each result

| Result | Evaluate first | Grant first |
|---|---|---|
| `allow` | The fee is charged and the trial starts. Reports `granted`. | The trial stays. Reports `granted`. |
| `allow`, and the payment is declined | Reports `not_granted` with a reason and releases the claim. The person reloads and tries again with a new claim ID. | Doesn't apply: the payment comes before the evaluation. |
| `deny` | Nothing is charged. One neutral message. The reason code is logged. | The fee is refunded and the trial ends. Nothing to report. One neutral message, sent last. The reason code is logged. |
| Skipped | Nothing is charged. Alerts the workspace owner and releases the claim. The person reloads and tries again with a new claim ID. | The trial stays. Alerts the workspace owner and sends the claim to your review. |
| `local_outage` | The fee is charged and the trial starts. A job evaluates the claim with the same key and body, then reports or takes the trial back. | Doesn't happen with `outage: "throw"`. |
| Retryable error | Nothing is charged. Logged. The person can try again, with the same key and body. | The job runs again, with the same key. |
| Non-retryable error | Nothing is charged. Logged. Releases the claim. The person reloads and tries again with a new claim ID. | The trial stays, and the claim goes to your review. |

For what to replace and why the code works this way, see [NOTES.md](NOTES.md).

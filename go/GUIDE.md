<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Go API credits guide

This guide follows the sample in the order the code runs: the setup, what both routes share, the evaluate-first route, then the grant-first route with its job and its webhook. [What happens on each result](#what-happens-on-each-result) puts every result side by side.

## Set up the benefit and the webhook endpoint

`cmd/setup/main.go` creates the benefit with `CreateBenefit`. A workspace needs it once, and the key it uses needs the `operations:configuration` scope. Every evaluation then refers to the benefit by its `Key`.

```go
Name:           "API credits",
Key:            benefitKey,
PolicyKey:      "balanced",
ProtectionMode: "protect",
Config: abusezero.BenefitsCreateInputConfig{
	Eligibility: abusezero.Some[any](map[string]any{"kind": "once"}),
	// An allow always leads to a grant, so every allowed claim counts as granted at once and
	// the routes report only exceptions.
	OutcomeTracking: abusezero.Some("assume_granted"),
},
```

With [`assume_granted`](https://docs.abusezero.com/docs/api-reference/benefits?utm_source=github&utm_medium=readme#benefit-configuration), an allowed claim counts as granted at once, and you report only exceptions.

The benefit's ID comes back in the response's `Extra`, as raw JSON. The program decodes it with `encoding/json`, then adds a [webhook endpoint](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#add-a-webhook-endpoint) for `evaluation.completed`, limited to that benefit.

```go
endpoint, err := client.CreateWebhookEndpoint(ctx, abusezero.WebhookEndpointsCreateInput{
	URL:    origin + webhookPath,
	Events: []string{"evaluation.completed"},
	// Limited to this benefit, so other benefits' events never reach this route.
	BenefitIDs: abusezero.Some([]string{benefitID}),
}, &abusezero.CallOptions{IdempotencyKey: "create-webhook-endpoint-api-credits"})
```

The response carries the endpoint's signing secret, `Secret`, once. The program stores it straight away and never logs it. Your server reads it as `ABUSEZERO_WEBHOOK_SECRET`. Reading it again later needs `operations:management`. See [Show the signing secret](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#show-the-signing-secret).

## What both routes share

### Create the clients

`abusezero.go` creates two clients with one key, because the right `Outage` behavior depends on who is waiting. `main.go` creates both when the server starts, reuses them for every request and closes them at shutdown.

```go
return abusezero.New(abusezero.Options{Key: os.Getenv("ABUSEZERO_SECRET_KEY"), Outage: "deny"})
```

```go
return abusezero.New(abusezero.Options{Key: os.Getenv("ABUSEZERO_SECRET_KEY"), Outage: "throw"})
```

The first is the route client. A person is waiting, and API credits can be used up at once, so nothing is granted until AbuseZero answers. The second is the job client. No one is waiting, so a job runs again instead of deciding the claim locally. See [Outages](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme#outages).

### Issue the claim ID

`claimCreditsPage` in `main.go` issues the claim ID and renders it into the page. One claim ID per award, so a reloaded page gets the same one until the claim is released. See [Assign a stable claim ID](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme#assign-a-stable-claim-id-step).

```go
c := claimFor(u.ID)
```

### Collect the device token

`templates/claim_credits.html` loads the [standalone browser script](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#standalone-browser-script) only when your consent tool allows it. With the publishable key in its address, the script reports in by itself. When the person submits, the page asks for the device token and posts it with the claim ID.

```js
const sdk = consentTool.allows("security")
  ? import("https://abusezero.com/sdk/abusezero-browser-0.15.0.js?key={{.PublishableKey}}").catch(() => null)
  : Promise.resolve(null);
```

`sdk` resolves to `null` when the script didn't load on the page, whether your consent tool or the browser stopped it. `deviceTokenFor` then returns `unavailable:not_loaded`, and the page sends that like any other token. The evaluation still runs.

```js
const loaded = await sdk;
if (!loaded) return "unavailable:not_loaded";
```

When the script loaded, `observe()` returns the device token. It never throws: when there's no browser data, the token carries the reason. See [Collect browser data for the claim](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#collect-browser-data-for-the-claim-step).

The page shows its try-again message only when your own server can't be reached.

### Respect consent

The page passes a [`consent`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#consent) callback to `observe()`, because a visitor can withdraw consent after the page loads. When it resolves to `false`, the AbuseZero browser SDK sends no browser data for that claim, and the device token is `unavailable:consent_declined`.

When a visitor withdraws consent, the page calls `forgetBrowser()`, which removes what the SDK stored in that browser. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

```js
consentTool.onWithdraw(async () => (await sdk)?.forgetBrowser());
```

### Build the evaluation input

`newEvaluationAttempt` in `claim.go` builds what both routes send. [`IncomingRequest`](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme#incoming-requests-and-identifiers) takes the method, an absolute URL and the headers, and removes credential headers. The URL starts with your app's own origin, from `APP_ORIGIN`, so it never comes from a header the visitor sent.

```go
incoming, err := abusezero.IncomingRequest(r.Method, appOrigin+r.URL.RequestURI(), r.Header)
```

The IP address is the visitor's, from your trusted proxy chain, and goes in `Context` with the user agent. See [Send the IP address](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme#send-the-ip-address-step).

```go
// One key per claim, so a retry returns the original result instead of evaluating twice.
IdempotencyKey: "evaluate:" + claimID,
Input: abusezero.EvaluationsCreateInput{
	Benefit: benefitKey,
	ClaimID: claimID,
	Subject: abusezero.EvaluationsCreateInputSubject{
		ExternalID: abusezero.Some(u.ID),
		Email:      u.Email,
		// True only when your app has verified the address.
		EmailVerified: abusezero.Some(u.EmailVerified),
	},
	Context: abusezero.Some[any](details),
	// The token the page sent, unchanged: the one the AbuseZero browser SDK returned, whatever
	// its status, or unavailable:not_loaded when the script didn't load on the page.
	Identifiers: abusezero.Some(abusezero.EvaluationsCreateInputIdentifiers{DeviceToken: abusezero.Some(deviceToken)}),
	Request:     abusezero.Some(incoming),
},
```

## Evaluate first

`evaluate_first.go` adds credits only after AbuseZero returns `allow`. It uses the route client, with `Outage: "deny"`.

### 1. Confirm the claim

The claim ID comes back from the browser, so the route confirms it belongs to the signed-in user. It also records which route the claim used. One pattern per claim: the other route gets the reload message.

```go
c, ok := findClaim(body.ClaimID, u.ID, routeEvaluateFirst)
if !ok {
	writeMessage(w, http.StatusConflict, reloadMessage)
	return
}
```

### 2. Store the first attempt

A retry must send the same idempotency key with the same body. A later submission can differ from the first, so the route stores the first attempt and sends it every time. See [Reuse the idempotency key on every retry](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reuse-the-idempotency-key-on-every-retry-step).

```go
attempt = saveClaimAttempt(c, attempt)
```

### 3. Evaluate the claim

The route passes the request's context, so a person who leaves stops the call.

```go
result, err := a.routeClient.Evaluate(r.Context(), attempt.Input,
	&abusezero.CallOptions{IdempotencyKey: attempt.IdempotencyKey})
```

[`Evaluate`](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme#results) returns a `map[string]any` in one of three shapes. The route checks `status` first, then `source`, then `result`.

### 4. Handle a skipped evaluation

A [skipped evaluation](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#skipped-evaluations) means no allow or deny was decided, and your `Outage` setting doesn't apply. A reason you don't recognize is handled like any other skip. Nothing is added. The route alerts the workspace owner and releases the claim. The person reloads and tries again with a new claim ID.

```go
if evaluation["status"] == "skipped" {
	reason, _ := evaluation["reason"].(string)
	alertWorkspaceOwner(reason)
	releaseClaim(c)
	writeMessage(w, http.StatusServiceUnavailable, reloadMessage)
	return
}
```

### 5. Handle a local outage

`source: "local_outage"` means AbuseZero couldn't be reached and the client's own `Outage` setting answered. Its `result` is `deny`, but it isn't a decision about the person, so the route tests for it before it reads `result` and shows a try-again message. When the person tries again, the route sends the stored key and body, and gets AbuseZero's own result. See [Reconcile local decisions](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reconcile-local-decisions-step).

```go
if evaluation["source"] == "local_outage" {
	failure, _ := evaluation["error"].(map[string]any)
	log.Printf("AbuseZero outage: claim=%s code=%v", c.ID, failure["code"])
	writeMessage(w, http.StatusServiceUnavailable, tryAgainMessage)
	return
}
```

### 6. Handle a deny

Nothing is added. The person sees one neutral message. Act on `result`. `reason.code` is for your team, and `logDenied` logs it with the evaluation ID. [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme) lists every code.

```go
if evaluation["result"] != "allow" {
	logDenied(c.ID, evaluation)
	writeMessage(w, http.StatusForbidden, notAvailableMessage)
	return
}
```

### 7. Add the credits on allow

```go
err = transaction(func(t *tx) error {
	_, err := grantCredits(t, u.ID, c.ID)
	return err
})
```

The benefit uses `assume_granted`, so a successful grant needs no report. `grantCredits` adds credits once per claim, so a resubmitted form can't add them twice.

### 8. Handle a grant that fails

If your own ledger can't add the credits, the route first reads the ledger. An earlier attempt may have added them already, and then the route returns the success message and reports nothing. Otherwise it [reports `not_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-benefit-you-didnt-grant-step) with a reason. The claim stops counting, so the person can claim again. The same key would return the original `allow`, so the route releases the claim and the next page render issues a new claim ID.

```go
if _, err := reportOutcome(r.Context(), a.routeClient, evaluationID, "not_granted", notGrantedReason); err != nil {
	callFailed(w, c, err)
	return
}
releaseClaim(c)
```

`reportOutcome` in `abusezero.go` sends the report with the key `outcome:<evaluation id>:<outcome>`, so reporting the same outcome again changes nothing.

### 9. Handle errors

Any other failed call returns an error. `callFailed` logs its `Code` and `RequestID`, and checks `Retryable`. With `Outage: "deny"`, the only retryable error `Evaluate` still returns is a rate limit. `Outcome` can return any of them. See [Go SDK errors](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme#go-sdk-errors).

Only a retryable error keeps the claim. A non-retryable error releases it, because the stored body would fail the same way, and the person reloads and tries again with a new claim ID.

```go
if retryable(err) {
	writeMessage(w, http.StatusServiceUnavailable, tryAgainMessage)
	return
}

releaseClaim(c)
writeMessage(w, http.StatusInternalServerError, reloadMessage)
```

## Grant first

The [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step) guide recommends evaluating first for API credits, because they can be used up at once, before the job has the result.

### 1. Confirm the claim and capture the request details

`grant_first.go` confirms the claim as the evaluate-first route does and builds the evaluation input before anything is granted. The IP address, user agent and incoming request come from this request, because in the job an address read from the connection would be your server's. See [Grant the benefit and start the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#grant-the-benefit-and-start-the-job-step).

```go
attempt, err := newEvaluationAttempt(r, u, c.ID, body.DeviceToken)
if err != nil {
	writeMessage(w, http.StatusConflict, reloadMessage)
	return
}
job := creditsJob{ClaimID: c.ID, UserID: u.ID, Attempt: attempt}
```

The idempotency key is stored with the job, so every run sends the same key and body.

### 2. Save the grant and the job together

Both go into one transaction, so every claim you grant is evaluated. The job starts as soon as the transaction commits, because the device token is short-lived.

```go
added, err = grantCredits(t, u.ID, c.ID)
if err != nil || !added {
	return err
}
saveCreditsJob(t, job)
enqueue(t, "evaluate-credits:"+c.ID, func(ctx context.Context) error {
	return a.evaluateCreditsJob(ctx, job)
})
```

`grantCredits` returns `false` when this claim already added credits, so a resubmitted form adds no second grant and no second job. If the webhook already took the credits back, the route shows the same neutral message as a deny.

### 3. Evaluate in the job

`jobs.go` uses the job client, with `Outage: "throw"`, and sends the stored key and input. See [Evaluate the claim in the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#evaluate-the-claim-in-the-job-step).

```go
result, err := a.jobClient.Evaluate(ctx, job.Attempt.Input,
	&abusezero.CallOptions{IdempotencyKey: job.Attempt.IdempotencyKey})
```

Errors and skipped evaluations reach only this response, so the job handles them. Allow and deny are left to the `evaluation.completed` event. See [Act on results from a webhook](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#act-on-results-from-a-webhook).

### 4. Handle errors in the job

A retryable error returns from the job, and your queue runs it again after its backoff. The stored key means a retry never runs or bills a second evaluation. A non-retryable error removes the unused credits and sends the claim to your review. A job that reaches your queue's attempt limit goes to your review too.

```go
var apiErr *abusezero.Error
if !errors.As(err, &apiErr) || apiErr.Retryable {
	return err
}

removeUnusedCredits(job.ClaimID)
reviewClaim(job.ClaimID, apiErr.Code, apiErr.RequestID)
```

### 5. Handle a skipped evaluation

The credits are already added, so decide in advance what a skipped claim gets. This job keeps the credits, alerts the workspace owner and sends the claim to your review. See [Handle skipped evaluations](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#handle-skipped-evaluations-step).

```go
if evaluation["status"] == "skipped" {
	reason, _ := evaluation["reason"].(string)
	alertWorkspaceOwner(reason)
	reviewClaim(job.ClaimID, "skipped:"+reason, "")
	return nil
}
```

### 6. Verify the webhook

`webhooks.go` reads the request body as bytes, up to a limit, and passes it to [`VerifyWebhook`](https://docs.abusezero.com/docs/tools/go-sdk?utm_source=github&utm_medium=readme#verify-webhooks) with the original headers, the current and previous signing secrets and a 5-minute tolerance. A request that isn't from AbuseZero, was changed or is too old gets `400`.

```go
payload, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWebhookBytes))
```

```go
event, err := abusezero.VerifyWebhook(payload, r.Header, a.webhookSecrets, 300*time.Second, time.Now())
```

The route replies `204` at once and handles the event afterwards, because AbuseZero waits 10 seconds for a reply. Every other event type gets the same `204`. See [Reply quickly, then process](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#reply-quickly-then-process-step).

### 7. Skip test events and duplicates

A test event's `data` is a sample, so it never reaches your records. Delivery is at least once, and a repeat carries the same event ID. The handler skips an ID it already finished, and records the ID only after the work, so an event that fails partway runs again. See [Skip duplicates](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#skip-duplicates-step).

```go
if event["test"] == true {
	return nil
}

eventID, _ := event["id"].(string)
if eventAlreadyHandled(eventID) {
	return nil
}
```

### 8. Keep the credits on allow

`applyEvaluationResult` finds the claim by its `claim_id`. A claim with no job went through the evaluate-first route, which already acted on its result. On `allow`, the credits stay. The benefit uses `assume_granted`, so there's nothing to report.

```go
if evaluation["result"] == "allow" {
	return nil
}
```

### 9. Take the credits back on deny

Act on `result`. The handler logs the reason code with the evaluation ID and removes the unused credits. When all of them come back, a denied evaluation has no outcome and there's nothing to report. When some were already spent, the handler [records a grant after a deny](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#record-a-grant-after-a-deny-step), with a reason, so the claim counts in your claim history. It tells the person last, with one neutral message.

```go
if fullyTakenBack := removeUnusedCredits(claimID); !fullyTakenBack {
	evaluationID, _ := evaluation["id"].(string)
	conflicts, err := reportOutcome(ctx, a.jobClient, evaluationID, "granted", partlyUsedReason)
```

```go
notifyUser(job.UserID, notAvailableMessage, "credits-denied:"+claimID)
```

`reportOutcome` returns the report's `conflicts`: outcomes recorded in the meantime that share identifiers with this claim. The handler sends them to your review. See [Check for conflicts](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#check-for-conflicts-step).

## What happens on each result

| Result | Evaluate first | Grant first |
|---|---|---|
| `allow` | Credits are added. Nothing to report. | The credits stay. Nothing to report. |
| `allow`, and your own grant fails | Reports `not_granted` with a reason and releases the claim. The person reloads and tries again with a new claim ID. | Doesn't apply: the grant comes before the evaluation. |
| `deny` | Nothing is added. One neutral message. The reason code is logged. | Unused credits are removed. If some were spent, records a grant after a deny, with a reason. One neutral message, sent last. The reason code is logged. |
| Skipped | Nothing is added. Alerts the workspace owner and releases the claim. The person reloads and tries again with a new claim ID. | The credits stay. Alerts the workspace owner and sends the claim to your review. |
| `local_outage` | Nothing is added. The person can try again, with the same key and body. | Doesn't happen with `Outage: "throw"`. If the client changes, the job runs again. |
| Retryable error | Nothing is added. Logged. The person can try again, with the same key and body. | The job runs again, with the same key. |
| Non-retryable error | Nothing is added. Logged. Releases the claim. The person reloads and tries again with a new claim ID. | Removes the unused credits and sends the claim to your review. |

For what to replace and why the code works this way, see [NOTES.md](NOTES.md).

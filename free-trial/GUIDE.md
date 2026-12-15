<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Free trial guide

This guide walks through both routes in the order the code runs. Both routes protect one benefit, `pro_trial`, and send the same evaluation to the [AbuseZero REST API](https://docs.abusezero.com/docs/api-reference?utm_source=github&utm_medium=readme). Only the moment the trial starts changes.

## What both routes share

### The benefit

`create_benefit.py` creates the benefit once, with [`POST /v1/benefits`](https://docs.abusezero.com/docs/api-reference/benefits?utm_source=github&utm_medium=readme#create-a-benefit). Starting a trial can fail after an `allow`, so the benefit uses `report_outcome`.

```python
    "config": {
        "eligibility": {"kind": "once"},
        # Starting a trial can still fail after an allow, so each allowed claim
        # waits for a report from your code.
        "outcome_tracking": "report_outcome",
```

### The page

`main.py` renders `templates/start_trial.html` with a claim ID your server issued. The page loads the [standalone browser script of the AbuseZero browser SDK](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#standalone-browser-script) when your consent tool allows it. When the person submits the form, it calls [`observe`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#observe) with that claim ID and posts the claim with the token the browser SDK returns.

```js
        const { deviceToken } = await loaded.observe({
          key: "{{ publishableKey }}",
          claimId,
          consent: () => consentTool.allows("security"),
        });
```

If your server can't be reached, the page shows a try-again message.

### Consent

Collection runs by default, and your consent tool decides two things on this page. The first is whether the script loads at all. When your consent tool keeps it from loading, or the browser can't fetch it, there's no SDK to return a token, so the page sends `unavailable:not_loaded` as the device token itself.

```js
      const sdk = consentTool.allows("security")
        ? import("https://abusezero.com/sdk/abusezero-browser-0.16.0.js?key={{ publishableKey }}").catch(() => null)
        : Promise.resolve(null);
```

```js
        const loaded = await sdk;
        if (!loaded) return "unavailable:not_loaded";
```

The second is whether `observe` collects for this claim. A visitor can withdraw consent after the page loads, so the page also passes a [`consent`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#consent) callback. When it resolves to `false`, the SDK sends no browser data for that claim, and the device token is `unavailable:consent_declined`. Your server sends either token unchanged, and the evaluation still runs.

When a visitor withdraws consent, the page calls `forgetBrowser()`, which removes what the SDK stored in that browser. A script that never loaded stored nothing. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

```js
      consentTool.onWithdraw(async () => (await sdk)?.forgetBrowser());
```

### The evaluation body

`trial_claim.py` builds the [`POST /v1/evaluations`](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#create-an-evaluation) body from the request that carries the claim. It includes the user, the visitor's IP address and user agent, the device token and the [incoming request](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#the-request-object). `incoming_request` leaves out the `Authorization`, `Cookie` and `Proxy-Authorization` headers.

```python
        "identifiers": {"device_token": device_token},
        "request": incoming_request(request),
```

### The client

`abusezero_client.py` sends every write with an `Idempotency-Key`. It retries `429` and `5xx` responses and errors marked `"retryable": true`, with the same key and body, as [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#retry-retryable-errors-step) describes.

```python
                # Wait as long as Retry-After asks. Without it, back off a little more each time.
                wait = error.retry_after if error.retry_after is not None else 0.5 * attempt
                if not error.retryable or attempt >= MAX_ATTEMPTS or wait > MAX_WAIT_SECONDS:
                    raise
                await asyncio.sleep(wait)
                attempt += 1
```

When the call can't succeed, the client raises `AbuseZeroError`, built from the [error envelope](https://docs.abusezero.com/docs/api-reference/errors?utm_source=github&utm_medium=readme#error-envelope). The routes and jobs decide what happens next.

## Evaluate first

The code is in `routes/evaluate_first.py`. The person waits for one call, and nothing is granted until the result is known.

### 1. Confirm the claim

The claim ID comes back from the browser, so the route compares it with the one issued to this user. A request over the limits is refused with the same message, before anything is granted or evaluated. The route also records which route the claim used, and refuses the other one.

```python
    if (
        claim.claim_id != open_claim_id(user.id)
        or not request_within_limits(request)
        or not claim_uses_route(claim.claim_id, "evaluate_first")
    ):
        return reply("reload", "Reload the page and try again.", status_code=409)
```

### 2. Store the key and body

The first attempt stores the idempotency key and the body. Every later attempt of this claim sends exactly those, because [the same key with a different body](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reuse-the-idempotency-key-on-every-retry-step) returns `IDEMPOTENCY_CONFLICT`.

```python
    attempt = save_claim_attempt(
        claim.claim_id,
        f"evaluate:{claim.claim_id}",
        evaluation_body(claim.claim_id, user, request, claim.device_token),
    )
```

### 3. Evaluate the claim

```python
        evaluation = await rest_client.evaluate(attempt["body"], attempt["idempotency_key"])
```

### 4. Handle errors

An error is never an `allow`, so no trial starts. A retryable error keeps the claim open, and the next attempt sends the same key and body. On a non-retryable error, the route logs the code and request ID, then closes the claim.

```python
        if error.retryable:
            # The claim stays open. The next attempt sends the same key and body.
            return reply("try_again", TRY_AGAIN_MESSAGE, status_code=503)
```

### 5. Handle a skipped evaluation

A [skipped evaluation](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#skipped-evaluations) has a `status` and no `result`, so no `allow` or `deny` was decided. The route alerts the workspace owner and starts no trial. It treats every skip reason the same way, so a reason added later needs no change.

```python
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        close_claim(user.id)
        return reply("not_evaluated", NOT_EVALUATED_MESSAGE)
```

### 6. Handle a deny

Act on `result`. `reason.code` is for your team, so the route logs it with the evaluation ID, and the person sees one neutral message. [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme) lists every code.

```python
    if evaluation["result"] == "deny":
        # Log the reason code for your team. The person sees one neutral message.
        reason = evaluation.get("reason") or {}
        log.info("Claim denied: evaluation=%s reason=%s", evaluation["id"], reason.get("code"))
        return reply("denied", TRIAL_UNAVAILABLE_MESSAGE)
```

### 7. Start the trial on an allow

The trial starts here and nowhere earlier. If it can't start, the route [reports `not_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-benefit-you-didnt-grant-step) with a reason, so the claim stops counting. The claim closes only when that report lands. Until then it stays open, and the person is asked to try again.

```python
    try:
        grant_trial(user.id, claim.claim_id)
    except TrialNotStarted:
        # The claim was allowed, but the trial didn't start. Report that, so the claim
        # stops counting and the person can claim again with a new claim ID.
        try:
            await rest_client.report_outcome(evaluation["id"], "not_granted", NOT_STARTED_REASON)
        except AbuseZeroError:
            # The report hasn't landed, so the claim stays open. The next attempt sends
            # the same key and body, and reports again.
            return reply("try_again", TRY_AGAIN_MESSAGE, status_code=503)

        close_claim(user.id)
        return reply("not_started", TRY_AGAIN_MESSAGE)
```

### 8. Report the outcome

The route [reports `granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-granted-benefit-step) with [`POST /v1/evaluations/{id}/outcome`](https://docs.abusezero.com/docs/api-reference/outcomes?utm_source=github&utm_medium=readme#report-an-outcome). `report_outcome` runs once right away, with the client's short retries, and leaves any later retry to `jobs.py`. The trial stays active either way.

```python
    await report_outcome(evaluation["id"], "granted")
    return reply("started", "Your trial has started.")
```

## Grant first

The route is in `routes/grant_first.py`, the job in `jobs.py` and the webhook in `webhooks.py`. The person continues at once. The [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme) guide covers this pattern, and this sample follows its [webhook version](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#act-on-results-from-a-webhook).

### 1. Capture the claim's details

The route confirms the claim as the evaluate-first route does, then builds the whole evaluation body before the job exists. The job runs on your server, so the visitor's IP address, user agent and incoming request have to come from this request. The idempotency key is stored with the job.

```python
        "idempotency_key": f"evaluate:{claim.claim_id}",
        # Captured now, because the job runs on your server. The body holds the visitor's
        # IP, user agent and this request, without its Authorization, Cookie or
        # Proxy-Authorization header.
        "body": evaluation_body(claim.claim_id, user, request, claim.device_token),
```

### 2. Save the grant and the job together

The job record, the trial and the queued work are saved in one transaction, so every trial you grant is evaluated. The claim ID is unique in the job table, so a repeated submission starts nothing new. The job starts as soon as the transaction ends.

If the trial can't start, the route tells the person and reports nothing, because no evaluation has run. Otherwise the route replies from the trial's actual state, so a repeated submission after the trial ended isn't told it started.

```python
        with transaction() as tx:
            if save_trial_job(job, tx=tx):
                grant_trial(user.id, claim.claim_id, tx=tx)
                enqueue(evaluate_trial, job, tx=tx)
```

### 3. Evaluate in the job

The job sends the stored key and body on every run. A retry returns the original result instead of evaluating the claim twice.

```python
        evaluation = await rest_client.evaluate(job["body"], job["idempotency_key"])
```

### 4. Handle errors and skipped evaluations in the job

Errors return only to the job, and the job already holds the claim each skip belongs to, so those branches live here. A retryable error runs the same job again, up to the limit you set. A non-retryable error ends the trial and goes to your review. When the attempts run out, the claim goes to your review. You decide in advance what a skipped claim gets.

```python
        if error.retryable and job["attempts"] < MAX_JOB_ATTEMPTS:
            retry_later(evaluate_trial, job, delay=error.retry_after)
            return

        # A retry can't fix a non-retryable error and no result will arrive, so the
        # trial ends. The claim goes to your review.
        if not error.retryable:
            end_trial(job["claim_id"])
            notify_user(job["user_id"], TRIAL_UNAVAILABLE_MESSAGE, once_key=f"ended:{job['claim_id']}")
        review_claim(job, error.code or "no_response", error.request_id)
        return
```

```python
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        review_claim(job, f"skipped:{evaluation['reason']}")
        return
```

The job leaves `allow` and `deny` to the [`evaluation.completed`](https://docs.abusezero.com/docs/api-reference/webhook-events?utm_source=github&utm_medium=readme#evaluationcompleted) event.

### 5. Verify the webhook signature

`webhooks.py` reads the raw bytes first, because the signature covers exactly what AbuseZero sent. It then follows [Verify in other languages](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#verify-in-other-languages): the three headers, the 5-minute tolerance, the `whsk_` secret decoded to a 32-byte key, a constant-time comparison and a body `id` that equals the header.

```python
    signed = f"{event_id}.{timestamp}.".encode() + body
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest()).decode()
```

### 6. Reply quickly, then process

The route puts the event on the queue and replies `204`, inside the [10-second limit](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#reply-quickly-then-process-step). Every event type gets the same reply, because new types can be added within `v1`.

```python
    enqueue(handle_abusezero_event, event)
    return Response(status_code=204)
```

### 7. Skip test events and duplicates

A test event carries sample `data`, so it stops here. Delivery is at least once, so an event ID that's already finished [stops here too](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#skip-duplicates-step). The ID is recorded after the work, so an event that fails partway can run again.

```python
    if event.get("test"):
        return

    # Delivery is at least once, and a repeat carries the same event ID.
    if event_already_handled(event["id"]):
        return
```

### 8. Apply the result

The handler finds the claim by `claim_id`. A claim with no job went through the evaluate-first route, which already acted on its result.

On an `allow`, the trial stays and the handler reports `granted`. On a `deny`, it ends the trial. A denied evaluation has no outcome, so a trial taken back in full needs no report. When part of it can't be taken back, the handler [records a grant after a deny](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#record-a-grant-after-a-deny-step), with a reason. The neutral message to the person comes last.

```python
    fully_taken_back = end_trial(job["claim_id"])

    # A denied evaluation has no outcome, so a trial taken back in full needs no report.
    # When part of it can't be taken back, record a grant after a deny.
    if not fully_taken_back:
        await report_outcome(evaluation["id"], "granted", PARTLY_USED_REASON)
```

## What happens on each result

| Result | Evaluate first | Grant first |
|---|---|---|
| Skipped | Alerts the workspace owner and closes the claim. No trial starts. The person is told trials aren't available right now. | The job alerts the workspace owner and sends the claim to your review. |
| Retryable error | Keeps the claim open. No trial starts. The person is asked to try again. | The job runs again with the same key and body. At its limit, the claim goes to your review. |
| Non-retryable error | Logs the code and request ID, and closes the claim. No trial starts. The person is told trials aren't available right now. | Ends the trial and tells the person. The claim goes to your review with the code and request ID. |
| `deny` | Logs `reason.code` with the evaluation ID. No trial starts. The person sees one neutral message. | `webhooks.py` ends the trial. If part of it can't be taken back, it records a grant after a deny, with a reason. The person then gets one neutral message. |
| `allow` | The trial starts, and the route reports `granted`. If it can't start, the route reports `not_granted` with a reason and asks the person to try again. The claim closes once the report lands. | The trial stays, and `webhooks.py` reports `granted`. |

[NOTES.md](NOTES.md) lists what to replace with your own code, why the code works this way and the edge cases.

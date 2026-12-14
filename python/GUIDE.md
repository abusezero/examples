<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Python guide

This guide walks through both routes in the order the code runs. Both routes protect one benefit, `free_plan`, and send the same evaluation with the [AbuseZero Python SDK](https://docs.abusezero.com/docs/tools/python-sdk?utm_source=github&utm_medium=readme). Only the moment the free plan starts changes.

## What both routes share

### The benefit

`free_plan/management/commands/set_up_abusezero.py` creates the benefit once, with `create_benefit()` and [`POST /v1/benefits`](https://docs.abusezero.com/docs/api-reference/benefits?utm_source=github&utm_medium=readme#create-a-benefit). Activating a free plan is a write in your own database, so the benefit uses [`assume_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#choose-how-the-benefit-tracks-outcomes-step). An allowed claim counts as granted at once, and your code reports only the exceptions.

```python
    "config": {
        # One free plan per user, ever.
        "eligibility": {"kind": "once"},
        # Activating a free plan is a write in your own database, so an allowed claim
        # counts as granted at once. Your code reports only the exceptions.
        "outcome_tracking": "assume_granted",
    },
```

### The webhook endpoint

The same command adds the endpoint that the grant-first route needs, with `create_webhook_endpoint()` and [`POST /v1/webhook-endpoints`](https://docs.abusezero.com/docs/api-reference/webhook-endpoints?utm_source=github&utm_medium=readme#add-a-webhook-endpoint). It receives `evaluation.completed` for this benefit only, and only for denied evaluations, because an allowed grant-first claim needs nothing from the webhook.

```python
                    "benefit_ids": [benefit["id"]],
                    "denied_only": True,
```

The response that adds the endpoint is the only one that carries its signing secret, so the command stores it straight away, where `webhooks.py` reads it.

```python
        save_secret("ABUSEZERO_WEBHOOK_SECRET", endpoint["secret"])
```

### The page

`start_free_plan_page` renders `start_free_plan.html` with a claim ID your server issued. The page loads the [standalone browser script of the AbuseZero browser SDK](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#standalone-browser-script) when your consent tool allows it. When the person submits the form, it calls [`observe`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#observe) with that claim ID and posts the claim with the token the browser SDK returns.

```js
        const { deviceToken } = await loaded.observe({
          key: "{{ publishable_key }}",
          claimId,
```

The form carries Django's CSRF token in its body, so the request your server passes to AbuseZero holds no CSRF header. If your server can't be reached, the page shows a try-again message.

### Consent

Collection runs by default, and your consent tool decides two things on this page. The first is whether the script loads at all. `sdk` resolves to `null` when the script didn't load on the page, whether your consent tool kept it from loading or the browser couldn't fetch it. There's no SDK to return a token then, so the page sends `unavailable:not_loaded` as the device token itself.

```js
      const sdk = consentTool.allows("security")
        ? import("https://abusezero.com/sdk/abusezero-browser-0.15.0.js?key={{ publishable_key }}").catch(() => null)
        : Promise.resolve(null);
```

```js
        if (!loaded) return "unavailable:not_loaded";
```

The second is whether `observe` collects for this claim. A visitor can withdraw consent after the page loads, so the page also passes a [`consent`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#consent) callback. When it resolves to `false`, the SDK sends no browser data for that claim, and the device token is `unavailable:consent_declined`. Your server sends either token unchanged, and the evaluation still runs.

When a visitor withdraws consent, the page calls `forgetBrowser()`, which removes what the SDK stored in that browser. A script that never loaded stored nothing. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

```js
      consentTool.onWithdraw(async () => (await sdk)?.forgetBrowser());
```

### The evaluation input

`free_plan/claims.py` builds the [evaluation](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#create-an-evaluation) input from the request that carries the claim. It includes the user, the visitor's IP address and user agent, the device token and the [incoming request](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#the-request-object). The SDK's `incoming_request` takes the method, full URL and headers, and leaves out credential headers, such as `Authorization` and `Cookie`.

```python
    incoming = incoming_request(request.method, url, dict(request.headers))
```

A request over the evaluation's limits returns `None`, and both routes refuse it with the reload message before anything is granted or evaluated.

### The clients

`free_plan/abusezero_client.py` creates two clients with one key, because the right [`outage` behavior](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#choose-your-outage-behavior-step) depends on who is waiting. Each is created once per worker process and reused across requests.

```python
route_client = AbuseZero(key=os.environ["ABUSEZERO_SECRET_KEY"], outage="deny")
```

```python
job_client = AbuseZero(key=os.environ["ABUSEZERO_SECRET_KEY"], outage="throw")
```

The SDK [retries](https://docs.abusezero.com/docs/tools/python-sdk?utm_source=github&utm_medium=readme#errors-retries-and-results) briefly within each call's budget, with the same idempotency key. When a call still fails, it raises `AbuseZeroError`, with its `code`, `request_id` and `retryable`. The views and jobs decide what happens next.

## Evaluate first

The code is `start_free_plan_evaluate_first` in `free_plan/views.py`. The person waits for one call, and nothing is granted until the result is known.

### 1. Confirm the claim

The claim ID comes back from the browser, so `read_claim` compares it with the one issued to this user. A request over the limits is refused with the same message, before anything is granted or evaluated. `read_claim` also records which route the claim used, and refuses the other one.

```python
    claim = read_claim(request, user, "evaluate_first")
    if claim is None:
        return reply(RELOAD_MESSAGE, status=409)
```

### 2. Store the key and input

The first attempt stores the idempotency key and the input. Every later attempt of this claim sends exactly those, because [the same key with a different body](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reuse-the-idempotency-key-on-every-retry-step) returns `IDEMPOTENCY_CONFLICT`.

```python
    attempt = save_claim_attempt(claim_id, f"evaluate:{claim_id}", claim_input)
```

### 3. Evaluate the claim

```python
        evaluation = route_client.evaluate(attempt["input"], idempotency_key=attempt["idempotency_key"])
```

### 4. Handle errors

An error is never an `allow`, so no free plan starts. A retryable error keeps the claim open, and the next attempt sends the same key and input. With `outage="deny"`, a rate limit is the only retryable error `evaluate` still raises. On a non-retryable error, the view logs the code and request ID, then closes the claim. See [Retry retryable errors](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#retry-retryable-errors-step).

```python
        if error.retryable:
            # The claim stays open. The next attempt sends the same key and input.
            return reply(TRY_AGAIN_MESSAGE, status=503)
```

### 5. Handle a skipped evaluation

A [skipped evaluation](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#skipped-evaluations) has a `status` and no `result`, so no `allow` or `deny` was decided, and the `outage` setting doesn't apply. The view alerts the workspace owner and starts no free plan. It treats every skip reason the same way, so a reason added later needs no change.

```python
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        close_claim(user.id)
        return reply(NOT_EVALUATED_MESSAGE)
```

### 6. Handle a local outage

`source: "local_outage"` means AbuseZero couldn't be reached and the client's own `outage` setting answered. The `result` is `deny`, but it isn't a decision about the person, so the view tests for this before it reads `result` and shows a try-again message. When the person tries again, the view sends the stored key and input, and gets AbuseZero's own result. See [Reconcile local decisions](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reconcile-local-decisions-step).

```python
    if evaluation["source"] == "local_outage":
        log.warning("AbuseZero outage: claim=%s", claim_id)
        return reply(TRY_AGAIN_MESSAGE, status=503)
```

### 7. Handle a deny

Act on `result`. `reason.code` is for your team, so the view logs it with the evaluation ID, and the person sees one neutral message. [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme) lists every code.

```python
    if evaluation["result"] == "deny":
        # Log the reason code for your team. The person sees one neutral message.
        reason = evaluation.get("reason") or {}
        log.info("Claim denied: evaluation=%s reason=%s", evaluation["id"], reason.get("code"))
        return reply(FREE_PLAN_UNAVAILABLE_MESSAGE)
```

### 8. Activate the free plan on an allow

The free plan starts here and nowhere earlier. The benefit uses `assume_granted`, so the allowed claim already counts as granted, and there's nothing to report when the free plan starts.

If it can't start, the view [reports `not_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-benefit-you-didnt-grant-step) with a reason, with `outcome()` and [`POST /v1/evaluations/{id}/outcome`](https://docs.abusezero.com/docs/api-reference/outcomes?utm_source=github&utm_medium=readme#report-an-outcome), so the claim stops counting. The claim closes only when that report lands. Until then it stays open, and the person is asked to try again.

```python
            route_client.outcome(
                {"outcome": "not_granted", "reason": NOT_ACTIVATED_REASON},
                path={"id": evaluation["id"]},
                idempotency_key=f"outcome:{evaluation['id']}:not_granted",
            )
```

## Grant first

The view is `start_free_plan_grant_first` in `free_plan/views.py`, the job is in `free_plan/jobs.py` and the webhook in `free_plan/webhooks.py`. The person continues at once. The [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme) guide covers this pattern, and this sample follows its [webhook version](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#act-on-results-from-a-webhook).

### 1. Capture the claim's details

The view confirms the claim as the evaluate-first view does. `read_claim` builds the whole evaluation input before the job exists. The job runs on your server, so the visitor's IP address, user agent and incoming request have to come from this request. The idempotency key is stored with the job.

```python
        # Stored with the job, so every run sends the same key.
        "idempotency_key": f"evaluate:{claim_id}",
```

### 2. Save the free plan and the job together

The job and the free plan commit in one transaction, so every free plan you grant is evaluated. The claim ID is unique in the job table, so a repeated submission starts nothing new. `transaction.on_commit` starts the job as soon as the transaction commits.

If the free plan can't start, the view tells the person and reports nothing, because no evaluation has run. Otherwise the view replies from the free plan's actual state, so a repeated submission after the free plan ended isn't told it started.

```python
        with transaction.atomic():
            if save_free_plan_job(job):
                activate_free_plan(user.id, claim_id)
                transaction.on_commit(lambda: enqueue(evaluate_free_plan, job))
```

### 3. Evaluate in the job

The job uses `job_client`, whose `outage` setting is `"throw"`. No one is waiting, so the job runs again instead of deciding the claim locally. It sends the stored key and input on every run, so a retry returns the original result instead of evaluating the claim twice. See [Evaluate the claim in the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#evaluate-the-claim-in-the-job-step).

```python
        evaluation = job_client.evaluate(job["input"], idempotency_key=job["idempotency_key"])
```

### 4. Handle errors and skipped evaluations in the job

Errors return only to the job, and the job already holds the claim each skip belongs to, so those branches live here. A retryable error runs the same job again, up to the limit you set. A non-retryable error ends the free plan and goes to your review. When the attempts run out, the claim goes to your review. You decide in advance what a skipped claim gets.

```python
        if error.retryable and job["attempts"] < MAX_JOB_ATTEMPTS:
            retry_later(evaluate_free_plan, job)
            return
```

```python
    if "status" in evaluation:
        alert_workspace_owner(evaluation["reason"])
        review_claim(job, f"skipped:{evaluation['reason']}")
        return
```

The job leaves `allow` and `deny` to the [`evaluation.completed`](https://docs.abusezero.com/docs/api-reference/webhook-events?utm_source=github&utm_medium=readme#evaluationcompleted) event.

### 5. Check the webhook signature

`webhooks.py` passes the raw bytes of `request.body` to the SDK's [`verify_webhook`](https://docs.abusezero.com/docs/tools/python-sdk?utm_source=github&utm_medium=readme#webhooks), because the signature covers exactly what AbuseZero sent. It checks the signature, the 5-minute tolerance and the body, and raises `WebhookVerificationError` when the request isn't from AbuseZero. The list holds the current secret and, during a [rotation](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#rotate-the-signing-secret), the previous one.

```python
        event = verify_webhook(
            payload=request.body,
            headers=dict(request.headers),
            secret=[
                os.environ["ABUSEZERO_WEBHOOK_SECRET"],
                os.environ.get("ABUSEZERO_WEBHOOK_SECRET_PREVIOUS"),
            ],
        )
```

### 6. Reply quickly, then process

The view puts the event on the queue and replies `204`, inside the [10-second limit](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme#reply-quickly-then-process-step). Every event type gets the same reply, because new types can be added within `v1`.

```python
    enqueue(handle_abusezero_event, event)
    return HttpResponse(status=204)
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

### 8. Apply a deny

The handler finds the claim by `claim_id`. A claim with no job went through the evaluate-first route, which already acted on its result.

The endpoint receives denied evaluations only, and an `allow` needs nothing: the free plan stays, and the claim already counts. On a `deny`, the handler ends the free plan. A denied evaluation has no outcome, so a free plan taken back in full needs no report. When part of its allowance was already used, the handler [records a grant after a deny](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#record-a-grant-after-a-deny-step), with a reason. The neutral message to the person comes last.

```python
    fully_taken_back = end_free_plan(job["claim_id"])

    # A denied evaluation has no outcome, so a free plan taken back in full needs no
    # report. When part of its allowance was already used, record a grant after a deny.
    if not fully_taken_back:
        report_outcome(evaluation["id"], "granted", PARTLY_USED_REASON)
```

## What happens on each result

| Result | Evaluate first | Grant first |
|---|---|---|
| Skipped | Alerts the workspace owner and closes the claim. No free plan starts. The person is told free plans aren't available right now. | The job alerts the workspace owner and sends the claim to your review. |
| `local_outage` | Keeps the claim open. No free plan starts. The person is asked to try again, and the next try gets AbuseZero's own result. | Doesn't happen with `outage="throw"`. The job runs again instead. |
| Retryable error | Keeps the claim open. No free plan starts. The person is asked to try again. | The job runs again with the same key and input. At its limit, the claim goes to your review. |
| Non-retryable error | Logs the code and request ID, and closes the claim. No free plan starts. The person is told free plans aren't available right now. | Ends the free plan and tells the person. The claim goes to your review with the code and request ID. |
| `deny` | Logs `reason.code` with the evaluation ID. No free plan starts. The person sees one neutral message. | `webhooks.py` ends the free plan. If part of the allowance was used, it records a grant after a deny, with a reason. The person then gets one neutral message. |
| `allow` | The free plan starts, with nothing to report. If it can't start, the view reports `not_granted` with a reason and asks the person to try again. The claim closes once the report lands. | The free plan stays, with nothing to report. |

[NOTES.md](NOTES.md) lists what to replace with your own code, why the code works this way and the edge cases.

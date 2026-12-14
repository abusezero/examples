<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Free credits guide

This guide follows the sample in the order the code runs: what both routes share, then the evaluate-first route, then the grant-first route and its job. [What happens on each result](#what-happens-on-each-result) puts every result side by side.

## What both routes share

### Create the benefit

`scripts/create-benefit.ts` creates the benefit with [`createBenefit()`](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme#additional-methods) in the AbuseZero Node.js SDK. A workspace needs it once. Every evaluation then refers to it by its `key`.

```ts
key: "signup_credits",
policy_key: "balanced",
protection_mode: "protect",
config: {
  eligibility: { kind: "once" },
  outcome_tracking: "assume_granted",
},
```

With [`assume_granted`](https://docs.abusezero.com/docs/api-reference/benefits?utm_source=github&utm_medium=readme#benefit-configuration), an allowed claim counts as granted at once, and you report only exceptions. Every setting is described in [Benefit configuration](https://docs.abusezero.com/docs/api-reference/benefits?utm_source=github&utm_medium=readme#benefit-configuration).

### Issue the claim ID

`app/signup/page.tsx` renders on the server and issues the claim ID. One claim ID per award, so a reloaded page gets the same one until the claim is released. See [Assign a stable claim ID](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme#assign-a-stable-claim-id-step).

```tsx
const claim = await claimFor(user.id);
```

### Collect the device token

`app/signup/claim-credits-form.tsx` uses the AbuseZero browser SDK. The form calls [`init()`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#init) once when the page loads. When the person submits, it calls [`observe()`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#observe) with the same claim ID and posts the claim with the device token.

```tsx
const { deviceToken } = await observe({
  key: PUBLISHABLE_KEY,
  claimId,
  consent: () => consentTool.allows("security"),
});
```

`observe()` never throws. When there's no browser data, the device token carries the reason, and the form sends it either way. See [Collect browser data for the claim](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#collect-browser-data-for-the-claim-step).

### Respect consent

Collection runs by default. The [`consent`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#consent) callback the form passes to `observe()` asks your consent tool. When it resolves to `false`, the AbuseZero browser SDK sends no browser data for that claim, and the device token is `unavailable:consent_declined`. The form sends that token like any other, and the evaluation still runs.

When a visitor withdraws consent, the form calls `forgetBrowser()`, which removes what the SDK stored in that browser. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

```tsx
useEffect(() => consentTool.onWithdraw(forgetBrowser), []);
```

## Evaluate first

`app/api/credits/evaluate-first/route.ts` adds credits only after AbuseZero returns `allow`. Its client, `routeClient`, uses [`outage: "deny"`](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme#the-outage-option), because credits can be used up at once. Nothing is granted until AbuseZero answers.

### 1. Confirm the claim

The claim ID comes back from the browser, so the route confirms it belongs to the signed-in user. It also records which route the claim used. One pattern per claim: the other route gets the reload message.

```ts
const claim = await findClaim(claimId, user.id, "evaluate_first");
if (!claim) return Response.json({ message: RELOAD }, { status: 409 });
```

### 2. Store the first attempt

A retry must send the same idempotency key with the same body. A later submission can differ from the first, so the route stores the first attempt and sends it every time. See [Reuse the idempotency key on every retry](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reuse-the-idempotency-key-on-every-retry-step).

```ts
const attempt = await saveClaimAttempt(claim, {
  benefit: "signup_credits",
  claim_id: claim.id,
  subject: {
    external_id: user.id,
    email: user.email,
    email_verified: user.emailVerified,
  },
  context: {
    ip: clientIp(request),
    user_agent: request.headers.get("user-agent")?.slice(0, 512),
  },
  identifiers: { device_token: deviceToken },
}, captureRequest(request));
```

The IP address is the visitor's, from your trusted proxy chain. See [Send the IP address](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme#send-the-ip-address-step).

### 3. Evaluate the claim

The route passes the incoming request with [`{ request }`](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme#send-the-incoming-request), rebuilt from the first attempt so a retry sends the same body. `captureRequest` in `lib/abusezero.ts` leaves out credential headers.

```ts
const evaluation = await routeClient.evaluate(attempt.input, attempt.idempotencyKey, {
  request: new Request(attempt.request.url, { method: attempt.request.method, headers: attempt.request.headers }),
});
```

### 4. Handle a skipped evaluation

A [skipped evaluation](https://docs.abusezero.com/docs/api-reference/evaluations?utm_source=github&utm_medium=readme#skipped-evaluations) means no allow or deny was decided, and your `outage` setting doesn't apply. A reason you don't recognize is handled like any other skip. Nothing is added. The route alerts the workspace owner and releases the claim. The person reloads and tries again with a new claim ID.

```ts
if ("status" in evaluation) {
  await alertWorkspaceOwner(evaluation.reason);
  await releaseClaim(claim);
  return Response.json({ message: RELOAD }, { status: 503 });
}
```

### 5. Handle a local outage

`source: "local_outage"` means AbuseZero couldn't be reached and the client's own `outage` setting answered. The `result` is `deny`, but it isn't a decision about the person, so the route tests for this before it reads `result` and shows a try-again message. When the person tries again, the route sends the stored key and body, and gets AbuseZero's own result. See [Reconcile local decisions](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reconcile-local-decisions-step).

```ts
if (evaluation.source === "local_outage") {
  console.warn("AbuseZero outage", { claimId: claim.id, code: evaluation.error.code });
  return Response.json({ message: TRY_AGAIN }, { status: 503 });
}
```

### 6. Handle a deny

Nothing is added. The person sees one neutral message. Act on `result`. `reason.code` is for your team, and the route logs it with the evaluation ID. [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme) lists every code.

```ts
if (evaluation.result === "deny") {
  console.info("Claim denied", {
    evaluationId: evaluation.id,
    claimId: claim.id,
    reasonCode: evaluation.reason?.code,
  });
  return Response.json({ message: NOT_AVAILABLE_MESSAGE }, { status: 403 });
}
```

### 7. Add the credits on allow

```ts
await db.transaction(tx => grantCredits(tx, user.id, claim.id));
```

The benefit uses `assume_granted`, so a successful grant needs no report. `grantCredits` adds credits once per claim, so a resubmitted form can't add them twice.

### 8. Handle a grant that fails

If your own ledger can't add the credits, the route first reads the ledger. An earlier attempt may have added them already, and then the route returns the success message and reports nothing. Otherwise it [reports `not_granted`](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#report-a-benefit-you-didnt-grant-step) with a reason. The claim stops counting, so the person can claim again. The same key would return the original `allow`, so the route releases the claim and the next page render issues a new claim ID.

```ts
if ((await creditStatus(claim.id)) === "added") return Response.json({ message: ADDED });

await routeClient.outcome(
  evaluation.id,
  { outcome: "not_granted", reason: "The credit ledger couldn't add the credits." },
  `outcome:${evaluation.id}:not_granted`,
);
await releaseClaim(claim);
```

### 9. Handle errors

Any other failed AbuseZero call throws an `AbuseZeroError`. The route logs its `code` and `requestId`, and checks `retryable`. With `outage: "deny"`, the only retryable error `evaluate()` still throws is a rate limit. `outcome()` can throw any of them. See [Retry retryable errors](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#retry-retryable-errors-step).

Only a retryable error keeps the claim. A non-retryable error releases it, because the stored body would fail the same way, and the person reloads and tries again with a new claim ID.

```ts
if (error.retryable) return Response.json({ message: TRY_AGAIN }, { status: 503 });

await releaseClaim(claim);
return Response.json({ message: RELOAD }, { status: 500 });
```

## Grant first

The [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step) guide recommends evaluating first for credits, because they can be used up at once, before the job has the result.

### 1. Confirm the claim and capture the request details

`app/api/credits/grant-first/route.ts` confirms the claim as the evaluate-first route does and validates the input before anything is granted. Then it builds the job from the current request. The IP address, user agent and incoming request come from here, because in the job an address read from the connection would be your server's. Credential headers stay out of the job. See [Grant the benefit and start the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#grant-the-benefit-and-start-the-job-step).

```ts
const claim = await findClaim(claimId, user.id, "grant_first");
```

```ts
const job: EvaluateCreditsJob = {
  claimId: claim.id,
  idempotencyKey: `evaluate:${claim.id}`,
  userId: user.id,
  email: user.email,
  emailVerified: user.emailVerified,
  ip: clientIp(request),
  userAgent: request.headers.get("user-agent")?.slice(0, 512),
  deviceToken,
  request: incoming,
};
```

The idempotency key is stored with the job, so every run sends the same key.

### 2. Save the grant and the job together

Both go into one transaction, so every claim you grant is evaluated. The queue starts the job at once, because the device token is short-lived.

```ts
const granted = await grantCredits(tx, user.id, claim.id);
if (granted) await enqueue(tx, evaluateCreditsJob, job);
```

`grantCredits` returns `false` when this claim already added credits, so a resubmitted form adds no second grant and no second job. If the job already took the credits back, the route shows the same neutral message as a deny.

### 3. Evaluate in the job

`jobs/evaluate-credits.ts` uses `jobClient`, with `outage: "throw"`. No one is waiting, so the job retries instead of deciding the claim locally. It sends the stored key and rebuilds a Fetch API `Request` from the stored method, URL and headers. See [Evaluate the claim in the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#evaluate-the-claim-in-the-job-step).

```ts
{ request: new Request(job.request.url, { method: job.request.method, headers: job.request.headers }) },
```

### 4. Handle a skipped evaluation

The credits are already added, so decide in advance what a skipped claim gets. This job keeps the credits, alerts the workspace owner and sends the claim to your review. See [Handle skipped evaluations](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#handle-skipped-evaluations-step).

```ts
if ("status" in evaluation) {
  await alertWorkspaceOwner(evaluation.reason);
  await reviewClaim(job.claimId, `skipped:${evaluation.reason}`);
  return;
}
```

### 5. Keep the credits on allow

The credits stay. The benefit uses `assume_granted`, so there's nothing to report.

```ts
if (evaluation.result === "allow") return;
```

### 6. Take the credits back on deny

Act on `result`. The job logs the reason code with the evaluation ID and removes the unused credits. When all of them come back, a denied evaluation has no outcome and there's nothing to report. When some were already spent, the job [records a grant after a deny](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#record-a-grant-after-a-deny-step), with a reason, so the claim counts in your claim history. The job reports first and tells the person last, with one neutral message.

```ts
const { fullyTakenBack } = await removeUnusedCredits(job.claimId);

if (!fullyTakenBack) {
  const report = await jobClient.outcome(
    evaluation.id,
    { outcome: "granted", reason: "Some credits were used before the result arrived." },
    `outcome:${evaluation.id}:granted`,
  );

  if (report.conflicts.length > 0) {
    await reviewClaim(job.claimId, `conflicts:${report.conflicts.join(",")}`);
  }
}

await notifyUser(job.userId, NOT_AVAILABLE_MESSAGE, `credits-denied:${job.claimId}`);
```

`conflicts` lists outcomes recorded in the meantime that share identifiers with this claim. See [Check for conflicts](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#check-for-conflicts-step).

### 7. Handle errors

Retryable errors run the same job again, and the stored key means a retry never runs or bills a second evaluation. A non-retryable error removes the unused credits and sends the claim to your review. A claim that reaches your queue's attempt limit goes to your review too.

```ts
if (error.retryable) {
  await retryLater(evaluateCreditsJob, job);
  return;
}

await removeUnusedCredits(job.claimId);
await reviewClaim(job.claimId, error.code, error.requestId);
```

## What happens on each result

| Result | Evaluate first | Grant first |
|---|---|---|
| `allow` | Credits are added. Nothing to report. | The credits stay. Nothing to report. |
| `allow`, and your own grant fails | Reports `not_granted` with a reason and releases the claim. The person reloads and tries again with a new claim ID. | Doesn't apply: the grant comes before the evaluation. |
| `deny` | Nothing is added. One neutral message. The reason code is logged. | Unused credits are removed. If some were spent, records a grant after a deny, with a reason. One neutral message, sent last. The reason code is logged. |
| Skipped | Nothing is added. Alerts the workspace owner and releases the claim. The person reloads and tries again with a new claim ID. | The credits stay. Alerts the workspace owner and sends the claim to your review. |
| `local_outage` | Nothing is added. The person can try again, with the same key and body. | Doesn't happen with `outage: "throw"`. If the client changes, the job retries. |
| Retryable error | Nothing is added. Logged. The person can try again, with the same key and body. | The job runs again, with the same key. |
| Non-retryable error | Nothing is added. Logged. Releases the claim. The person reloads and tries again with a new claim ID. | Removes the unused credits and sends the claim to your review. |

For what to replace and why the code works this way, see [NOTES.md](NOTES.md).

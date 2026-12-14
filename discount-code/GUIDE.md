<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Discount code guide

This guide walks through both routes in the order the code runs. Both routes protect the same benefit, `launch_discount`, and both end in the same checkout routes, which report each outcome.

Evaluating first is the recommended pattern. The grant-first route is here so you can compare the two. [What happens on each result](#what-happens-on-each-result) puts every result side by side.

## What both routes share

### The benefit

`src/create-benefit.ts` creates the benefit once with `createBenefit()`. An applied code isn't a delivered discount, because the payment can still fail or the person can leave. So the benefit waits for your report of each allowed claim.

```ts
outcome_tracking: "report_outcome",
```

If no report arrives by the evaluation's `outcome.due_at`, the claim stops counting and the person can claim again.

```ts
missing_outcome_behavior: "release_eligibility",
```

[Benefit configuration](https://docs.abusezero.com/docs/api-reference/benefits?utm_source=github&utm_medium=readme#benefit-configuration) describes both settings.

### The claim ID

Each cart has one claim ID at a time, created by your server in `src/stand-ins.ts`.

```ts
export function newClaimId(): string {
  return `discount_${randomUUID()}`;
}
```

A claim ID changes only after an award or a release, so a cart that ends with neither passes its claim to the user's next cart. `GET /api/cart` gives the page the ID, and the page posts it back with the code. A route refuses an ID that doesn't match the cart, so the browser and the server always use the same one. The idempotency key is built from it.

```ts
idempotencyKey: `evaluate:${cart.claimId}`,
```

### The device token

The page loads the AbuseZero browser SDK from `src/client/checkout.ts` and calls `init()` once. When the person applies a code, it calls `observe()` with the cart's claim ID and sends the token the browser SDK returns to your server.

```ts
const { deviceToken } = await observe({
  key: PUBLISHABLE_KEY,
  claimId: cart.claimId,
  consent: () => consentTool.allows("security"),
});
```

`observe()` always resolves, and the token is sent whatever its status. See [`observe`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#observe).

### Consent

Collection runs by default. The [`consent`](https://docs.abusezero.com/docs/tools/browser-sdk?utm_source=github&utm_medium=readme#consent) callback the page passes to `observe()` asks your consent tool. When it resolves to `false`, the SDK sends no browser data for that claim, and the device token is `unavailable:consent_declined`. The page sends that token like any other, and the evaluation still runs.

When a visitor withdraws consent, the page calls `forgetBrowser()`, which removes what the SDK stored in that browser. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

```ts
consentTool.onWithdraw(forgetBrowser);
```

### The incoming request

Express gives you a Node.js request object, and the AbuseZero Node.js SDK takes a Fetch API `Request`. `captureClaim()` in `src/discount-claim.ts` keeps the original method, full URL and headers, without the credential headers.

```ts
request: {
  method: req.method,
  url: `${req.protocol}://${req.get("host")}${req.originalUrl}`,
  headers,
},
```

`evaluateDiscount()` builds the `Request` from those values and passes it as the third argument of `evaluate()`. See [Send the incoming request](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme#send-the-incoming-request).

```ts
request: new Request(claim.request.url, {
  method: claim.request.method,
  headers: claim.request.headers,
}),
```

## Evaluate first

The route is `POST /api/evaluate-first/discount`, in `src/routes/evaluate-first.ts`. The discount is applied only on `allow`.

### 1. Confirm the cart

The page must send this cart's claim ID. A cart being paid can't change, and one claim stays on one route. Anything else gets the reload message.

```ts
if (
  claimId !== cart.claimId ||
  cart.status !== "open" ||
  (cart.claim && cart.claim.pattern !== "evaluate-first")
) {
  res.status(409).json(cartView(cart, RELOAD_MESSAGE));
  return;
}
```

### 2. Save the claim

The route saves the claim's details on the cart before the first call. When the person presses Apply again, the route sends the same idempotency key and the same body, and AbuseZero returns the original result. See [Reuse the idempotency key on every retry](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reuse-the-idempotency-key-on-every-retry-step).

```ts
const claim = cart.claim ?? captureClaim(req, cart, user, deviceToken, "evaluate-first");
cart.claim = claim;
```

### 3. Evaluate the claim

The route calls `evaluateDiscount()` with `routeClient` from `src/abusezero.ts`, whose `outage` setting is `"deny"`. A promotional code can be used up at once, so no discount is applied while AbuseZero can't be reached. See [Choose your outage behavior](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#choose-your-outage-behavior-step).

```ts
evaluation = await evaluateDiscount(routeClient, claim);
```

### 4. Handle a skipped evaluation

A skipped evaluation has no `allow` or `deny`, and your `outage` setting doesn't apply. The route alerts the workspace owner and applies no discount. Every skip reason takes this branch. The same key returns the same response, so the route starts a new claim. See [Handle skipped evaluations](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#handle-skipped-evaluations-step).

```ts
if ("status" in evaluation) {
  await alertWorkspaceOwner(evaluation.reason);
  startNewClaim(cart);
  res.status(503).json(cartView(cart, TRY_AGAIN_MESSAGE));
  return;
}
```

### 5. Handle a local outage

`source: "local_outage"` means AbuseZero couldn't be reached and the client's `outage` setting answered. The route tests for this before it reads `result`, so nobody sees the deny message because of an outage. The claim stays saved, and the next try gets AbuseZero's own result. See [Reconcile local decisions](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reconcile-local-decisions-step).

```ts
if (evaluation.source === "local_outage") {
  console.error("AbuseZero unreachable", {
    claimId: claim.claimId,
    code: evaluation.error.code,
    requestId: evaluation.error.requestId,
  });
  res.status(503).json(cartView(cart, TRY_AGAIN_MESSAGE));
  return;
}
```

### 6. Handle a deny

No discount is applied, and the person sees one neutral message. Act on `result`. `reason.code` is for your team. See [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme).

```ts
if (evaluation.result === "deny") {
  console.info("Discount claim denied", {
    evaluationId: evaluation.id,
    reasonCode: evaluation.reason?.code,
  });
  res.status(403).json(cartView(cart, NOT_AVAILABLE_MESSAGE));
  return;
}
```

### 7. Apply the discount on allow

The person may have canceled or paid while the call ran. That checkout never got the discount, so the route reports `not_granted` with a reason and starts a new claim, and the person can claim again. A replayed `allow` on a cart that already holds this evaluation changes nothing.

```ts
if (cart.status !== "open") {
  if (cart.evaluationId !== evaluationId) {
    transaction((tx) =>
      reportNotGranted(tx, evaluationId, "Checkout ended before the discount was applied."),
    );
    startNewClaim(openCart(user));
  }
  res.status(409).json(cartView(openCart(user)));
  return;
}
```

An open cart gets the discount, and the route keeps the evaluation ID for the outcome report.

```ts
applyDiscount(cart, discount);
cart.evaluationId = evaluationId;
```

### 8. Handle errors

Any other failed call throws an `AbuseZeroError`. The route logs its `code` and `requestId`. A retryable error keeps the claim. With `outage: "deny"`, a rate limit is the only retryable error thrown. A non-retryable error goes to your review and starts a new claim. See [Retry retryable errors](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#retry-retryable-errors-step).

```ts
if (error.retryable) {
  res.status(503).json(cartView(cart, TRY_AGAIN_MESSAGE));
  return;
}

await reviewClaim(claim.claimId, error.code, error.requestId);
startNewClaim(cart);
res.status(502).json(cartView(cart, TRY_AGAIN_MESSAGE));
```

## Grant first

The route is `POST /api/grant-first/discount`, in `src/routes/grant-first.ts`. The AbuseZero docs recommend evaluating first for promotional codes, so prefer `src/routes/evaluate-first.ts`.

### 1. Save the discount and the job together

The route refuses a device token that isn't a string of up to 4,096 characters, before the discount shows. A repeated Apply changes nothing, because the claim already has its job.

The route captures the claim's details now, because the job runs on your server, where an address read from the connection is your server's. It stores the idempotency key with them. Then it saves the discount, the payment hold and the job in one transaction, so every discount in a cart is evaluated.

```ts
transaction((tx) => {
  cart.claim = claim;
  cart.evaluationPending = true;
  applyDiscount(cart, discount);
  enqueue(tx, "evaluate-discount", job);
});
```

The job starts as soon as the transaction commits, because the device token expires. See [Grant the benefit and start the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#grant-the-benefit-and-start-the-job-step).

### 2. Hold payment

`POST /api/checkout/pay`, in `src/routes/checkout.ts`, won't take payment while the evaluation is pending: `beginPayment()` refuses. The route also compares the total, because a deny reprices the cart and the person must pay the amount they saw.

```ts
if (cart.id !== cartId || expectedTotal !== cartTotal(cart) || !beginPayment(cart)) {
  res.status(409).json(cartView(cart));
  return;
}
```

While the job runs, the page keeps its Pay button off and reads the cart again.

### 3. Evaluate the claim in the job

`src/jobs/evaluate-discount.ts` uses `jobClient`, whose `outage` setting is `"throw"`. No one is waiting, so the job retries instead of deciding the claim locally. Every run sends the stored key, so a retry never runs a second evaluation. See [Evaluate the claim in the job](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#evaluate-the-claim-in-the-job-step).

```ts
evaluation = await evaluateDiscount(jobClient, job.claim);
```

### 4. Handle a skipped evaluation

The discount is already in the cart, so decide in advance what a skipped claim gets. This job takes the discount back, alerts the workspace owner and starts a new claim.

```ts
if ("status" in evaluation) {
  await alertWorkspaceOwner(evaluation.reason);
  takeBackDiscount(cart, TRY_AGAIN_MESSAGE);
  startNewClaim(cart);
  return;
}
```

### 5. Keep the discount on allow

The discount stays, the payment hold ends and the job keeps the evaluation ID for the outcome report. If the order was paid while the job ran, the job reports `granted`.

```ts
keepDiscount(cart, evaluation.id);
```

### 6. Take the discount back on deny

An unpaid cart loses the discount and reprices, and a denied evaluation has no outcome to report. An already-paid order with the discount records a grant after a deny, because the discount was delivered. The job reports first and notifies last. See [Take the benefit back on `deny`](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#take-the-benefit-back-on-deny-step) and [Grant after a deny](https://docs.abusezero.com/docs/api-reference/outcomes?utm_source=github&utm_medium=readme#grant-after-a-deny).

```ts
const order = cart.discount ? paidOrder(cart) : undefined;
if (order) {
  transaction((tx) =>
    reportGranted(tx, order, evaluationId, "Order was paid before the result arrived."),
  );
}

takeBackDiscount(cart, NOT_AVAILABLE_MESSAGE);
```

### 7. Handle errors

A retryable error runs the job again with the same key, up to your attempt limit. A non-retryable error, or a claim out of attempts, goes to your review. The job then takes the discount back so the person can still pay, and starts a new claim.

```ts
if (error.retryable && job.attempts < MAX_JOB_ATTEMPTS) {
  retryLater("evaluate-discount", { ...job, attempts: job.attempts + 1 });
  return;
}
```

## Report the outcome

Both patterns end here. Every report goes through `src/jobs/report-outcomes.ts`, and each one is saved in the same transaction as the event it describes. The idempotency key is built from the evaluation ID and the outcome, so a repeat changes nothing.

```ts
`outcome:${job.evaluationId}:${report.outcome}`,
```

### Payment succeeded

`POST /api/checkout/pay` moves the cart to `paying` in one step, so a second click can't charge twice, and passes your payment processor an idempotency key.

```ts
const payment = await takePayment(cart, `payment:${cart.id}:${cart.paymentAttempt}`);
```

It then saves the order and reports `granted`, with the order's ID as `external_outcome_id`. A cart without an evaluation ID has no allowed claim to report.

```ts
transaction((tx) => {
  const order = createOrder(cart, payment.paymentId);
  if (cart.evaluationId) reportGranted(tx, order, cart.evaluationId);
});
```

### Checkout abandoned

`abandonCart()` reports `not_granted` with a reason, and the claim stops counting, so the person can claim again. A denied evaluation has no outcome, so only an allowed claim is reported. A cart being paid, or still waiting for its job, can't be abandoned.

```ts
reportNotGranted(tx, cart.evaluationId, "Checkout abandoned before payment.");
```

### Order refunded

`POST /api/checkout/refund` marks the order in one atomic step, passes your payment processor the key `refund:<order id>` and reports `reversed` with a reason. A reversed benefit still counts as received. On this benefit, `reversed` is accepted only once the outcome is `granted`, so the job sends the saved grant report first, in case it's still waiting on your queue.

```ts
reports: [order.grantReport, { outcome: "reversed", reason }],
```

### Which report is accepted when

| Report | Sent when | Accepted when the outcome is |
|---|---|---|
| `granted` | The payment succeeds | `awaiting_outcome`, `outcome_unknown` or `assumed_granted` |
| `granted`, with a `reason` | A denied claim's order was already paid | A denied evaluation that's the claim's latest, with no outcome yet or `not_granted` from an earlier evaluation of the claim |
| `not_granted`, with a `reason` | The checkout is abandoned | `awaiting_outcome`, `outcome_unknown` or `assumed_granted` |
| `reversed`, with a `reason` | The order is refunded | `granted` or `assumed_granted` |

Any other change returns `OUTCOME_CONFLICT`. The job sends a claim that gets one to your review. See [Allowed changes](https://docs.abusezero.com/docs/api-reference/outcomes?utm_source=github&utm_medium=readme#allowed-changes).

### Read `conflicts`

A report that arrives after `outcome.due_at`, or a grant after a deny, can list later outcomes that share identifiers with this claim. The job sends them to your team, who review each one before acting on it. See [Check for conflicts](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#check-for-conflicts-step).

```ts
if (result.conflicts.length > 0) await flagForReview(job.evaluationId, result.conflicts);
```

## What happens on each result

| Result | Evaluate first | Grant first |
|---|---|---|
| `allow` | Applies the discount and keeps the evaluation ID. The person sees the discounted total. If the checkout ended during the call, reports `not_granted` with a reason. | Keeps the discount and the evaluation ID, and ends the payment hold. The person sees the discounted total, ready to pay. If the order was paid during the job, reports `granted`. |
| `deny`, unpaid | Applies no discount and logs `reason.code` with the evaluation ID. The person sees one neutral message. | Removes the discount, reprices the cart and logs `reason.code` with the evaluation ID. The person sees the full price and one neutral message. |
| `deny`, already paid | Doesn't apply: the discount comes only after `allow`. | Records a grant after a deny, with a reason, and logs `reason.code` with the evaluation ID. Your team handles the order from there. |
| Skipped | Applies no discount, alerts the workspace owner and starts a new claim. The person sees the try-again message. | Takes the discount back, alerts the workspace owner and starts a new claim. The person sees the full price and the try-again message. |
| `local_outage` | Applies no discount and keeps the claim, so the next try gets AbuseZero's own result. The person sees the try-again message. | Runs the job again. Only a client with `outage: "allow"` or `"deny"` returns this. |
| Retryable error | Applies no discount, logs the code and request ID, and keeps the claim. The person sees the try-again message. | Runs the job again with the same key, up to your attempt limit. The cart keeps waiting. |
| Non-retryable error | Applies no discount, logs the code and request ID, sends the claim to your review and starts a new claim. The person sees the try-again message. | Sends the claim to your review, takes the discount back and starts a new claim. The same happens when the job runs out of attempts. The person sees the full price and the try-again message. |

[NOTES.md](NOTES.md) covers what to replace, the integration decisions and the edge cases.

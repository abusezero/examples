<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Discount code developer notes

Read this before you copy the sample into your own app.

## Replace the stand-ins

Everything in `src/stand-ins.ts` stands in for your own code and keeps its state in memory, so the AbuseZero calls stay in view.

| Stand-in | What it stands in for | Replace it with |
|---|---|---|
| `currentUser` | Your sessions | Your own session lookup. `emailVerified` is `true` only when your app verified the address. |
| `clientIp` | Your proxy setup | The visitor's address from your trusted proxy chain. Match `trust proxy` in `src/server.ts` to that chain. |
| `findDiscountCode` | Your catalog | Your own promotion records. |
| `newClaimId`, `holdClaim` | Your claims table | A claims table with one claim ID per user and benefit, which issues a new one only after an award or a release. |
| `openCart`, `findCart`, `findOrder`, `createOrder`, `transaction` | Your database | Real transactions. The discount, the hold and the job must commit together. |
| `beginPayment`, `beginRefund` | Your database | One atomic update each: an open cart with no evaluation pending, and an unrefunded order. |
| `applyDiscount`, `removeDiscount`, `cartTotal`, `cartView` | Your pricing and cart code | Your own pricing and cart code. |
| `enqueue`, `retryLater`, `registerWorker`, `MAX_JOB_ATTEMPTS` | Your job queue | A queue that starts a job as soon as it's added and can run it again, with backoff and an attempt limit that suit it. |
| `savedPaymentMethod`, `takePayment`, `refundPayment` | Your payments | Your payment processor, with each idempotency key passed through. Use one name for it on every claim. The fingerprint comes from its server-side data. |
| `reviewClaim`, `flagForReview` | Your review process | Wherever your team reviews claims. |
| `alertWorkspaceOwner` | Your alerting | An alert that reaches the workspace owner, who resolves skips in the AbuseZero dashboard. |
| `NOT_AVAILABLE_MESSAGE`, `TRY_AGAIN_MESSAGE`, `RELOAD_MESSAGE` | Your own wording | Your own wording, still neutral and the same for every deny. |

`src/client/checkout.ts` and `public/checkout.html` stand in for your own checkout page. Copy the `init()`, `observe()` and `forgetBrowser()` calls. `consentTool` in `src/client/checkout.ts` is your consent tool. The page uses two parts of it: its check for a purpose, and its event for a withdrawn consent. Use your tool's own names for both, and the purpose your tool lists the AbuseZero browser SDK under.

The routes read the request body with a type assertion to stay short. Validate it in your own code.

## Integration decisions

**One route per app.** Your app ships one of these routes. Both are here so you can compare them. The sample records which route a claim used and refuses the other with the reload message, so one claim stays on one pattern.

**One claim ID per award.** One claim ID stands for one award, and a cart holds one claim ID at a time. A claim ID changes only after an award or a release: a `not_granted` report, a skip or a non-retryable error. The server creates the ID, and a route refuses one from the page that doesn't match the cart. See [Assign a stable claim ID](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme#assign-a-stable-claim-id-step).

**The claim is saved before the first call.** A retry needs the same idempotency key and the same body. A later request can differ from the first, and the same key with a different body returns `IDEMPOTENCY_CONFLICT`. Saving the first attempt's details on the cart avoids that. See [Reuse the idempotency key on every retry](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme#reuse-the-idempotency-key-on-every-retry-step).

**A new claim after a skip or a non-retryable error.** Neither one has an `allow` or a `deny`, and repeating the same key and body gets the same response. A new claim ID lets the person try again. A retryable error or a local outage keeps the claim, so the next try gets AbuseZero's own result.

**Two clients.** The outage setting belongs to a client. `routeClient` uses `"deny"`, so no discount is applied while AbuseZero can't be reached. `jobClient` uses `"throw"`. No one is waiting, so the job retries. See [the `outage` option](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme#the-outage-option).

**No discount on a skip or an outage.** A skip and a local outage are the two results with no `allow` or `deny` from AbuseZero, and each needs a fallback you choose in advance. This sample chooses no discount, and the person can still buy at full price. If you'd rather honor the code, change those branches and alert your team.

**`report_outcome` with `release_eligibility`.** Applying a code doesn't deliver a discount. Payment does. `report_outcome` makes AbuseZero wait for your report, and `release_eligibility` releases a claim whose report never arrives by `outcome.due_at`. See [Choose how the benefit tracks outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#choose-how-the-benefit-tracks-outcomes-step).

**Outcome reports run as jobs.** Each one is saved in the same transaction as the event it describes, so a paid order is never left unreported and a checkout never waits on a report. The job can run again safely, because each report keeps its key and body.

**Payments and refunds start with one atomic step.** `beginPayment` moves the cart to `paying` before the charge, so a second click finds the cart already taken. `beginRefund` marks the order the same way. Each call carries an idempotency key for your payment processor. A cart in `paying` can't change or be canceled.

**Consent decides collection, not the claim.** The page imports the AbuseZero browser SDK from the package, so the `consent` callback is where your consent tool decides. When it resolves to `false`, the device token is `unavailable:consent_declined`, and the page sends it like any other token. The evaluation still runs. If you load the standalone browser script instead, and your consent tool keeps it from loading at all, send `unavailable:not_loaded` as the device token, as [`free-trial`](../free-trial/) does. Whether and how you ask for consent is your decision. See [Respect consent](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#respect-consent-step).

**Credential headers stay out.** `captureClaim()` leaves out `Authorization`, `Cookie` and `Proxy-Authorization`. If your app uses other headers for credentials, leave those out too.

**The pay route compares the total.** On the grant-first route, a deny reprices the cart. Comparing the total means the person pays the amount they saw.

**One neutral message.** Everyone who's denied sees the same sentence. Act on `result`. `reason.code` is for your team, and it goes to your logs with the evaluation ID. See [Reason codes](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme).

**Report first and notify last.** On a deny, the job saves any report before it tells the person, so the message never gets ahead of your records.

## Edge cases

- **The person presses Apply twice.** On the evaluate-first route, both calls send the same key and body, and both get the original result. On the grant-first route, the second press changes nothing, because the claim already has its job.
- **The person uses the other route for the same claim.** The route refuses it with the reload message.
- **The person presses Pay twice, or Pay during Apply.** The page turns the button off while either request runs, and the server finds the cart in `paying` and refuses a second payment.
- **Your server stops while a cart is in `paying`.** The cart stays there. Have your own scheduled job read the payment from your processor, then complete the order or reopen the cart.
- **The person cancels or pays during an evaluate-first call.** That checkout never got the discount. When the call returns `allow`, the route reports `not_granted` with a reason and starts a new claim. A replayed `allow` on a cart that already holds this evaluation changes nothing.
- **The next claim after a cancel.** Have the next claim wait until the `not_granted` report has been sent, so the canceled claim has stopped counting first. In your own queue, this is a check that the cart's report job has finished.
- **AbuseZero returns a retryable error to a job.** The job runs again with the stored key, up to `MAX_JOB_ATTEMPTS`, then goes to your review.
- **A visitor withdraws consent.** Your consent tool's event calls `forgetBrowser()`, which removes what the SDK stored in that browser. Claim history already recorded in your workspace stays.
- **The device token reaches AbuseZero after it expires.** The evaluation runs with everything else it received, and records the browser data status `expired`. Start jobs at once.
- **The person cancels while the job is running.** Cancel is refused until the job has the result, so the claim's outcome is known before the cart ends.
- **The person pays after `outcome.due_at`.** `granted` is still accepted from `outcome_unknown`, and `conflicts` lists any later outcomes that share identifiers. The job sends them to your team.
- **The checkout goes idle.** People usually leave without pressing Cancel. Call `abandonCart()` from your own scheduled job for carts that have gone idle.
- **A refund arrives while the `granted` report is still queued.** The refund's job sends the saved `granted` report first, so `reversed` is accepted.
- **A job is denied after its order was paid.** The pay route holds payment while the job is pending, so this covers an order with the discount that your team took outside that route. The job records a grant after a deny. A full-price order records nothing.

## Before you use this in production

Work through the [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme). For this pattern, make sure of these too:

- Your production service uses a restricted key with only the [scopes](https://docs.abusezero.com/docs/api-reference/authentication?utm_source=github&utm_medium=readme#scopes) it calls. The routes and jobs need `operations:general`. Creating the benefit needs `operations:configuration`.
- Every place a person can apply the code goes through the route you kept.
- If you kept the grant-first route, every way of taking payment honors the hold.
- Your scheduled job abandons idle carts, so unpaid claims are reported as `not_granted`.
- Your logs keep the `X-Request-ID` of every failed call. The AbuseZero Node.js SDK gives it to you as `requestId`.
- Your review queue receives claims that run out of attempts and every `conflicts` list.
- Your site is in your site list, as [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme#list-your-sites-step) describes.

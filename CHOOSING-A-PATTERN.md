<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/abusezero-lockup-dark.svg"><img src="assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Choosing a pattern: evaluate first or grant first

Every sample in this repo protects one benefit with two routes, one for each pattern. **Evaluating first is the recommended default.** Granting first is an option for a benefit you can take back in full.

- **Evaluate first.** The route evaluates the claim and grants the benefit only on `allow`. [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme) covers this pattern.
- **Grant first.** The route grants the benefit at once and starts a background job. The job evaluates the claim and takes the benefit back on `deny`. [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme) covers this pattern.

The evaluation is the same call either way. Every guarantee of an evaluation holds: one final result within the evaluation's time limit, safe retries with the same idempotency key, and the exact policy version recorded. Only the moment you grant changes.

## Side by side

| | Evaluate first | Grant first |
|---|---|---|
| **When you grant** | After an `allow`. | At once, before the evaluation. |
| **Where the evaluation runs** | In the request that receives the claim. | In a background job that starts at once. |
| **The person** | Continues when the result arrives. | Continues at once. |
| **What the request saves** | The claim, with its `claim_id` and idempotency key. | The grant and the job together, for example in one database transaction. The job carries the idempotency key, the visitor's IP address, user agent and the incoming request without credential headers. |
| **On `allow`** | Grant the benefit. With `report_outcome`, report `granted`. With `assume_granted`, there's nothing to report. | The benefit stays. With `report_outcome`, report `granted`. With `assume_granted`, there's nothing to report. |
| **On `deny`** | Nothing was granted. Show one neutral message. | The job takes the benefit back and tells the person in your own words. |
| **On a skipped evaluation** | Nothing was granted. Apply your own fallback. | The benefit is already active. Apply the fallback you decided in advance. |
| **On a retryable error** | Retry with the same idempotency key. | The job runs again with the same idempotency key. |
| **On a non-retryable error** | Nothing was granted. Log the code and request ID, and show a generic message. | The job takes the benefit back, and the claim goes to your review. |
| **If AbuseZero can't be reached** | The [`outage` option](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme#the-outage-option) in the AbuseZero Node.js SDK decides what your code receives. If you call the AbuseZero REST API directly, your own code decides. | No one is waiting, so the job retries. Its AbuseZero Node.js SDK client uses `outage: "throw"`. |
| **Fits** | The recommended default. | Benefits you can take back in full. |

## Choose by benefit

Decide [benefit by benefit](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step). From the moment you grant a benefit until your job has the result, the benefit is active, so granting first suits benefits you can take back in full.

| Benefit | Pattern |
|---|---|
| Trial days, plan access, a feature | Grant first or evaluate first. On `deny`, you take the benefit back in full. |
| Credits, payouts, referral cash, promotional codes | Evaluate first. These can be used up at once, before your job has the result. |

> **Credits, payouts and promotional codes.** The AbuseZero docs recommend evaluating first for credits, payouts and promotional codes, because they can be used up at once. The grant-first routes in `free-credits`, `discount-code`, `go` and `ruby` are for comparison. For these benefits, copy the evaluate-first route.

## What taking a benefit back means

On `deny`, a grant-first job takes the benefit back. What that means depends on the benefit and on what the person already used.

| Benefit | Take it back | If you can't take all of it back |
|---|---|---|
| Credits | Remove the unused credits. | If some were already spent, record a grant after a deny, with a reason. |
| A trial | End the trial. | If part of the trial was used and you can't take all of it back, record a grant after a deny, with a reason. |
| A discount | Remove the discount and reprice the cart, before payment is taken. | If the order was already paid, record a grant after a deny, with a reason. |

**When you take the benefit back in full,** there's nothing to report. A denied evaluation has no outcome.

**A grant after a deny** reports `granted` on the denied evaluation, with a `reason` of 3 to 500 characters. The evaluation still shows `result: "deny"`, and the claim counts in your claim history like any granted claim. [Record a grant after a deny](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme#record-a-grant-after-a-deny-step) covers the rules.

Act on `result`. [`reason.code`](https://docs.abusezero.com/docs/reason-codes?utm_source=github&utm_medium=readme) is for your team.

## Where to read each pattern

Each sample's `README.md` names its two route files, and its `GUIDE.md` walks through both in the order the code runs.

| Sample | Evaluate first | Grant first |
|---|---|---|
| [`free-credits`](free-credits/) | Credits are added only on `allow`. | Credits are added at once. On `deny`, the unused credits are removed. If some were already spent, the sample records a grant after a deny, with a reason. |
| [`free-trial`](free-trial/) | The trial starts only on `allow`. | The trial starts at once. On `deny`, it ends. If part of the trial can't be taken back, the sample records a grant after a deny, with a reason. |
| [`discount-code`](discount-code/) | The discount is applied only on `allow`. | The discount shows at once, and the job evaluates before payment is taken. On `deny`, the discount is removed and the cart repriced. If the order was already paid, the sample records a grant after a deny, with a reason. |
| [`python`](python/) | The free plan starts only on `allow`. | The free plan starts at once. On `deny`, it ends. If part of the allowance was used, the sample records a grant after a deny, with a reason. |
| [`go`](go/) | Credits are added only on `allow`. | Credits are added at once. On `deny`, the unused credits are removed. If some were already spent, the sample records a grant after a deny, with a reason. |
| [`php`](php/) | The fee is charged and the trial starts only on `allow`. | The fee is charged and the trial starts at once. On `deny`, the fee is refunded and the trial ends. |
| [`ruby`](ruby/) | The reward is added only on `allow`. | The reward is added at once. On `deny`, what's left of it is taken back from both accounts. If part of it was already withdrawn, the sample records a grant after a deny, with a reason. |

`free-trial` and the four language samples use the [webhook version](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#act-on-results-from-a-webhook). Their jobs handle errors and skips, and the results arrive through the `evaluation.completed` event. In `ruby`, the endpoint sends only denied evaluations. For the job-only version, read `free-credits` or `discount-code`.

Before you use either pattern in production, work through the [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme).

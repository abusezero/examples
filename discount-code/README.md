<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Discount code sample

AbuseZero is an abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

This sample protects one benefit, a launch discount, at the moment someone applies a code at checkout. It's an Express server in TypeScript, with the AbuseZero Node.js SDK on the server and the AbuseZero browser SDK on the page.

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## What this sample shows

- Both integration patterns, side by side on one benefit, so you can compare them and copy the one you want.
- Every result an evaluation can end in: skipped, a local outage, a retryable error, a non-retryable error, `deny` and `allow`.
- Respecting consent on the page: a `consent` callback on `observe()`, and `forgetBrowser()` when a visitor withdraws consent.
- Building a Fetch API `Request` from an Express request and sending it with the evaluation.
- Reporting each outcome from a real checkout event: `granted` when the payment succeeds, `not_granted` when the checkout is abandoned and `reversed` on a refund.
- Reading `conflicts` on every report.
- Recording a grant after a deny.

[`GUIDE.md`](GUIDE.md) walks through both routes in the order the code runs. [`NOTES.md`](NOTES.md) covers what to replace, the integration decisions and the edge cases.

## The two patterns

Evaluating first is the recommended pattern. [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step) recommends it for promotional codes, because they can be used up at once. The grant-first route is here so you can compare the two, and it holds payment until the job has the result.

| Pattern | Route file | When the benefit is granted | What happens on a deny |
|---|---|---|---|
| Evaluate first | `src/routes/evaluate-first.ts` | The discount is applied after AbuseZero returns `allow`. | The discount is never applied, and the person sees one neutral message. |
| Grant first | `src/routes/grant-first.ts` | The discount shows in the cart at once. A job evaluates the claim before payment is taken. | The job removes the discount and reprices the cart, and the person sees one neutral message. If the order was already paid, the job records a grant after a deny, with a reason. |

## Files

| File | What it does |
|---|---|
| `src/routes/evaluate-first.ts` | The evaluate-first route. |
| `src/routes/grant-first.ts` | The grant-first route. It saves the discount and the job together. |
| `src/routes/checkout.ts` | The routes both patterns share: the cart, payment, abandoning a checkout and refunds. |
| `src/jobs/evaluate-discount.ts` | The background job behind the grant-first route. |
| `src/jobs/report-outcomes.ts` | The job that sends every outcome report and reads `conflicts`. |
| `src/discount-claim.ts` | Captures one claim's details and evaluates it, for both patterns. |
| `src/abusezero.ts` | The two AbuseZero Node.js SDK clients: `routeClient` and `jobClient`. |
| `src/create-benefit.ts` | Creates the `launch_discount` benefit. |
| `src/client/checkout.ts` | The page's script. It calls `observe()` from the AbuseZero browser SDK with a `consent` callback, and `forgetBrowser()` when a visitor withdraws consent. Your bundler builds it. |
| `public/checkout.html` | A minimal checkout page, which loads the built script as `/checkout.js`. |
| `src/stand-ins.ts` | In-memory stand-ins for your own sessions, database, job queue, payments and review process. |
| `src/server.ts` | The Express app. It mounts the routes and registers the jobs. |
| `package.json`, `tsconfig.json` | The dependency manifest and compiler settings. |

## Related guides

- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme)
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme)
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

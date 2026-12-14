<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Free credits sample

AbuseZero is an abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

This sample protects sign-up credits, one benefit with the key `signup_credits`. It uses Next.js App Router route handlers, the AbuseZero Node.js SDK (`abusezero/server`) and the AbuseZero browser SDK (`abusezero/browser`), in TypeScript.

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## What this sample shows

- **Both patterns on one benefit.** One route evaluates the claim before adding credits. The other adds credits at once and evaluates the claim in a background job.
- **Every result.** Each path handles an allow, a deny, a skipped evaluation, a local outage and an error, retryable or not.
- **Choosing an `outage` behavior.** The evaluate-first route uses `outage: "deny"`. The job uses `outage: "throw"`.
- **A stable `claim_id`.** The server issues one claim ID per award, and the browser and server both use it.
- **What goes with each evaluation.** The user, the visitor's IP address, the device token and the incoming request.
- **Consent.** The form passes a `consent` callback to `observe()`, and calls `forgetBrowser()` when a visitor withdraws consent.
- **A neutral message on a deny.** The person sees one message. Act on `result`. `reason.code` is for your team.

Evaluating first is the recommended pattern, and the one the [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step) guide recommends for credits, because they can be used up at once. The grant-first route is here so you can compare the two.

## The two patterns

| Pattern | Route file | When credits are added | What happens on a deny |
|---|---|---|---|
| Evaluate first | `app/api/credits/evaluate-first/route.ts` | After AbuseZero returns `allow` | Nothing is added. The person sees one neutral message. |
| Grant first | `app/api/credits/grant-first/route.ts` | At once, saved together with the job that evaluates the claim | The job removes the unused credits and tells the person with one neutral message. If some were already spent, it records a grant after a deny, with a reason. |

## Files

| File | What it does |
|---|---|
| `app/signup/page.tsx` | Server-rendered sign-up page. Issues the claim ID. |
| `app/signup/claim-credits-form.tsx` | Client form. Calls `observe()` with a `consent` callback, posts the claim with the device token, and calls `forgetBrowser()` when a visitor withdraws consent. |
| `app/api/credits/evaluate-first/route.ts` | Evaluates the claim, then adds credits on `allow`. |
| `app/api/credits/grant-first/route.ts` | Adds credits at once and starts the job. |
| `jobs/evaluate-credits.ts` | Evaluates the claim for the grant-first route and acts on the result. |
| `lib/abusezero.ts` | The two AbuseZero Node.js SDK clients, `routeClient` and `jobClient`, one for each `outage` behavior. |
| `lib/your-app.ts` | In-memory stand-ins for your own sessions, claims, database, credit ledger and job queue. |
| `scripts/create-benefit.ts` | Creates the `signup_credits` benefit with `createBenefit()`. |
| `app/layout.tsx` | Root layout. |
| `package.json`, `tsconfig.json` | Dependencies and TypeScript settings. |

[GUIDE.md](GUIDE.md) walks through both routes in the order the code runs. [NOTES.md](NOTES.md) covers what to replace, why the code works this way and the edge cases.

## Related guides

- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme)
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme)
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

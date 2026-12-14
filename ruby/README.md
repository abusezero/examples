<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/abusezero-lockup-dark.svg"><img src="../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Ruby referral reward sample

AbuseZero is an abuse prevention API for SaaS. Prevent users from creating extra accounts to repeatedly claim your trials, free plans, credits, and other benefits.

This sample protects a referral reward, one benefit with the key `referral_reward`. It uses Rails 8.1 and the [AbuseZero Ruby SDK](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme) 0.2.0.

A referral reward pays both sides: the person who signed up through a referral link, and the person who shared it. Every extra account someone creates through their own link pays them twice. Each claim is evaluated, so a referral reward goes to people, not to accounts made to collect it.

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## What this sample shows

- **Both patterns on one benefit.** One route evaluates the claim before it adds the reward. The other adds the reward at once, evaluates the claim in a background job and applies a deny from a webhook.
- **Every result.** Each path handles an allow, a deny, a skipped evaluation, a local outage and an error, retryable or not.
- **Choosing an `outage` behavior.** The evaluate-first route's client uses `"deny"`, so nothing is paid out while AbuseZero can't be reached. The jobs' client uses `"throw"`.
- **A stable claim ID and its keys.** The server issues one claim ID per award. The evaluation's idempotency key is `evaluate:<claim id>`, and each outcome report's is `outcome:<evaluation id>:<outcome>`.
- **The `assume_granted` benefit setting.** It reports `not_granted` when the reward couldn't be added, and records a grant after a deny when part of the reward was already withdrawn.
- **What goes with each evaluation.** The user, the visitor's IP address and user agent, the device token and the incoming request.
- **Denied results from a webhook.** The endpoint sends only denied evaluations of this benefit. The controller checks each request with `AbuseZero.verify_webhook`, and the job skips test events and duplicate deliveries.
- **Setup in code.** A runner script creates the benefit and the webhook endpoint, and stores the endpoint's signing secret, which is returned once.
- **Consent.** The page loads the browser script only when your consent tool allows it, sends `unavailable:not_loaded` when the script didn't load, and calls `forgetBrowser()` when a visitor withdraws consent.
- **A neutral message on a deny.** The person sees one message. Act on `result`. `reason.code` is for your team.

A reward can be withdrawn at once, before a background job has the result, so evaluating first is the recommended pattern. The grant-first route is here to compare. The [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme#choose-a-benefit-that-fits-step) guide covers which benefits suit it.

## The two patterns

| Pattern | Route | When the reward is added | What happens on a deny |
|---|---|---|---|
| Evaluate first | `evaluate_first` in `referral_rewards_controller.rb` | After AbuseZero returns `allow` | Nothing is added. The person sees one neutral message. |
| Grant first | `grant_first` in `referral_rewards_controller.rb` | At once, with the job that evaluates the claim | The webhook takes back what's left of the reward in both accounts and tells the person with one neutral message. |

## Files

| File | What it does |
|---|---|
| `config/routes.rb` | The page, the two claim routes and the webhook route. |
| `app/controllers/referral_rewards_controller.rb` | Renders the page with its claim ID, and holds the evaluate-first and grant-first routes. |
| `app/controllers/abusezero_webhooks_controller.rb` | Checks each webhook request with `AbuseZero.verify_webhook` and queues the event. |
| `app/services/referral_claims.rb` | Builds the evaluation input both routes send, and holds the helpers the routes and jobs share. |
| `app/services/abuse_zero_clients.rb` | The two AbuseZero Ruby SDK clients, one for each `outage` behavior, one of each per thread. |
| `app/jobs/evaluate_referral_claim_job.rb` | Evaluates grant-first claims. Handles errors and skipped evaluations. |
| `app/jobs/handle_abusezero_event_job.rb` | Skips test events and duplicates, and applies a deny to grant-first claims. |
| `script/set_up_abusezero.rb` | Creates the `referral_reward` benefit and its webhook endpoint, and stores the signing secret. |
| `app/support/your_app.rb` | Stand-ins for your own signed-in user, claims, reward balances, review, alerting, notices and secret store. |
| `app/views/referral_rewards/show.html.erb` | The page. Loads the standalone browser script when your consent tool allows it, and posts the claim with the device token. |
| `Gemfile` | The gems. |

[GUIDE.md](GUIDE.md) walks through the code in the order it runs. [NOTES.md](NOTES.md) covers what to replace, why the code works this way and the edge cases.

## Related guides

- [AbuseZero Ruby SDK](https://docs.abusezero.com/docs/tools/ruby-sdk?utm_source=github&utm_medium=readme)
- [Protect a benefit end to end](https://docs.abusezero.com/docs/guides/protect-a-benefit?utm_source=github&utm_medium=readme)
- [Evaluate in the background](https://docs.abusezero.com/docs/guides/evaluate-in-the-background?utm_source=github&utm_medium=readme)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)
- [Receive webhooks](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme)
- [Handle outages and retries](https://docs.abusezero.com/docs/guides/outages-and-retries?utm_source=github&utm_medium=readme)
- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

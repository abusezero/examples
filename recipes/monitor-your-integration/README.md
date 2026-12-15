<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/abusezero-lockup-dark.svg"><img src="../../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Monitor your integration

This recipe keeps watch over your AbuseZero integration with the [AbuseZero Node.js SDK](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme) 0.16.0. A scheduled check reads the integration status and recent skipped evaluations, and a worker follows your workspace's account events. Both alert your team when something needs attention. It follows [Monitor your integration](https://docs.abusezero.com/docs/guides/monitor-your-integration?utm_source=github&utm_medium=readme).

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## Files

| File | What it does |
|---|---|
| `check-integration.ts` | A scheduled check. Alerts on each part of the integration that has a next step, and on evaluations skipped in the last day. |
| `follow-account-events.ts` | Follows the events feed and alerts on low or exhausted credits, a failed payment, an expiring key and the webhook daily limit. |
| `your-app.ts` | Stand-ins for your alerting and for saving the feed's cursor. Replace each one with your own code. |

## Things to know

- **The status read does the checking.** `integrationStatus()` checks keys, the browser script, evaluations, outcome reports, webhooks and credits, and each part that needs attention carries a `next_step` written for your team.
- **Skipped evaluations are claims AbuseZero didn't evaluate,** for example while credits ran out. Your code decided what to do with each one at the time. The check tells your team they happened.
- **Save the cursor after each page.** The feed returns events oldest first. Handle a page's events, then save its `next_cursor`, so a restart carries on from the last event handled.
- **No public address needed.** The events feed reads the same account events an endpoint can subscribe to. To receive them as webhooks instead, subscribe an endpoint to them. See [Receive webhooks](https://docs.abusezero.com/docs/guides/receive-webhooks?utm_source=github&utm_medium=readme).
- **Every account event reaches the feed,** including payments received and plan changes. The worker alerts only on the ones that need someone to act.

## Related guides

- [Monitor your integration](https://docs.abusezero.com/docs/guides/monitor-your-integration?utm_source=github&utm_medium=readme)
- [Account and integration status](https://docs.abusezero.com/docs/api-reference/account-status?utm_source=github&utm_medium=readme)
- [Events](https://docs.abusezero.com/docs/api-reference/events?utm_source=github&utm_medium=readme)
- [Webhook events](https://docs.abusezero.com/docs/api-reference/webhook-events?utm_source=github&utm_medium=readme#account-events)

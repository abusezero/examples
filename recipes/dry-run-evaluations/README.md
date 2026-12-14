<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/abusezero-lockup-dark.svg"><img src="../../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Dry-run evaluations

A dry-run evaluation runs a claim through the full evaluation and returns the result, without creating a claim, an evaluation or an outcome. This recipe runs dry-run evaluations of claims whose right result your team already knows, with the [AbuseZero Node.js SDK](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme) 0.15.0, and reports any that come out differently. It follows [Test changes safely](https://docs.abusezero.com/docs/guides/test-changes-safely?utm_source=github&utm_medium=readme).

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## Files

| File | What it does |
|---|---|
| `dry-run-known-claims.ts` | Runs a dry-run evaluation of each known claim and reports results that differ from what's expected, and claims that weren't evaluated. |
| `your-app.ts` | Stand-ins for your known claims and your alerting. Replace each one with your own code. |

## Use it

`dryRunKnownClaims` takes a name for the run, such as the date. It's for after you change a benefit's settings. A retry with the same run name returns the same answers, and a new run name evaluates every claim again.

## Things to know

- **Same input, same evaluation.** A dry-run evaluation takes the same input as an evaluation, so build it with the same code your app uses for real claims.
- **Act on `result`.** The recipe compares `result` with the result you expect, the same field your app acts on.
- **Dry-run evaluations use credits** like evaluations. They have their own rate limit, separate from evaluations. Keep the set of known claims small.
- **A skipped dry run** means the workspace couldn't evaluate the claim, for example while credits ran out. The recipe reports it instead of comparing.
- **To test a policy change against real traffic,** replay it or simulate it instead. Replays and simulations reuse your past evaluations and don't use credits. See [Test against past traffic](https://docs.abusezero.com/docs/guides/test-changes-safely?utm_source=github&utm_medium=readme#test-against-past-traffic-step).

## Related guides

- [Test changes safely](https://docs.abusezero.com/docs/guides/test-changes-safely?utm_source=github&utm_medium=readme)
- [Dry-run evaluations, simulations and replays](https://docs.abusezero.com/docs/api-reference/dry-run-evaluations-simulations-replays?utm_source=github&utm_medium=readme)
- [Go-live checklist](https://docs.abusezero.com/docs/guides/go-live-checklist?utm_source=github&utm_medium=readme)

<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/abusezero-lockup-dark.svg"><img src="../../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Import claim history

Importing the benefits you granted before AbuseZero means a user who already had one is recognized from their first evaluation. This recipe sends your past trials from code with the [AbuseZero Node.js SDK](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme) 0.15.0, in batches, then reviews and confirms each import. It follows [Import claim history](https://docs.abusezero.com/docs/guides/import-claim-history?utm_source=github&utm_medium=readme).

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## Files

| File | What it does |
|---|---|
| `import-claim-history.ts` | Sends the rows in batches of up to 1,000, waits until each import is ready to review, reports the rows that need attention and confirms. |
| `your-app.ts` | Stand-ins for reading your granted trials and telling your team. Replace each one with your own code. |

## How it works

1. **Send the rows.** Each batch is one import, with its own idempotency key. A rerun sends the same batches with the same keys, and AbuseZero returns the same imports instead of new ones.
2. **Wait until it's ready to review.** AbuseZero checks every row in the background and holds the import. Nothing is added yet.
3. **Review the problems.** When some rows need attention, the recipe lists them for your team: the row number, the kind of problem and the field, never the value.
4. **Confirm.** Confirming adds the ready rows and skips the rest. Once confirmed, an import runs to the end.

## Things to know

- **Send your `claim_id` whenever you have one.** It's the same ID your evaluations send, so a later evaluation of the same claim recognizes it.
- **An import never changes what's already there.** Rows already in your claim history count as `present`, and importing the same claim again doesn't add it twice.
- **A held import expires after 7 days.** Confirm or discard it before then. Discarding adds nothing.
- **To add rows without review, send `confirm: true`.** For a scripted backfill you've already checked, AbuseZero adds the ready rows as soon as every row is checked, and skips the rows that need attention.
- **To fix a row instead of skipping it,** use `fixImportRow` while the import is ready to review, or correct your source and send those rows in a new import.
- **For a one-time export from another system,** import a CSV file instead, or a spreadsheet in the dashboard. See [Import a CSV file](https://docs.abusezero.com/docs/guides/import-claim-history?utm_source=github&utm_medium=readme#import-a-csv-file).

## Related guides

- [Import claim history](https://docs.abusezero.com/docs/guides/import-claim-history?utm_source=github&utm_medium=readme)
- [Imports reference](https://docs.abusezero.com/docs/api-reference/imports?utm_source=github&utm_medium=readme)
- [Report outcomes](https://docs.abusezero.com/docs/guides/report-outcomes?utm_source=github&utm_medium=readme)

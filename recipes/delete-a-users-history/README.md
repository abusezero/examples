<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/abusezero-lockup-dark.svg"><img src="../../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Delete a user's history

Deleting a user's history removes their claims and outcomes from your workspace, for example when they ask you to erase their data. This recipe does it in two steps with the [AbuseZero Node.js SDK](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme) 0.16.0: a dry-run deletion to check what would be removed, then the deletion itself, followed until it finishes. It follows [Export and delete data](https://docs.abusezero.com/docs/guides/export-and-delete-data?utm_source=github&utm_medium=readme).

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## Files

| File | What it does |
|---|---|
| `delete-a-users-history.ts` | `dryRunDeletion` returns the counts. `deleteUsersHistory` checks nothing changed, requests the deletion and waits until it's complete or blocked. |

## How it works

1. **Name the user the way your evaluations did.** `selectorFor` uses your user ID when your evaluations sent `subject.external_id`, and the email address otherwise.
2. **Run a dry-run deletion.** Show its `counts` to the person who asked for the deletion: claims, outcomes and files.
3. **Request the deletion.** `deleteUsersHistory` takes the `confirmation` from the dry run that was checked. It runs the dry run again and requests the deletion only if the confirmation still matches, so the deletion removes what was checked.
4. **Follow it.** The recipe reads the deletion until it's `complete` or `blocked`.

## Things to know

- **A deletion is permanent and can't be undone.** Afterwards, the user can qualify for your benefits again.
- **Files go too.** Because export files and uploaded import files can hold the user's data, the deletion removes every one stored in the workspace. The user's rows also leave every import that's waiting for review.
- **Shared devices and networks are kept** when other users also used them.
- **Two conflicts mean try again later:** an import is adding its rows (`IMPORTS_IN_PROGRESS`), or this user's history is already being deleted (`DELETION_IN_PROGRESS`).
- **A blocked deletion needs help.** Contact AbuseZero support with the deletion's ID.
- **To check the result,** run a new dry-run deletion for the same user. It returns zero claims and outcomes.

## Related guides

- [Export and delete data](https://docs.abusezero.com/docs/guides/export-and-delete-data?utm_source=github&utm_medium=readme)
- [Data deletions reference](https://docs.abusezero.com/docs/api-reference/data-deletions?utm_source=github&utm_medium=readme)

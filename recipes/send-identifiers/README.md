<a href="https://abusezero.com/?utm_source=github&utm_medium=readme"><picture><source media="(prefers-color-scheme: dark)" srcset="../../assets/abusezero-lockup-dark.svg"><img src="../../assets/abusezero-lockup-light.svg" alt="AbuseZero" width="120"></picture></a>

# Send identifiers

Every identifier you send is checked against your workspace's full claim history, so the more you send, the more connections AbuseZero can see. This recipe builds the identifiers part of an evaluation with the [AbuseZero Node.js SDK](https://docs.abusezero.com/docs/tools/server-sdk?utm_source=github&utm_medium=readme) 0.15.0: a payment method fingerprint, a hashed phone number and a hashed custom identifier, alongside the device token. It follows [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme).

This is reference code, written to be read and copied from. It isn't meant to be run or deployed.

## Files

| File | What it does |
|---|---|
| `register-custom-identifier.ts` | Registers the `license_id` custom identifier once, with its key version. |
| `identifiers.ts` | `identifiersFor` builds the `identifiers` object from what your app knows about the account. |

## Use it

`register-custom-identifier.ts` registers the custom identifier once per workspace. Then `identifiersFor` builds the `identifiers` of every evaluation:

```ts
const evaluation = await abusezero.evaluate({
  benefit: "pro_trial",
  claim_id: claimId,
  subject: { external_id: user.id, email: user.email, email_verified: user.emailVerified },
  identifiers: identifiersFor({ deviceToken, paymentFingerprint, phone: { e164: user.phone, verified: user.phoneVerified } }),
}, `evaluate:${claimId}`);
```

`identifiers.ts` reads two values from the environment: `IDENTIFIER_HASH_SECRET`, a secret only your servers hold, and `PAYMENT_ACCOUNT_ID`, the processor account that issues your fingerprints. Keep the secret and the key version the same for as long as new claims should match earlier ones. A new secret or a new key version starts a new history for that identifier.

## Things to know

- **Hash in your own code, on your server.** `createPhoneHash` and `createCustomIdentifier` compute a keyed hash, so AbuseZero never receives the raw phone number or license ID. `createPhoneHash` needs the number in E.164 format.
- **Fingerprints match within one provider and scope.** Send the same `provider` and `scope` with every claim, and the fingerprint from your processor's server-side data.
- **`phone_verified` goes with every phone hash.** Set it to `true` only when your app verified the number.
- **Register before you send.** A custom identifier's key and key version are registered once, in code or in **Developers → Custom identifiers**. One that isn't registered returns `UNSUPPORTED_FIELD`. See [Custom identifiers](https://docs.abusezero.com/docs/concepts/custom-identifiers?utm_source=github&utm_medium=readme).

## Related guides

- [Send identifiers](https://docs.abusezero.com/docs/guides/send-identifiers?utm_source=github&utm_medium=readme)
- [Custom identifiers](https://docs.abusezero.com/docs/concepts/custom-identifiers?utm_source=github&utm_medium=readme)
- [Set up browser protection](https://docs.abusezero.com/docs/guides/set-up-browser-protection?utm_source=github&utm_medium=readme)

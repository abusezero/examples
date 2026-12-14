// Builds the identifiers an evaluation sends: the device token, a payment method fingerprint, a hashed
// phone number and a hashed custom identifier. Phone numbers and custom identifiers are hashed on your
// server with a secret only you hold, so AbuseZero matches them without receiving the raw value.

import { createCustomIdentifier, createPhoneHash, type EvaluationRequest } from "abusezero/server";

// The secret every hash uses, and your own label for it. Keep both the same for as long as new claims
// should match earlier ones: a new secret or a new key version starts a new history.
const HASH_SECRET = process.env.IDENTIFIER_HASH_SECRET!;
const KEY_VERSION = "v1";

// A name for your payment processor, and the processor account that issues your fingerprints.
// Fingerprints match only within the same provider and scope, so keep both the same for every claim.
const PAYMENT_PROVIDER = "card_processor";
const PAYMENT_SCOPE = process.env.PAYMENT_ACCOUNT_ID!;

// What your app knows about the account making the claim.
export type ClaimDetails = {
  // The token the browser SDK returned, unchanged, or unavailable:not_loaded.
  deviceToken: string;
  // The fingerprint your payment processor assigns to the payment method, from its server-side data.
  // Never send card numbers or other card details.
  paymentFingerprint?: string;
  // The phone number in E.164 format, such as +14155550123, and whether your app verified it.
  phone?: { e164: string; verified: boolean };
  // The account's software license ID.
  licenseId?: string;
};

export function identifiersFor(details: ClaimDetails): NonNullable<EvaluationRequest["identifiers"]> {
  const identifiers: NonNullable<EvaluationRequest["identifiers"]> = { device_token: details.deviceToken };

  if (details.paymentFingerprint) {
    identifiers.payment = {
      provider: PAYMENT_PROVIDER,
      scope: PAYMENT_SCOPE,
      fingerprint: details.paymentFingerprint,
    };
  }

  // A phone hash always travels with phone_verified. Either one alone is refused.
  if (details.phone) {
    identifiers.phone_hash = createPhoneHash({ secret: HASH_SECRET, keyVersion: KEY_VERSION, e164: details.phone.e164 });
    identifiers.phone_verified = details.phone.verified;
  }

  // Up to 10 custom identifiers, each registered first with its key and key version.
  if (details.licenseId) {
    identifiers.custom = [
      createCustomIdentifier({ secret: HASH_SECRET, keyVersion: KEY_VERSION, key: "license_id", value: details.licenseId }),
    ];
  }

  return identifiers;
}

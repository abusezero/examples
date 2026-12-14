import type { Request as ExpressRequest } from "express";
import type { AbuseZero } from "abusezero/server";
import { clientIp, newClaimId, savedPaymentMethod, type Cart, type User } from "./stand-ins.js";

// What the person sees. Every deny gets the same neutral message.
export const NOT_AVAILABLE_MESSAGE = "This code can't be used on this order.";
export const TRY_AGAIN_MESSAGE =
  "Your code couldn't be applied right now. You can try again or check out at full price.";
export const RELOAD_MESSAGE = "Reload this page and try again.";

export type DiscountPattern = "evaluate-first" | "grant-first";

// Everything one evaluation sends. Both routes save this before the first attempt,
// so every retry of the claim sends the same idempotency key and the same body.
// The pattern stays on your side: it records which route this claim used.
export type DiscountClaim = {
  pattern: DiscountPattern;
  claimId: string;
  idempotencyKey: string;
  userId: string;
  email: string;
  emailVerified: boolean;
  ip?: string;
  userAgent?: string;
  deviceToken: string;
  payment: { provider: string; scope: string; fingerprint: string };
  request: { method: string; url: string; headers: Record<string, string> };
};

// AbuseZero doesn't need these, so they're never stored with a claim or a job.
const CREDENTIAL_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

export function captureClaim(
  req: ExpressRequest,
  cart: Cart,
  user: User,
  deviceToken: string,
  pattern: DiscountPattern,
): DiscountClaim {
  // A claim carried from an earlier cart keeps its original details, so it sends
  // the same key and the same body.
  if (cart.carriedClaim) return cart.carriedClaim;

  // Express gives a Node.js request, so copy its headers into plain strings.
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || CREDENTIAL_HEADERS.has(name)) continue;
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }

  return {
    pattern,
    claimId: cart.claimId,
    idempotencyKey: `evaluate:${cart.claimId}`,
    userId: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    ip: clientIp(req),
    // context.user_agent accepts up to 512 characters.
    userAgent: req.get("user-agent")?.slice(0, 512),
    deviceToken,
    payment: savedPaymentMethod(user.id),
    request: {
      method: req.method,
      url: `${req.protocol}://${req.get("host")}${req.originalUrl}`,
      headers,
    },
  };
}

export function evaluateDiscount(client: AbuseZero, claim: DiscountClaim) {
  return client.evaluate(
    {
      benefit: "launch_discount",
      claim_id: claim.claimId,
      subject: {
        external_id: claim.userId,
        email: claim.email,
        email_verified: claim.emailVerified,
      },
      context: { ip: claim.ip, user_agent: claim.userAgent },
      identifiers: { device_token: claim.deviceToken, payment: claim.payment },
    },
    claim.idempotencyKey,
    // The AbuseZero Node.js SDK takes the incoming request as a Fetch API Request,
    // built here from the original method, full URL and headers.
    {
      request: new Request(claim.request.url, {
        method: claim.request.method,
        headers: claim.request.headers,
      }),
    },
  );
}

// A skip or a request AbuseZero can't accept has no allow or deny, and the same
// key returns the same response. A new claim ID lets the person try again.
export function startNewClaim(cart: Cart): void {
  cart.claimId = newClaimId();
  cart.claim = null;
  cart.carriedClaim = null;
}

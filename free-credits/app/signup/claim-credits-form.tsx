"use client";

import { useActionState, useEffect } from "react";
import { forgetBrowser, init, observe } from "abusezero/browser";

// A publishable key is safe in page code. It can only send browser data.
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_ABUSEZERO_PUBLISHABLE_KEY!;

// Point the form at the pattern you use. Evaluating first is the recommended default.
// The other route is /api/credits/grant-first.
const CLAIM_ROUTE = "/api/credits/evaluate-first";

// Your consent tool, loaded on the page before this code. The form uses two parts of it: its check
// for a purpose, and its event for a withdrawn consent, which returns a function that stops
// listening. Use your tool's own names for both.
declare const consentTool: {
  allows(purpose: string): boolean;
  onWithdraw(listener: () => void): () => void;
};

export function ClaimCreditsForm({ claimId }: { claimId: string }) {
  // Reports once per page load that the AbuseZero browser SDK is installed on this site.
  useEffect(() => init({ key: PUBLISHABLE_KEY }), []);

  // When a visitor withdraws consent, forgetBrowser() removes what the SDK stored in this browser.
  useEffect(() => consentTool.onWithdraw(forgetBrowser), []);

  const [message, claimCredits, pending] = useActionState(async () => {
    // Call observe() when the person submits, with the claim ID the server evaluates. It never
    // throws: when there's no browser data, the device token carries the reason. Send it either way.
    const { deviceToken } = await observe({
      key: PUBLISHABLE_KEY,
      claimId,
      // Collection runs unless this resolves to false. Then the SDK sends no browser data for this
      // claim, and the device token is unavailable:consent_declined.
      consent: () => consentTool.allows("security"),
    });

    try {
      const response = await fetch(CLAIM_ROUTE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimId, deviceToken }),
      });
      const body = (await response.json()) as { message: string };
      return body.message;
    } catch {
      return "Your credits couldn't be added right now. Try again in a minute.";
    }
  }, "");

  return (
    <form action={claimCredits}>
      <button type="submit" disabled={pending}>
        Claim credits
      </button>
      <p role="status">{message}</p>
    </form>
  );
}

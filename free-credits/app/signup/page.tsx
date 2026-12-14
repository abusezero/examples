import type { Metadata } from "next";
import { connection } from "next/server";
import { claimFor, currentUser } from "@/lib/your-app";
import { ClaimCreditsForm } from "./claim-credits-form";

// The browser tab and screen readers name the page with this title.
export const metadata: Metadata = {
  title: "Claim your sign-up credits",
};

// The last step of sign-up: your own flow has already created the account and its session.
export default async function SignUpPage() {
  // Render this page for each request, so every person gets their own claim ID.
  await connection();

  const user = await currentUser();

  // The server issues the claim ID. The form sends it back with the device token, so the browser
  // and the server use the same claim ID.
  const claim = await claimFor(user.id);

  return (
    <main>
      <h1>Claim your sign-up credits</h1>
      <ClaimCreditsForm claimId={claim.id} />
    </main>
  );
}

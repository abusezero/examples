// Grant first: credits are added at once, and a background job evaluates the claim. The AbuseZero
// docs recommend evaluating first for credits, because they can be used up at once, before the job
// has the result. See app/api/credits/evaluate-first/route.ts for that pattern.

import { evaluateCreditsJob, type EvaluateCreditsJob } from "@/jobs/evaluate-credits";
import {
  NOT_AVAILABLE_MESSAGE,
  clientIp,
  creditStatus,
  currentUser,
  db,
  enqueue,
  findClaim,
  grantCredits,
} from "@/lib/your-app";
import { captureRequest } from "@/lib/abusezero";

// The longest values the AbuseZero REST API accepts for these fields.
const MAX_REQUEST_URL_LENGTH = 4096;
const MAX_DEVICE_TOKEN_LENGTH = 4096;

export async function POST(request: Request) {
  const { claimId, deviceToken } = (await request.json()) as { claimId: string; deviceToken: unknown };
  const user = await currentUser();

  // The claim ID comes back from the browser, so confirm it belongs to this user and this route.
  // Credits are added before the job runs, so refuse anything the job can't send first.
  const claim = await findClaim(claimId, user.id, "grant_first");
  if (
    !claim ||
    typeof deviceToken !== "string" ||
    deviceToken.length === 0 ||
    deviceToken.length > MAX_DEVICE_TOKEN_LENGTH ||
    request.url.length > MAX_REQUEST_URL_LENGTH
  ) {
    return Response.json({ message: "Reload this page and try again." }, { status: 409 });
  }

  const incoming = captureRequest(request);

  // Capture everything the job needs now. The IP address, user agent and incoming request come
  // from this request. In the job, an address read from the connection would be your server's.
  const job: EvaluateCreditsJob = {
    claimId: claim.id,
    // Stored with the job, so every run sends the same key and a retry never evaluates twice.
    idempotencyKey: `evaluate:${claim.id}`,
    userId: user.id,
    email: user.email,
    emailVerified: user.emailVerified,
    ip: clientIp(request),
    // context.user_agent accepts up to 512 characters.
    userAgent: request.headers.get("user-agent")?.slice(0, 512),
    deviceToken,
    request: incoming,
  };

  // Save the grant and the job together, so every claim you grant is evaluated. A resubmitted form
  // adds no second grant and no second job. The queue starts the job at once, because the device
  // token is short-lived.
  const added = await db.transaction(async tx => {
    const granted = await grantCredits(tx, user.id, claim.id);
    if (granted) await enqueue(tx, evaluateCreditsJob, job);
    return granted;
  });

  if (added) return Response.json({ message: "Your sign-up credits are ready." });

  // A resubmitted form. If the job already took the credits back, show the same neutral message.
  const status = await creditStatus(claim.id);
  return Response.json({
    message: status === "removed" ? NOT_AVAILABLE_MESSAGE : "You've already claimed these credits.",
  });
}

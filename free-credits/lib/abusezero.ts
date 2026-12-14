import { AbuseZero } from "abusezero/server";

// Two clients with one key, because the right outage behavior depends on who is waiting.
// Both stay in server code. A secret key never reaches the browser.

// For the evaluate-first route. A person is waiting, and credits can be used up at once.
// With "deny", nothing is granted until AbuseZero answers.
export const routeClient = new AbuseZero({
  key: process.env.ABUSEZERO_SECRET_KEY!,
  outage: "deny",
});

// AbuseZero doesn't need these headers, so they're never stored.
const CREDENTIAL_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

// The incoming request as plain values, for storing with a claim or a job.
export function captureRequest(request: Request) {
  return {
    method: request.method,
    url: request.url,
    headers: Object.fromEntries([...request.headers].filter(([name]) => !CREDENTIAL_HEADERS.has(name))),
  };
}

// For background jobs and one-off scripts. No one is waiting, so a job retries instead of
// deciding the claim locally.
export const jobClient = new AbuseZero({
  key: process.env.ABUSEZERO_SECRET_KEY!,
  outage: "throw",
});

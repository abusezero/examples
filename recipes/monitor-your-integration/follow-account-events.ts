// Follows your workspace's account events from the events feed, with no public address needed, and alerts
// your team when one needs attention. It's a long-lived worker. It saves its place after each page,
// so a restart carries on from the last event it handled. It needs a key with the operations:general scope.

import { AbuseZero, type WebhookEvent } from "abusezero/server";
import { alertTeam, loadSavedCursor, saveCursor } from "./your-app";

const abusezero = new AbuseZero({ key: process.env.ABUSEZERO_SECRET_KEY!, outage: "throw" });

export async function followAccountEvents(signal: AbortSignal) {
  // Each read waits up to 25 seconds for the next event, and short outages are waited out.
  for await (const page of abusezero.followEvents({ cursor: await loadSavedCursor(), signal })) {
    for (const event of page.data) await handle(event);
    await saveCursor(page.next_cursor);
  }
}

async function handle(event: WebhookEvent) {
  switch (event.type) {
    case "credits.low":
      await alertTeam("AbuseZero credits are running low.");
      break;
    case "credits.exhausted":
      await alertTeam("AbuseZero credits have run out. New evaluations are skipped until credits are added.");
      break;
    case "payment.failed":
      await alertTeam("An AbuseZero payment didn't go through.");
      break;
    case "api_key.expiring":
      await alertTeam("An AbuseZero API key expires soon.");
      break;
    case "webhook.daily_limit_reached":
      await alertTeam("AbuseZero reached the daily webhook delivery limit.");
      break;
    default:
      // Other account events, such as payments received and plan changes, need no alert.
      break;
  }
}

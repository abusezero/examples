<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="csrf-token" content="{{ csrf_token() }}" />
    <title>Start your trial</title>
  </head>
  <body>
    <main>
      <h1>Start your trial</h1>

      <form id="trial-form" data-claim-id="{{ $claimId }}">
        <button type="submit" data-url="/trial/evaluate-first">Start trial (evaluate first)</button>
        <button type="submit" data-url="/trial/grant-first">Start trial (grant first)</button>
      </form>

      <p id="message" role="status"></p>
    </main>

    <script type="module">
      // consentTool is your consent tool, loaded on this page before this script. The page uses two
      // parts of it: its check for a purpose, and its event for a withdrawn consent. Use your tool's
      // own names for both.
      //
      // The standalone browser script of the AbuseZero browser SDK loads only when your consent tool
      // allows it. With the publishable key in its address, the script reports in by itself. sdk
      // resolves to null when the script didn't load on the page: your consent tool kept it from
      // loading, or the browser couldn't fetch it.
      const sdk = consentTool.allows("security")
        ? import("https://abusezero.com/sdk/abusezero-browser-0.16.0.js?key={{ $publishableKey }}").catch(() => null)
        : Promise.resolve(null);

      // When a visitor withdraws consent, forgetBrowser() removes what the SDK stored in this
      // browser. A script that never loaded stored nothing.
      consentTool.onWithdraw(async () => (await sdk)?.forgetBrowser());

      // The device token for one claim.
      async function deviceTokenFor(claimId) {
        // The script didn't load on the page, so the page sends the status that says so.
        const loaded = await sdk;
        if (!loaded) return "unavailable:not_loaded";

        // observe() never throws, and its token goes to your server whatever its status.
        const { deviceToken } = await loaded.observe({
          key: "{{ $publishableKey }}",
          claimId,
          // A visitor can withdraw consent after the page loads. When this resolves to false, the
          // SDK sends no browser data for this claim, and the device token is
          // unavailable:consent_declined.
          consent: () => consentTool.allows("security"),
        });
        return deviceToken;
      }

      const form = document.querySelector("#trial-form");

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const url = event.submitter.dataset.url;

        // Use the claim ID your server evaluates.
        const claimId = form.dataset.claimId;
        const deviceToken = await deviceTokenFor(claimId);

        try {
          const response = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "X-CSRF-TOKEN": document.querySelector('meta[name="csrf-token"]').content,
            },
            body: JSON.stringify({ claim_id: claimId, device_token: deviceToken }),
          });

          const { message } = await response.json();
          document.querySelector("#message").textContent = message;
        } catch {
          // Your server couldn't be reached.
          document.querySelector("#message").textContent = "Your trial couldn't be started right now. Try again in a minute.";
        }
      });
    </script>
  </body>
</html>

# Creates the benefit both routes evaluate, and the webhook endpoint that receives its denied results.
# A workspace needs it once. It needs a key with the operations:configuration scope. The routes and the
# jobs need only operations:general.

begin
  abusezero = AbuseZeroClients.job_client

  benefit = abusezero.create_benefit({
    "name" => "Referral reward",
    "key" => ReferralClaims::BENEFIT_KEY,
    "policy_key" => "balanced",
    "protection_mode" => "protect",
    "config" => {
      "eligibility" => { "kind" => "once" },
      # Every allowed claim counts as granted straight away, and you report only exceptions.
      "outcome_tracking" => "assume_granted"
    }
  }, idempotency_key: "create-benefit-referral-reward")
  puts "Created benefit #{benefit["id"]}."

  endpoint = abusezero.create_webhook_endpoint({
    # The endpoint's URL must be HTTPS on a public host name.
    "url" => "#{ENV.fetch("APP_ORIGIN")}/webhooks/abusezero",
    "events" => ["evaluation.completed"],
    # Limited to this benefit, so other benefits' events never reach this route. An allow needs no
    # action, so the endpoint sends only denied evaluations.
    "benefit_ids" => [benefit["id"]],
    "denied_only" => true
  }, idempotency_key: "create-webhook-endpoint-referral-reward")

  # The signing secret is returned once, in this response. Store it now, where your app reads it as
  # ABUSEZERO_WEBHOOK_SECRET. Reading it again later needs operations:management.
  path = YourApp.store_signing_secret(endpoint["secret"])
  puts "Added webhook endpoint #{endpoint["id"]}. Its signing secret is in #{path}."
rescue AbuseZero::Error => error
  abort "#{error.message} (#{error.code}, request #{error.request_id})"
end

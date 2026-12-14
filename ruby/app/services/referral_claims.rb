# The evaluation both claim routes send, and the helpers both routes, the job and the webhook share.

module ReferralClaims
  # The benefit every evaluation names. script/set_up_abusezero.rb creates it.
  BENEFIT_KEY = "referral_reward"

  # The longest values the evaluation accepts for these fields.
  CLAIM_ID_LIMIT = 128
  DEVICE_TOKEN_LIMIT = 4096

  # Whether the posted claim ID and device token are values the evaluation accepts. A claim that
  # fails is refused before anything is added.
  def self.acceptable?(claim_id, device_token)
    !claim_id.empty? && claim_id.length <= CLAIM_ID_LIMIT &&
      !device_token.empty? && device_token.length <= DEVICE_TOKEN_LIMIT
  end

  # What one claim sends: its idempotency key and the evaluation input. It's built while the request
  # that carries the claim is in hand, so a job can send it later with the visitor's details instead
  # of your server's.
  def self.attempt(request, user, claim_id, device_token)
    # The incoming request. incoming_request leaves out credential headers, such as Cookie and the
    # page's CSRF token, so they're never stored with the claim. The URL starts with APP_ORIGIN, the
    # origin your app is served from, so it never comes from a header the visitor sent.
    incoming = AbuseZero.incoming_request(
      method: request.request_method,
      url: ENV.fetch("APP_ORIGIN") + request.fullpath,
      headers: headers_of(request)
    )

    input = {
      "benefit" => BENEFIT_KEY,
      "claim_id" => claim_id,
      "subject" => {
        "external_id" => user.id.to_s,
        "email" => user.email,
        # True only when your app has verified the address.
        "email_verified" => user.email_verified
      },
      # The token the page sent, unchanged: the one the AbuseZero browser SDK returned, whatever its
      # status, or unavailable:not_loaded when the script didn't load on the page.
      "identifiers" => { "device_token" => device_token },
      "request" => incoming
    }

    # The visitor's address. Set your trusted proxies, so request.remote_ip is the visitor's address
    # and not your proxy's. Without one, the evaluation still runs.
    context = {}
    context["ip"] = request.remote_ip if request.remote_ip.present?
    # The evaluation accepts up to 512 characters.
    context["user_agent"] = request.user_agent[0, 512] if request.user_agent.present?
    input["context"] = context unless context.empty?

    # One key per claim, so a retry returns the original result instead of evaluating twice.
    { "key" => "evaluate:#{claim_id}", "input" => input }
  end

  # The request's headers by their HTTP names, as the evaluation and webhook checks read them.
  def self.headers_of(request)
    request.headers.env.filter_map { |name, value|
      next unless name.start_with?("HTTP_") && value.is_a?(String)

      [name.delete_prefix("HTTP_").tr("_", "-").downcase, value]
    }.to_h
  end

  # Keeps the code and request ID of a failed call for your team. Include the request ID when you
  # contact support.
  def self.log_call_error(claim_id, error)
    Rails.logger.warn("AbuseZero call failed: claim=#{claim_id} code=#{error.code} status=#{error.status} " \
                      "retryable=#{error.retryable} request=#{error.request_id}")
  end

  # Logs a denied claim for your team. The reason code says why. The person never sees it.
  def self.log_denied(claim_id, evaluation)
    Rails.logger.info("Claim denied: evaluation=#{evaluation["id"]} claim=#{claim_id} reason=#{evaluation.dig("reason", "code")}")
  end

  # Reports one outcome on an evaluation and returns the outcomes its conflicts list. The key is
  # outcome:<evaluation id>:<outcome>, so reporting the same outcome again changes nothing.
  def self.report_outcome(abusezero, evaluation_id, outcome, reason)
    report = abusezero.outcome(
      { "outcome" => outcome, "reason" => reason },
      path: { "id" => evaluation_id },
      idempotency_key: "outcome:#{evaluation_id}:#{outcome}"
    )
    report["conflicts"] || []
  end
end

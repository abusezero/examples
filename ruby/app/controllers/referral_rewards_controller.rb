# The referral reward page and its two claim routes. A person who signed up through someone's
# referral link claims the reward, and both of them get it.
#
# Evaluate first: AbuseZero evaluates the claim, and the reward is added only on allow. This is the
# pattern the AbuseZero docs recommend for a payout, because a reward can be withdrawn at once.
#
# Grant first: the reward is added at once, and a background job evaluates the claim. It's here to
# compare. EvaluateReferralClaimJob handles errors and skipped evaluations, and the
# evaluation.completed webhook in HandleAbusezeroEventJob applies deny.

class ReferralRewardsController < ApplicationController
  ADDED_MESSAGE = "Your referral reward is in your account."
  ALREADY_CLAIMED_MESSAGE = "You've already claimed this reward."
  TRY_AGAIN_MESSAGE = "Your reward couldn't be added right now. Try again in a minute."
  RELOAD_MESSAGE = "Reload this page and try again."

  # A retried report sends the same body with the same key, so this text never changes.
  NOT_GRANTED_REASON = "The reward couldn't be added to the accounts."

  def show
    # Only a person who signed up through a referral link has a claim. The page renders its claim ID,
    # and both routes evaluate that same ID.
    claim = YourApp.claim_for(YourApp.signed_in_user)
    return head(:not_found) unless claim

    @claim_id = claim.id
    @publishable_key = ENV.fetch("ABUSEZERO_PUBLISHABLE_KEY")
    # The page is a whole document, so it renders without your layout.
    render layout: false
  end

  def evaluate_first
    user = YourApp.signed_in_user
    claim = posted_claim(user, :evaluate_first)
    return reply(:conflict, RELOAD_MESSAGE) unless claim

    # A retry must send the same idempotency key with the same body. A later submission can differ
    # from the first, so the route stores the first attempt and sends it every time.
    attempt = YourApp.save_claim_attempt(claim, ReferralClaims.attempt(request, user, claim.id, params[:device_token]))
    abusezero = AbuseZeroClients.route_client

    begin
      evaluation = abusezero.evaluate(attempt["input"], idempotency_key: attempt["key"])
    rescue AbuseZero::Error => error
      return call_failed(claim, error)
    end

    # Skipped: AbuseZero decided nothing, and the outage setting doesn't apply. New skip reasons can
    # appear, so handle every skip the same way. Nothing is added. The same key can return this skip
    # again, so the claim is released and the next page render issues a new claim ID.
    if evaluation["status"] == "skipped"
      YourApp.alert_workspace_owner(evaluation["reason"])
      YourApp.release_claim(claim)
      return reply(:service_unavailable, RELOAD_MESSAGE)
    end

    # Local outage: AbuseZero couldn't be reached, and this client's "deny" setting answered. It isn't
    # a decision about the person, so test for it before reading result. Trying again sends the stored
    # key and body, and returns AbuseZero's own result.
    if evaluation["source"] == "local_outage"
      ReferralClaims.log_call_error(claim.id, evaluation["error"])
      return reply(:service_unavailable, TRY_AGAIN_MESSAGE)
    end

    # Deny: nothing is added. Act on result. The person sees one neutral message, and the reason code
    # is logged for your team.
    unless evaluation["result"] == "allow"
      ReferralClaims.log_denied(claim.id, evaluation)
      return reply(:forbidden, YourApp::NOT_AVAILABLE_MESSAGE)
    end

    # Allow: add the reward to both accounts. This benefit uses assume_granted, so a grant needs no
    # report. add_reward adds it once per claim ID, so a replayed allow after an earlier attempt added
    # it changes nothing.
    begin
      ActiveRecord::Base.transaction { YourApp.add_reward(claim) }
      return reply(:ok, ADDED_MESSAGE)
    rescue StandardError => error
      Rails.logger.error("Reward grant failed: evaluation=#{evaluation["id"]} claim=#{claim.id} error=#{error.class}")
    end

    # The allow couldn't be delivered. Report not_granted, so the claim stops counting and the person
    # can claim again. The same key would return this allow again, so the claim is released and the
    # next page render issues a new claim ID.
    begin
      ReferralClaims.report_outcome(abusezero, evaluation["id"], "not_granted", NOT_GRANTED_REASON)
    rescue AbuseZero::Error => error
      return call_failed(claim, error)
    end
    YourApp.release_claim(claim)
    reply(:service_unavailable, RELOAD_MESSAGE)
  end

  def grant_first
    user = YourApp.signed_in_user
    claim = posted_claim(user, :grant_first)
    return reply(:conflict, RELOAD_MESSAGE) unless claim

    # Capture everything the job needs now. The IP address, user agent and incoming request come from
    # this request. In the job, they would be your server's.
    YourApp.save_claim_attempt(claim, ReferralClaims.attempt(request, user, claim.id, params[:device_token]))

    # Save the reward and the job together, so every claim you grant is evaluated. add_reward adds the
    # reward once per claim ID, so a resubmitted form adds no second reward and no second job. The job
    # starts as soon as the transaction commits, because the device token is short-lived.
    begin
      added = ActiveRecord::Base.transaction do
        YourApp.add_reward(claim).tap { |added_now| EvaluateReferralClaimJob.perform_later(claim.id) if added_now }
      end
    rescue StandardError => error
      # No evaluation has run yet, so there's nothing to report.
      Rails.logger.error("Reward grant failed: claim=#{claim.id} error=#{error.class}")
      return reply(:service_unavailable, TRY_AGAIN_MESSAGE)
    end
    return reply(:ok, ADDED_MESSAGE) if added

    # A resubmitted form. If the webhook already took the reward back, show the same neutral message
    # as a deny.
    return reply(:ok, YourApp::NOT_AVAILABLE_MESSAGE) if YourApp.reward_status(claim.id) == :taken_back

    reply(:ok, ALREADY_CLAIMED_MESSAGE)
  end

  private

  # The claim ID comes back from the browser. Accept only one issued to this user, on the route this
  # claim started on, with values the evaluation accepts. Anything else is refused before anything is
  # added.
  def posted_claim(user, route)
    claim_id = params[:claim_id]
    device_token = params[:device_token]
    return unless claim_id.is_a?(String) && device_token.is_a?(String)
    return unless ReferralClaims.acceptable?(claim_id, device_token)

    YourApp.find_claim(claim_id, user, route)
  end

  # Answers a failed AbuseZero call. Nothing was added.
  def call_failed(claim, error)
    ReferralClaims.log_call_error(claim.id, error)

    # Retryable errors include rate limits, which are always raised, whatever the outage setting. Only
    # these keep the claim. Trying again sends the stored key and body, so nothing runs twice.
    return reply(:service_unavailable, TRY_AGAIN_MESSAGE) if error.retryable

    # A non-retryable error, such as an invalid request. The stored body would fail the same way, so
    # the claim is released and the next page render issues a new claim ID.
    YourApp.release_claim(claim)
    reply(:internal_server_error, RELOAD_MESSAGE)
  end

  def reply(status, message)
    render json: { message: message }, status: status
  end
end

# Applies each AbuseZero event after the webhook route has verified it. The endpoint sends only
# denied evaluations of this benefit, and the job takes back the grant-first reward.

class HandleAbusezeroEventJob < ApplicationJob
  # A retried report sends the same body with the same key, so this text never changes.
  PARTLY_WITHDRAWN_REASON = "Part of the reward was withdrawn before the result arrived."

  # A retryable error runs the event again. Every step is safe to run twice. When every attempt
  # fails, the claim goes to your review.
  retry_on AbuseZero::Error, wait: :polynomially_longer, attempts: 8 do |job, error|
    YourApp.review_claim(job.arguments.first.dig("data", "claim_id"), error.code, error.request_id)
  end

  def perform(event)
    # A test event's data is a sample, so it never reaches your records.
    return if event["test"]

    # Delivery is at least once, and a repeat carries the same event ID.
    return if YourApp.event_handled?(event["id"])

    apply_result(event["data"]) if event["type"] == "evaluation.completed"

    # Recorded after the work, so an event that fails partway runs again.
    YourApp.mark_event_handled(event["id"])
  end

  private

  def apply_result(evaluation)
    return unless evaluation["benefit"] == ReferralClaims::BENEFIT_KEY

    # Find the claim by the claim_id you sent. A claim that went through the evaluate-first route
    # already acted on its result.
    claim = YourApp.find_claim_by_id(evaluation["claim_id"])
    return unless claim&.route == :grant_first

    # Allow: the reward stays. This benefit uses assume_granted, so there's nothing to report.
    return if evaluation["result"] == "allow"

    # Deny: act on result. The reason code is logged for your team.
    ReferralClaims.log_denied(claim.id, evaluation)

    # Take back what's left of the reward in both accounts. When all of it comes back, a denied
    # evaluation has no outcome and there's nothing to report.
    record_partly_withdrawn(claim, evaluation) unless YourApp.take_back_reward(claim.id)

    # Every step above is safe to run again, and the once key keeps the notice to one, so telling the
    # person comes last, with one neutral message.
    YourApp.notify_user(claim.user_id, YourApp::NOT_AVAILABLE_MESSAGE, "reward-denied:#{claim.id}")
  end

  # Part of the reward was already withdrawn, so the claim was partly delivered. Record a grant after a
  # deny, so the claim counts in your claim history like any granted claim.
  def record_partly_withdrawn(claim, evaluation)
    abusezero = AbuseZeroClients.job_client
    begin
      conflicts = ReferralClaims.report_outcome(abusezero, evaluation["id"], "granted", PARTLY_WITHDRAWN_REASON)
    rescue AbuseZero::Error => error
      ReferralClaims.log_call_error(claim.id, error)
      raise if error.retryable

      YourApp.review_claim(claim.id, error.code, error.request_id)
      return
    end

    # Outcomes recorded in the meantime that share identifiers with this claim. Review each one before
    # you act on it.
    YourApp.review_claim(claim.id, "conflicts:#{conflicts.join(",")}", nil) if conflicts.any?
  end
end

# The background half of the grant-first pattern. The reward is already added, so this job evaluates
# the claim. Errors and skipped evaluations reach only this response, so the job handles them. The
# evaluation.completed webhook in HandleAbusezeroEventJob applies deny.

class EvaluateReferralClaimJob < ApplicationJob
  # Retryable errors run the same job again with the stored key, so a retry never runs or bills a
  # second evaluation. When every attempt fails, no result will arrive for this claim. The reward
  # stays, and the claim goes to your review.
  retry_on AbuseZero::Error, wait: :polynomially_longer, attempts: 10 do |job, error|
    YourApp.review_claim(job.arguments.first, error.code, error.request_id)
  end

  def perform(claim_id)
    # The attempt the route stored, so every run sends the same key and body.
    attempt = YourApp.find_claim_by_id(claim_id).attempt
    abusezero = AbuseZeroClients.job_client

    begin
      evaluation = abusezero.evaluate(attempt["input"], idempotency_key: attempt["key"])
    rescue AbuseZero::Error => error
      ReferralClaims.log_call_error(claim_id, error)
      raise if error.retryable

      # A non-retryable error, such as an invalid request. No result will arrive for this claim, so
      # take back what's left of the reward and send the claim to your review.
      YourApp.take_back_reward(claim_id)
      YourApp.review_claim(claim_id, error.code, error.request_id)
      return
    end

    # Skipped: no allow or deny was decided, and the reward is already added. Decide in advance what a
    # skipped claim gets. This job keeps the reward and sends the claim to your review.
    if evaluation["status"] == "skipped"
      YourApp.alert_workspace_owner(evaluation["reason"])
      YourApp.review_claim(claim_id, "skipped:#{evaluation["reason"]}", nil)
      return
    end

    # Only with outage "allow" or "deny". This client raises the error instead, so the branch stays for
    # a client whose setting changes later. Raising the outage's error runs the job again.
    raise evaluation["error"] if evaluation["source"] == "local_outage"

    # Allow and deny: the evaluation.completed event applies the result, in HandleAbusezeroEventJob.
  end
end

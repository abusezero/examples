# Receives AbuseZero webhooks. script/set_up_abusezero.rb adds the endpoint for evaluation.completed,
# limited to this benefit and to denied evaluations.
#
# ActionController::API applies neither your sign-in nor Rails' CSRF check. AbuseZero signs every
# request instead, and verify_webhook checks that signature.

class AbusezeroWebhooksController < ActionController::API
  def create
    # request.raw_post holds the exact bytes AbuseZero sent, which the signature covers.
    # verify_webhook checks the signature with the current and previous signing secrets, and refuses a
    # request more than 5 minutes old. It returns the event only when the request is from AbuseZero.
    # After a rotation, both secrets are set for 24 hours, and a secret that isn't set is skipped.
    event = AbuseZero.verify_webhook(
      payload: request.raw_post,
      headers: ReferralClaims.headers_of(request),
      secret: [ENV.fetch("ABUSEZERO_WEBHOOK_SECRET"), ENV["ABUSEZERO_WEBHOOK_SECRET_PREVIOUS"]]
    )
  rescue AbuseZero::WebhookVerificationError
    head :bad_request
  else
    # Reply within 10 seconds and do the work afterwards. Other event types get the same 2xx, because
    # new types can be added within v1.
    HandleAbusezeroEventJob.perform_later(event)
    head :no_content
  end
end

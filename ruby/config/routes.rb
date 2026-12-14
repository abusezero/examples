# The page, the two claim routes and the webhook route.

Rails.application.routes.draw do
  get "referral-reward", to: "referral_rewards#show"
  post "referral-reward/evaluate-first", to: "referral_rewards#evaluate_first"
  post "referral-reward/grant-first", to: "referral_rewards#grant_first"

  post "webhooks/abusezero", to: "abusezero_webhooks#create"
end

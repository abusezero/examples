# Stand-ins for your own app: its signed-in user, referral claims, reward balances, review queue,
# alerts and notices. They keep their state in Rails.cache, so the sample reads end to end. Replace
# each one with your own code. NOTES.md lists what each one stands for.

require "securerandom"

module YourApp
  NOT_AVAILABLE_MESSAGE = "The referral reward isn't available for this account."

  # The reward each account gets, in cents.
  REWARD_CENTS = 1000

  SignedInUser = Data.define(:id, :email, :email_verified)
  Claim = Data.define(:id, :user_id, :referrer_id, :route, :attempt)

  class << self
    # The signed-in person. Rails' authentication generator sets Current.user. Return your own user's
    # ID and email, and whether your app has verified the address.
    def signed_in_user
      user = Current.user
      SignedInUser.new(id: user.id.to_s, email: user.email_address, email_verified: false)
    end

    # The open claim for a person who signed up through a referral link, or a new one. nil for
    # anyone else.
    def claim_for(user)
      referrer_id = Rails.cache.read("referred-by:#{user.id}")
      return unless referrer_id

      claim_id = Rails.cache.fetch("open-claim:#{user.id}") { SecureRandom.uuid }
      Rails.cache.write("claim:#{claim_id}", { "user_id" => user.id, "referrer_id" => referrer_id }, unless_exist: true)
      find_claim_by_id(claim_id)
    end

    # The claim with this ID when it's open, belongs to this user and started on this route. The
    # first route a claim uses is recorded.
    def find_claim(claim_id, user, route)
      return unless Rails.cache.read("open-claim:#{user.id}") == claim_id

      record = Rails.cache.read("claim:#{claim_id}")
      return unless record && record["user_id"] == user.id

      record["route"] ||= route
      return unless record["route"] == route

      Rails.cache.write("claim:#{claim_id}", record)
      find_claim_by_id(claim_id)
    end

    def find_claim_by_id(claim_id)
      record = Rails.cache.read("claim:#{claim_id}")
      return unless record

      Claim.new(id: claim_id, user_id: record["user_id"], referrer_id: record["referrer_id"],
                route: record["route"], attempt: record["attempt"])
    end

    # Keeps a claim's first attempt and returns it, whatever later submissions send.
    def save_claim_attempt(claim, attempt)
      record = Rails.cache.read("claim:#{claim.id}")
      record["attempt"] ||= attempt
      Rails.cache.write("claim:#{claim.id}", record)
      record["attempt"]
    end

    # Closes the claim, so the next page render issues a new claim ID.
    def release_claim(claim)
      Rails.cache.delete("open-claim:#{claim.user_id}")
    end

    # Adds the reward to the new account and to the account that shared the link, once per claim ID.
    # Returns true when this call added it.
    def add_reward(claim)
      return false unless Rails.cache.write("reward:#{claim.id}", "added", unless_exist: true)

      [claim.user_id, claim.referrer_id].each { |id| Rails.cache.increment("balance:#{id}", REWARD_CENTS) }
      true
    end

    # :added, :taken_back or nil.
    def reward_status(claim_id)
      Rails.cache.read("reward:#{claim_id}")&.to_sym
    end

    # Takes back what's left of the reward in both accounts. Returns false when part of either was
    # already withdrawn. Safe to run twice.
    def take_back_reward(claim_id)
      claim = find_claim_by_id(claim_id)
      if Rails.cache.read("reward:#{claim_id}") == "added"
        Rails.cache.write("reward:#{claim_id}", "taken_back")
        [claim.user_id, claim.referrer_id].each { |id| Rails.cache.decrement("balance:#{id}", REWARD_CENTS) }
      end
      !Rails.cache.exist?("withdrawn:#{claim_id}")
    end

    # Sends a claim to the place your team reviews claims.
    def review_claim(claim_id, why, request_id)
      Rails.logger.warn("Review claim #{claim_id}: #{why} #{request_id}")
    end

    # Tells your workspace owner that an evaluation was skipped.
    def alert_workspace_owner(reason)
      Rails.logger.error("Evaluation skipped: #{reason}")
    end

    # Sends a notice once per key.
    def notify_user(user_id, message, once_key)
      Rails.cache.write("notice:#{once_key}", [user_id, message], unless_exist: true)
    end

    def event_handled?(event_id)
      Rails.cache.exist?("event:#{event_id}")
    end

    def mark_event_handled(event_id)
      Rails.cache.write("event:#{event_id}", true)
    end

    # Writes the webhook signing secret to a new file only your user can read, and returns its path.
    # Store it in your secret store instead.
    def store_signing_secret(secret)
      path = Rails.root.join("storage", "webhook-signing-secret")
      File.open(path, File::WRONLY | File::CREAT | File::EXCL, 0o600) { |file| file.puts(secret) }
      path
    end
  end
end

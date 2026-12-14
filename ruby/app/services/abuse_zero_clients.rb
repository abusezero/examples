# The two AbuseZero Ruby SDK clients, one for each outage behavior. A client sends one request at a
# time, so each server or job thread gets its own, created on first use and reused for the life of
# the thread. The secret key stays on your server.

module AbuseZeroClients
  class << self
    # For the evaluate-first route. A person is waiting, and a reward can be withdrawn at once. With
    # "deny", nothing is added until AbuseZero answers.
    def route_client
      Thread.current.thread_variable_get(:abusezero_route) ||
        Thread.current.thread_variable_set(:abusezero_route, connect("deny"))
    end

    # For jobs and the setup task. No one is waiting, so a job runs again instead of deciding the
    # claim locally.
    def job_client
      Thread.current.thread_variable_get(:abusezero_job) ||
        Thread.current.thread_variable_set(:abusezero_job, connect("throw"))
    end

    private

    def connect(outage)
      AbuseZero::Client.new(key: ENV.fetch("ABUSEZERO_SECRET_KEY"), outage: outage)
    end
  end
end

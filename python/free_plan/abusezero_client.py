"""The two AbuseZero Python SDK clients, one for each outage behavior.

Each is created once per worker process and reused across requests. Both stay on
your server. A secret key never reaches the browser.
"""

import atexit
import os

from abusezero import AbuseZero

# For the evaluate-first view. A person is waiting, and with "deny", nothing is
# granted until AbuseZero answers. The view tests for a local outage before it reads
# the result, so nobody sees the deny message because of an outage.
route_client = AbuseZero(key=os.environ["ABUSEZERO_SECRET_KEY"], outage="deny")

# For background jobs and the setup command. No one is waiting, so a job runs again
# instead of deciding the claim locally.
job_client = AbuseZero(key=os.environ["ABUSEZERO_SECRET_KEY"], outage="throw")

# Close both clients when the worker process exits.
atexit.register(route_client.close)
atexit.register(job_client.close)

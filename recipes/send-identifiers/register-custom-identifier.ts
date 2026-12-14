// Registers the license_id custom identifier. A workspace needs it once, before any evaluation sends a
// license ID. It needs a key with the operations:configuration scope.

import { AbuseZero } from "abusezero/server";

const abusezero = new AbuseZero({ key: process.env.ABUSEZERO_SECRET_KEY!, outage: "throw" });

// The key and key version every evaluation sends with this identifier. A key or key version that
// isn't registered is refused with UNSUPPORTED_FIELD.
await abusezero.registerCustomIdentifier({
  key: "license_id",
  key_version: "v1",
  description: "Software license ID",
}, "register-license-id-v1");

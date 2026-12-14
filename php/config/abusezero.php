<?php

// The AbuseZero keys and secrets, read from the environment. Keep them out of your code and your
// repository.

return [
    // A secret key, for your server only. The routes and the jobs need the operations:general scope.
    // The abusezero:set-up command also needs operations:configuration.
    'key' => env('ABUSEZERO_SECRET_KEY'),

    // The publishable key, for the page. It's safe in page code, because it can only send browser
    // data.
    'publishable' => env('ABUSEZERO_PUBLISHABLE_KEY'),

    // The webhook endpoint's signing secret, and the previous one while you rotate it.
    'webhook' => [
        env('ABUSEZERO_WEBHOOK_SECRET'),
        env('ABUSEZERO_WEBHOOK_SECRET_PREVIOUS'),
    ],
];

<?php

// Receives AbuseZero webhooks. The abusezero:set-up command adds the endpoint for
// evaluation.completed, limited to this benefit.

namespace App\Http\Controllers;

use AbuseZero\Helpers;
use AbuseZero\WebhookVerificationError;
use App\Jobs\HandleAbuseZeroEvent;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

final class AbuseZeroWebhookController
{
    public function __invoke(Request $request): Response
    {
        // verifyWebhook checks the signature against the exact bytes AbuseZero sent, with the current
        // and the previous signing secret, and refuses a request more than 5 minutes old. It returns
        // the event only when the request is from AbuseZero.
        try {
            $event = Helpers::verifyWebhook($request->getContent(), $request->headers->all(), config('abusezero.webhook'));
        } catch (WebhookVerificationError) {
            return response()->noContent(400);
        }

        // Reply within 10 seconds and do the work afterwards. Other event types get the same 2xx,
        // because new types can be added within v1.
        HandleAbuseZeroEvent::dispatch($event);

        return response()->noContent();
    }
}

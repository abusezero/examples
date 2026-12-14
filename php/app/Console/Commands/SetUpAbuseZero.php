<?php

// Creates the benefit both routes evaluate, and the webhook endpoint that receives its results. A
// workspace needs it once. It needs a key with the operations:configuration scope. The routes and the
// jobs need only operations:general.

namespace App\Console\Commands;

use AbuseZero\AbuseZeroError;
use AbuseZero\Client;
use App\AbuseZero\TrialClaims;
use App\YourApp;
use Illuminate\Console\Command;

final class SetUpAbuseZero extends Command
{
    protected $signature = 'abusezero:set-up';

    protected $description = 'Create the introductory trial benefit and its webhook endpoint';

    public function handle(Client $abusezero): int
    {
        // The endpoint's URL must be HTTPS on a public host name.
        $webhookUrl = rtrim((string) config('app.url'), '/') . '/webhooks/abusezero';

        try {
            $benefit = $abusezero->createBenefit([
                'name' => 'Introductory trial',
                'key' => TrialClaims::BENEFIT_KEY,
                'policy_key' => 'balanced',
                'protection_mode' => 'protect',
                'config' => [
                    'eligibility' => ['kind' => 'once'],
                    // The fee is charged after the evaluation, and a payment can be declined. With
                    // report_outcome, an allowed claim waits for your report: granted once the trial
                    // starts, or not_granted when the payment is declined.
                    'outcome_tracking' => 'report_outcome',
                    // A claim whose report never arrives keeps counting, so a lost report never lets
                    // the same person claim again.
                    'missing_outcome_behavior' => 'hold_eligibility',
                ],
            ], idempotencyKey: 'create-benefit-intro-trial');
            $this->info("Created benefit {$benefit['id']}.");

            $endpoint = $abusezero->createWebhookEndpoint([
                'url' => $webhookUrl,
                'events' => ['evaluation.completed'],
                // Limited to this benefit, so other benefits' events never reach this route.
                'benefit_ids' => [$benefit['id']],
            ], idempotencyKey: 'create-webhook-endpoint-intro-trial');
        } catch (AbuseZeroError $error) {
            $this->error("{$error->getMessage()} ({$error->errorCode}, request {$error->requestId})");

            return self::FAILURE;
        }

        // The signing secret is returned once, in this response. Store it now, where your app reads it
        // as ABUSEZERO_WEBHOOK_SECRET. Reading it again later needs operations:management.
        $path = YourApp::storeSigningSecret($endpoint['secret']);
        $this->info("Added webhook endpoint {$endpoint['id']}. Its signing secret is in {$path}.");

        return self::SUCCESS;
    }
}

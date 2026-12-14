<?php

// Handles one verified AbuseZero event, and applies each grant-first result.

namespace App\Jobs;

use App\AbuseZero\TrialClaims;
use App\YourApp;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;

final class HandleAbuseZeroEvent implements ShouldQueue
{
    use Queueable;

    public int $tries = 10;

    public function __construct(public array $event)
    {
    }

    public function backoff(): array
    {
        return [10, 30, 60, 120, 300];
    }

    public function handle(): void
    {
        // A test event's data is a sample, so it never reaches your records.
        if (($this->event['test'] ?? false) === true) {
            return;
        }

        // Delivery is at least once, and a repeat carries the same event ID.
        if (YourApp::eventHandled($this->event['id'])) {
            return;
        }

        if ($this->event['type'] === 'evaluation.completed') {
            $this->applyResult($this->event['data']);
        }

        // Recorded after the work, so an event that fails partway runs again.
        YourApp::markEventHandled($this->event['id']);
    }

    private function applyResult(array $evaluation): void
    {
        if ($evaluation['benefit'] !== TrialClaims::BENEFIT_KEY) {
            return;
        }

        // Find the claim by the claim_id you sent. Only grant-first claims are applied here. The
        // evaluate-first route, and the job for a claim that started during an outage, act on their own
        // results.
        $claimId = $evaluation['claim_id'];
        if (YourApp::startedBeforeResult($claimId) !== 'grant-first') {
            return;
        }

        // Allow: the trial stays, and the claim is reported granted. Deny: act on result. The fee is
        // refunded and the trial ends.
        if ($evaluation['result'] === 'allow') {
            TrialClaims::applyAllow($claimId, $evaluation['id']);
        } else {
            TrialClaims::applyDeny($claimId, $evaluation);
        }
    }
}

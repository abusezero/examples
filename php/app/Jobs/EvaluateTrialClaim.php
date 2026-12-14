<?php

// Evaluates a claim whose trial started before AbuseZero answered: every grant-first claim, and an
// evaluate-first claim that started during an outage. Errors and skipped evaluations reach only this
// job, so it handles them.

namespace App\Jobs;

use AbuseZero\AbuseZeroError;
use AbuseZero\Client;
use App\AbuseZero\TrialClaims;
use App\YourApp;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Throwable;

final class EvaluateTrialClaim implements ShouldQueue
{
    use Queueable;

    // Attempts before the claim goes to your review. Choose a limit that suits your queue.
    public int $tries = 10;

    public function __construct(public string $claimId, public bool $startedDuringOutage = false)
    {
    }

    // Seconds to wait before each new attempt.
    public function backoff(): array
    {
        return [10, 30, 60, 120, 300];
    }

    // $abusezero is the job client, with outage "throw".
    public function handle(Client $abusezero): void
    {
        // Every attempt sends the stored key and body, so a retry never runs or bills a second
        // evaluation.
        $attempt = YourApp::claim($this->claimId)['attempt'];

        try {
            $evaluation = $abusezero->evaluate($attempt['input'], idempotencyKey: $attempt['key']);
        } catch (AbuseZeroError $error) {
            TrialClaims::logCallError($this->claimId, $error);

            // Retryable errors run the job again, after the backoff.
            if ($error->retryable) {
                throw $error;
            }

            // A non-retryable error, such as an invalid request. No result will arrive for this claim,
            // so the trial stays and the claim goes to your review.
            YourApp::reviewClaim($this->claimId, $error->errorCode, $error->requestId);

            return;
        }

        // Skipped: no allow or deny was decided, and the trial may already have started. Decide in
        // advance what a skipped claim gets. This job keeps the trial and sends the claim to your
        // review.
        if (($evaluation['status'] ?? null) === 'skipped') {
            YourApp::alertWorkspaceOwner((string) $evaluation['reason']);
            YourApp::reviewClaim($this->claimId, 'skipped');

            return;
        }

        // A grant-first claim gets its allow or deny from the evaluation.completed webhook.
        if (! $this->startedDuringOutage) {
            return;
        }

        // A claim that started during an outage acts on its result here. Act on result. The reason
        // code is logged for your team.
        if ($evaluation['result'] === 'allow') {
            TrialClaims::applyAllow($this->claimId, $evaluation['id']);
        } else {
            TrialClaims::applyDeny($this->claimId, $evaluation);
        }
    }

    // Every attempt failed. The trial stays, and the claim goes to your review.
    public function failed(?Throwable $error): void
    {
        YourApp::reviewClaim($this->claimId, 'attempts');
    }
}

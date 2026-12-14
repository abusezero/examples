<?php

// Reports one outcome on an evaluation. The key is outcome:<evaluation id>:<outcome>, so a retried
// job, or the same outcome reported again, changes nothing.

namespace App\Jobs;

use AbuseZero\AbuseZeroError;
use AbuseZero\Client;
use App\AbuseZero\TrialClaims;
use App\YourApp;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Throwable;

final class ReportTrialOutcome implements ShouldQueue
{
    use Queueable;

    // Attempts before the claim goes to your review. The report is due by the evaluation's
    // outcome.due_at, so keep the backoff short.
    public int $tries = 8;

    public function __construct(
        public string $claimId,
        public string $evaluationId,
        public string $outcome,
        public ?string $reason = null,
    ) {
    }

    // Seconds to wait before each new attempt.
    public function backoff(): array
    {
        return [5, 15, 30, 60, 120];
    }

    public function handle(Client $abusezero): void
    {
        $input = ['outcome' => $this->outcome];
        if ($this->reason !== null) {
            $input['reason'] = $this->reason;
        }

        try {
            $report = $abusezero->outcome($input, ['id' => $this->evaluationId], "outcome:{$this->evaluationId}:{$this->outcome}");
        } catch (AbuseZeroError $error) {
            TrialClaims::logCallError($this->claimId, $error);

            if ($error->retryable) {
                throw $error;
            }

            YourApp::reviewClaim($this->claimId, $error->errorCode, $error->requestId);

            return;
        }

        // Outcomes listed in conflicts go to your review before you act on them.
        if (($report['conflicts'] ?? []) !== []) {
            YourApp::reviewClaim($this->claimId, 'conflicts: ' . implode(', ', $report['conflicts']));
        }
    }

    // Every attempt failed, so the report didn't arrive. The claim goes to your review.
    public function failed(?Throwable $error): void
    {
        YourApp::reviewClaim($this->claimId, "report: {$this->outcome}");
    }
}

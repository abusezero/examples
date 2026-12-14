<?php

// The evaluation both claim routes send, and what the jobs and the webhook do with a result on a claim
// whose trial started before AbuseZero answered.

namespace App\AbuseZero;

use AbuseZero\AbuseZeroError;
use App\Jobs\ReportTrialOutcome;
use App\YourApp;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

final class TrialClaims
{
    // The benefit every evaluation names. The abusezero:set-up command creates it.
    public const BENEFIT_KEY = 'intro_trial';

    // A retried report sends the same body with the same key, so this text never changes.
    public const FEE_DECLINED_REASON = 'The payment for the trial fee was declined.';

    // The longest values the evaluation accepts for these fields.
    private const CLAIM_ID_LIMIT = 128;
    private const DEVICE_TOKEN_LIMIT = 4096;

    // Headers the evaluation doesn't need. They're left out before the attempt is stored with the claim.
    private const UNSTORED_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'x-csrf-token', 'x-xsrf-token'];

    // Whether the posted claim ID and device token are values the evaluation accepts. A claim that
    // fails is refused before anything is charged.
    public static function acceptable(string $claimId, string $deviceToken): bool
    {
        return $claimId !== '' && strlen($claimId) <= self::CLAIM_ID_LIMIT
            && $deviceToken !== '' && strlen($deviceToken) <= self::DEVICE_TOKEN_LIMIT;
    }

    // What one claim sends: its idempotency key and the evaluation input. It's built while the request
    // that carries the claim is in hand, so a job can send it later with the visitor's details instead
    // of your server's.
    public static function attempt(Request $request, string $claimId, string $deviceToken): array
    {
        $user = $request->user();

        $headers = $request->headers->all();
        foreach (self::UNSTORED_HEADERS as $name) {
            unset($headers[$name]);
        }

        $input = [
            'benefit' => self::BENEFIT_KEY,
            'claim_id' => $claimId,
            'subject' => [
                'external_id' => (string) $user->getAuthIdentifier(),
                'email' => $user->email,
                // True only when your app has verified the address.
                'email_verified' => $user->hasVerifiedEmail(),
            ],
            // The token the page sent, unchanged: the one the AbuseZero browser SDK returned, whatever
            // its status, or unavailable:not_loaded when the script didn't load on the page.
            'identifiers' => ['device_token' => $deviceToken],
            // The incoming request. Its URL starts with your app's URL setting, the origin your app is
            // served from, so it never comes from a header the visitor sent.
            'request' => [
                'method' => $request->method(),
                'url' => rtrim((string) config('app.url'), '/') . $request->getRequestUri(),
                'headers' => $headers,
            ],
        ];

        // The visitor's address. Set Laravel's trusted proxies, so this is the visitor's IP and not your
        // proxy's. Without one, the evaluation still runs.
        $context = [];
        if ($request->ip() !== null) {
            $context['ip'] = $request->ip();
        }
        $userAgent = (string) $request->userAgent();
        if ($userAgent !== '') {
            // The evaluation accepts up to 512 characters.
            $context['user_agent'] = mb_substr($userAgent, 0, 512);
        }
        if ($context !== []) {
            $input['context'] = $context;
        }

        // One key per claim, so a retry returns the original result instead of evaluating twice.
        return ['key' => "evaluate:{$claimId}", 'input' => $input];
    }

    // Allow, on a claim whose trial started before the result: report how the claim ended. The trial
    // started only if the fee was paid.
    public static function applyAllow(string $claimId, string $evaluationId): void
    {
        if (YourApp::trialStatus($claimId) === null) {
            ReportTrialOutcome::dispatch($claimId, $evaluationId, 'not_granted', self::FEE_DECLINED_REASON);
            return;
        }
        ReportTrialOutcome::dispatch($claimId, $evaluationId, 'granted');
    }

    // Deny, on a claim whose trial started before the result: refund the fee and end the trial. The
    // whole benefit comes back, so a denied evaluation has no outcome and there's nothing to report.
    public static function applyDeny(string $claimId, array $evaluation): void
    {
        self::logDenied($claimId, $evaluation);

        // A trial that never started has nothing to take back.
        if (YourApp::trialStatus($claimId) === null) {
            return;
        }

        // Every step is safe to run again, and the once key keeps the notice to one, so telling the
        // person comes last, with one neutral message.
        YourApp::refundTrialFee($claimId);
        YourApp::endTrial($claimId);
        YourApp::notifyUser(YourApp::claim($claimId)['user'], YourApp::NOT_AVAILABLE_MESSAGE, "trial-denied:{$claimId}");
    }

    // Keeps the code and request ID of a failed call for your team. Include the request ID when you
    // contact support.
    public static function logCallError(string $claimId, AbuseZeroError $error): void
    {
        Log::warning('AbuseZero call failed', [
            'claim' => $claimId,
            'code' => $error->errorCode,
            'status' => $error->status,
            'retryable' => $error->retryable,
            'request' => $error->requestId,
        ]);
    }

    // Logs a denied claim for your team. The reason code says why. The person never sees it.
    public static function logDenied(string $claimId, array $evaluation): void
    {
        Log::info('Claim denied', [
            'evaluation' => $evaluation['id'],
            'claim' => $claimId,
            'reason' => $evaluation['reason']['code'] ?? null,
        ]);
    }
}

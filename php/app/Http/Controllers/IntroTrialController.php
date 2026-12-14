<?php

// The page, and the two claim routes. Evaluate first: AbuseZero evaluates the claim, and the fee is
// charged and the trial started only on allow. Grant first: the fee is charged and the trial started
// at once, and a job evaluates the claim. A trial can be taken back in full, so both patterns suit it.

namespace App\Http\Controllers;

use AbuseZero\AbuseZeroError;
use AbuseZero\Client;
use App\AbuseZero\TrialClaims;
use App\Jobs\EvaluateTrialClaim;
use App\Jobs\ReportTrialOutcome;
use App\YourApp;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\View\View;
use Throwable;

final class IntroTrialController
{
    private const STARTED_MESSAGE = 'Your trial has started.';
    private const ALREADY_STARTED_MESSAGE = 'Your trial has already started.';
    private const DECLINED_MESSAGE = "Your payment didn't go through. Try another payment method.";
    private const TRY_AGAIN_MESSAGE = "Your trial couldn't be started right now. Try again in a minute.";
    private const RELOAD_MESSAGE = 'Reload this page and try again.';

    // The route client, with outage "allow". AbuseZeroServiceProvider gives it to this controller.
    public function __construct(private readonly Client $abusezero)
    {
    }

    // The page, with this person's claim ID. One claim ID per award, and the same one for every
    // attempt at that award.
    public function show(Request $request): View
    {
        $claim = YourApp::claimFor((string) $request->user()->getAuthIdentifier());

        return view('intro-trial', [
            'claimId' => $claim['id'],
            'publishableKey' => config('abusezero.publishable'),
        ]);
    }

    public function evaluateFirst(Request $request): JsonResponse
    {
        $userId = (string) $request->user()->getAuthIdentifier();
        $claimId = (string) $request->input('claim_id');
        $deviceToken = (string) $request->input('device_token');

        // The claim ID comes back from the browser. Accept only one issued to this person, on the route
        // this claim started on.
        $claim = TrialClaims::acceptable($claimId, $deviceToken)
            ? YourApp::findClaim($claimId, $userId, 'evaluate-first')
            : null;
        if ($claim === null) {
            return $this->message(409, self::RELOAD_MESSAGE);
        }

        // A retry must send the same idempotency key with the same body. A later submission can differ
        // from the first, so the route stores the first attempt and sends it every time.
        $attempt = YourApp::saveClaimAttempt($claim, TrialClaims::attempt($request, $claimId, $deviceToken));

        try {
            $evaluation = $this->abusezero->evaluate($attempt['input'], idempotencyKey: $attempt['key']);
        } catch (AbuseZeroError $error) {
            return $this->callFailed($claim, $error);
        }

        // Skipped: AbuseZero decided nothing, and the outage setting doesn't apply. New skip reasons can
        // appear, so handle every skip the same way. Nothing is charged. The same key can return this
        // skip again, so the claim is released and the next page render issues a new claim ID.
        if (($evaluation['status'] ?? null) === 'skipped') {
            YourApp::alertWorkspaceOwner((string) $evaluation['reason']);
            YourApp::releaseClaim($claim);

            return $this->message(503, self::RELOAD_MESSAGE);
        }

        // Local outage: AbuseZero couldn't be reached, and this client's "allow" setting answered. It
        // isn't a decision about the person, so test for it before reading result. The trial starts, and
        // a job evaluates the claim once AbuseZero answers.
        if ($evaluation['source'] === 'local_outage') {
            Log::warning('AbuseZero outage', ['claim' => $claimId, 'code' => $evaluation['error']->errorCode]);

            return $this->startDuringOutage($claim, $userId);
        }

        // Deny: nothing is charged. Act on result. The person sees one neutral message, and the reason
        // code is logged for your team.
        if ($evaluation['result'] !== 'allow') {
            TrialClaims::logDenied($claimId, $evaluation);

            return $this->message(403, YourApp::NOT_AVAILABLE_MESSAGE);
        }

        // Allow: charge the fee, then start the trial. This benefit uses report_outcome, so the claim
        // waits for a report: granted once the trial starts, or not_granted when the payment is declined.
        try {
            $paid = YourApp::chargeTrialFee($claim);
        } catch (Throwable $error) {
            // The payment's result isn't known yet. Trying again sends the stored key and body, which
            // return this allow, and the fee is charged once per claim ID.
            report($error);

            return $this->message(503, self::TRY_AGAIN_MESSAGE);
        }

        if (! $paid) {
            // not_granted stops the claim counting, so the person can claim again. The same key would
            // return this allow again, so the claim is released and the next page render issues a new
            // claim ID.
            ReportTrialOutcome::dispatch($claimId, $evaluation['id'], 'not_granted', TrialClaims::FEE_DECLINED_REASON);
            YourApp::releaseClaim($claim);

            return $this->message(402, self::DECLINED_MESSAGE);
        }

        // The trial starts once per claim ID, so a replayed allow starts no second trial, and reporting
        // the same outcome again changes nothing.
        YourApp::startTrial($userId, $claimId);
        ReportTrialOutcome::dispatch($claimId, $evaluation['id'], 'granted');

        return $this->message(200, self::STARTED_MESSAGE);
    }

    public function grantFirst(Request $request): JsonResponse
    {
        $userId = (string) $request->user()->getAuthIdentifier();
        $claimId = (string) $request->input('claim_id');
        $deviceToken = (string) $request->input('device_token');

        // The claim ID comes back from the browser. Accept only one issued to this person, on the route
        // this claim started on. The trial starts before the job runs, so refuse anything the job
        // couldn't send first.
        $claim = TrialClaims::acceptable($claimId, $deviceToken)
            ? YourApp::findClaim($claimId, $userId, 'grant-first')
            : null;
        if ($claim === null) {
            return $this->message(409, self::RELOAD_MESSAGE);
        }

        // Store everything the job sends now. The IP address, user agent and incoming request come from
        // this request. In the job, an address read from the connection would be your server's.
        YourApp::saveClaimAttempt($claim, TrialClaims::attempt($request, $claimId, $deviceToken));

        try {
            $paid = YourApp::chargeTrialFee($claim);
        } catch (Throwable $error) {
            report($error);

            return $this->message(503, self::TRY_AGAIN_MESSAGE);
        }

        // A declined payment starts nothing, so there's nothing to evaluate. The next page render issues
        // a new claim ID for the next payment.
        if (! $paid) {
            YourApp::releaseClaim($claim);

            return $this->message(402, self::DECLINED_MESSAGE);
        }

        // Save the trial and the job together, so every trial you start is evaluated. With a queue
        // connection that keeps its jobs in your app's database, the job is written in this transaction.
        // The trial starts once per claim ID, so a resubmitted form starts no second trial and no second
        // job. The job runs as soon as a worker is free, because the device token is short-lived.
        $started = DB::transaction(function () use ($userId, $claimId) {
            if (! YourApp::startTrial($userId, $claimId)) {
                return false;
            }
            YourApp::markStartedBeforeResult($claimId, 'grant-first');
            EvaluateTrialClaim::dispatch($claimId);

            return true;
        });

        if ($started) {
            return $this->message(200, self::STARTED_MESSAGE);
        }

        // A resubmitted form. If the webhook already ended the trial, show the same neutral message as a
        // deny.
        if (YourApp::trialStatus($claimId) === 'ended') {
            return $this->message(200, YourApp::NOT_AVAILABLE_MESSAGE);
        }

        return $this->message(200, self::ALREADY_STARTED_MESSAGE);
    }

    // The trial starts while AbuseZero can't be reached, as it would in the grant-first route. The job
    // sends the stored key and body again, so if the first request did reach AbuseZero, it gets that
    // original result. The job acts on the result itself, because its webhook event may have arrived
    // before this claim was marked.
    private function startDuringOutage(array $claim, string $userId): JsonResponse
    {
        try {
            $paid = YourApp::chargeTrialFee($claim);
        } catch (Throwable $error) {
            report($error);

            return $this->message(503, self::TRY_AGAIN_MESSAGE);
        }

        $started = DB::transaction(function () use ($claim, $userId, $paid) {
            $started = $paid && YourApp::startTrial($userId, $claim['id']);
            // One job per claim, even when the payment was declined: an allowed claim then needs its
            // not_granted report.
            if (YourApp::markStartedBeforeResult($claim['id'], 'outage')) {
                EvaluateTrialClaim::dispatch($claim['id'], startedDuringOutage: true);
            }

            return $started;
        });

        if (! $paid) {
            YourApp::releaseClaim($claim);

            return $this->message(402, self::DECLINED_MESSAGE);
        }

        return $this->message(200, $started ? self::STARTED_MESSAGE : self::ALREADY_STARTED_MESSAGE);
    }

    // Answers a failed AbuseZero call. Nothing was charged.
    private function callFailed(array $claim, AbuseZeroError $error): JsonResponse
    {
        TrialClaims::logCallError($claim['id'], $error);

        // With outage "allow", a rate limit is the only retryable error thrown here. Other retryable
        // failures return as a local outage. Trying again sends the stored key and body, so nothing runs
        // twice.
        if ($error->retryable) {
            return $this->message(503, self::TRY_AGAIN_MESSAGE);
        }

        // A non-retryable error, such as an invalid request. The stored body would fail the same way, so
        // the claim is released and the next page render issues a new claim ID.
        YourApp::releaseClaim($claim);

        return $this->message(500, self::RELOAD_MESSAGE);
    }

    private function message(int $status, string $message): JsonResponse
    {
        return response()->json(['message' => $message], $status);
    }
}

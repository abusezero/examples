<?php

// Stand-ins for your own code: claims, the trial and its fee, review, alerting, notices and the secret
// store. They keep their state in your app's cache, so the controllers and jobs stay short. Nothing in
// this file calls the API. NOTES.md says what to replace each part with.

namespace App;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use RuntimeException;

final class YourApp
{
    // Your own copy: one neutral message for every denied claim, in both patterns.
    public const NOT_AVAILABLE_MESSAGE = "The introductory trial isn't available for this account.";

    // Your own claims table. This person's open claim, or a new one.
    public static function claimFor(string $userId): array
    {
        $openId = Cache::get("open-claim:{$userId}");
        if ($openId !== null) {
            return self::claim($openId);
        }

        $claim = ['id' => (string) Str::uuid(), 'user' => $userId, 'route' => null, 'attempt' => null];
        Cache::forever("claim:{$claim['id']}", $claim);
        Cache::forever("open-claim:{$userId}", $claim['id']);

        return $claim;
    }

    public static function claim(string $claimId): ?array
    {
        return Cache::get("claim:{$claimId}");
    }

    // The claim with this ID when it was issued to this person and hasn't been used on the other route.
    public static function findClaim(string $claimId, string $userId, string $route): ?array
    {
        $claim = self::claim($claimId);
        if ($claim === null || $claim['user'] !== $userId || ($claim['route'] ?? $route) !== $route) {
            return null;
        }

        $claim['route'] = $route;
        Cache::forever("claim:{$claimId}", $claim);

        return $claim;
    }

    // Keeps the claim's first attempt, and returns the one stored. It holds personal data, so delete it
    // with the claim.
    public static function saveClaimAttempt(array $claim, array $attempt): array
    {
        $claim = self::claim($claim['id']);
        $claim['attempt'] ??= $attempt;
        Cache::forever("claim:{$claim['id']}", $claim);

        return $claim['attempt'];
    }

    // Closes the claim, so the next page render issues a new claim ID.
    public static function releaseClaim(array $claim): void
    {
        Cache::forget("open-claim:{$claim['user']}");
    }

    // Your own payment step: the trial's fee, charged once per claim ID, so a retried request never
    // charges twice. True when the payment went through, false when it was declined. It throws when the
    // result isn't known yet.
    public static function chargeTrialFee(array $claim): bool
    {
        return Cache::rememberForever("fee:{$claim['id']}", fn () => true);
    }

    // Your own refund, once per claim ID.
    public static function refundTrialFee(string $claimId): void
    {
        Cache::add("refund:{$claimId}", now()->toIso8601String());
    }

    // Your own trial. Starts it once per claim ID, and returns false when it had already started.
    public static function startTrial(string $userId, string $claimId): bool
    {
        return Cache::add("trial:{$claimId}", ['user' => $userId, 'status' => 'active']);
    }

    public static function endTrial(string $claimId): void
    {
        $trial = Cache::get("trial:{$claimId}");
        if ($trial !== null) {
            Cache::forever("trial:{$claimId}", [...$trial, 'status' => 'ended']);
        }
    }

    // null when the trial never started, then "active" or "ended".
    public static function trialStatus(string $claimId): ?string
    {
        return Cache::get("trial:{$claimId}")['status'] ?? null;
    }

    // Records which route started a trial before its result arrived. Returns false when it was
    // already recorded.
    public static function markStartedBeforeResult(string $claimId, string $route): bool
    {
        return Cache::add("started-before-result:{$claimId}", $route);
    }

    public static function startedBeforeResult(string $claimId): ?string
    {
        return Cache::get("started-before-result:{$claimId}");
    }

    // Your own record of handled webhook events.
    public static function eventHandled(string $eventId): bool
    {
        return Cache::has("handled-event:{$eventId}");
    }

    public static function markEventHandled(string $eventId): void
    {
        Cache::forever("handled-event:{$eventId}", true);
    }

    // Your own review queue, for claims your team decides on.
    public static function reviewClaim(string $claimId, string $why, ?string $requestId = null): void
    {
        Log::warning('Trial claim needs review', ['claim' => $claimId, 'why' => $why, 'request' => $requestId]);
    }

    // Your own alerting. A skip means the workspace couldn't run the evaluation, so its owner acts.
    public static function alertWorkspaceOwner(string $reason): void
    {
        Log::error('Evaluations are being skipped', ['reason' => $reason]);
    }

    // Your own notices: one message to the person, sent once for each key.
    public static function notifyUser(string $userId, string $message, string $onceKey): void
    {
        if (Cache::add("notice:{$onceKey}", true)) {
            Log::info('Notice sent', ['user' => $userId, 'message' => $message]);
        }
    }

    // Your own secret store. Writes the secret to a new file that only your user can read, and never to
    // the log. Move it into your secret store, then delete the file.
    public static function storeSigningSecret(string $secret): string
    {
        $path = storage_path('webhook-signing-secret');
        $mask = umask(0077);

        try {
            $file = fopen($path, 'x');
            if ($file === false || fwrite($file, $secret . "\n") === false || ! fclose($file)) {
                throw new RuntimeException("Couldn't write {$path}.");
            }
        } finally {
            umask($mask);
        }

        return $path;
    }
}

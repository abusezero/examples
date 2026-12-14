<?php

use App\Http\Controllers\AbuseZeroWebhookController;
use App\Http\Controllers\IntroTrialController;
use Illuminate\Foundation\Http\Middleware\ValidateCsrfToken;
use Illuminate\Support\Facades\Route;

// The page and the two claim routes are for signed-in people.
Route::middleware('auth')->group(function () {
    Route::get('/trial', [IntroTrialController::class, 'show']);
    Route::post('/trial/evaluate-first', [IntroTrialController::class, 'evaluateFirst']);
    Route::post('/trial/grant-first', [IntroTrialController::class, 'grantFirst']);
});

// AbuseZero signs every webhook request, and the controller checks that signature, so this route
// takes no CSRF token.
Route::post('/webhooks/abusezero', AbuseZeroWebhookController::class)
    ->withoutMiddleware(ValidateCsrfToken::class);

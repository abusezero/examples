<?php

// The two AbuseZero PHP SDK clients, one for each outage behavior. Laravel loads this provider from
// your app's bootstrap/providers.php.

namespace App\Providers;

use AbuseZero\Client;
use App\Http\Controllers\IntroTrialController;
use Illuminate\Contracts\Foundation\Application;
use Illuminate\Queue\Events\WorkerStopping;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\ServiceProvider;

final class AbuseZeroServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // The job client, and the one anything that asks for a Client receives. No one is waiting on
        // a job, so it runs again instead of deciding the claim locally.
        $this->app->singleton(Client::class, fn () => new Client([
            'key' => config('abusezero.key'),
            'outage' => 'throw',
        ]));

        // The route client, for the evaluate-first route only. A person is waiting to pay for a trial
        // you can take back in full. With "allow", the trial starts during an outage, and a job
        // evaluates the claim once AbuseZero answers.
        $this->app->singleton('abusezero.route', fn () => new Client([
            'key' => config('abusezero.key'),
            'outage' => 'allow',
        ]));
        $this->app->when(IntroTrialController::class)
            ->needs(Client::class)
            ->give(fn (Application $app) => $app->make('abusezero.route'));
    }

    public function boot(): void
    {
        // A queue worker runs for a long time, so it closes its client when it stops. A client holds
        // your key and can't be serialized, so each job asks for one in its handle method.
        Event::listen(WorkerStopping::class, fn () => $this->app->make(Client::class)->close());
    }
}

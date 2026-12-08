<?php

namespace App\Providers;

use Illuminate\Auth\RequestGuard;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\ServiceProvider;

class BackendAuthServiceProvider extends ServiceProvider
{
    /**
     * Bridge Laravel's default guard to Winter's backend session.
     *
     * The guard is read-only: it mirrors BackendAuth's identity and does not
     * support login(), logout(), or viaRemember(). A future login flow should
     * extend this bridge instead of opening a second session.
     */
    public function boot(): void
    {
        Auth::extend('winter-backend', function ($app) {
            return new RequestGuard(
                static fn () => $app['backend.auth']->getUser(),
                $app['request']
            );
        });
    }
}

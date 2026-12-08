<?php

namespace Backend\Tests\Middleware;

use App\Http\Middleware\HandleInertiaRequests;
use Backend\Facades\BackendAuth;
use Backend\Models\User;
use Backend\Tests\Concerns\InteractsWithAuthentication;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Database\Model;

class InertiaAuthPropsTest extends PluginTestCase
{
    use InteractsWithAuthentication;
    use MigratesDatabaseOnce;

    protected User $user;

    public function setUp(): void
    {
        parent::setUp();

        Model::unguard();
        $this->user = User::create([
            'first_name' => 'Inertia',
            'last_name' => 'User',
            'login' => 'inertiauser',
            'email' => 'inertia@test.com',
            'password' => 'TestPassword1',
            'password_confirmation' => 'TestPassword1',
            'is_activated' => true,
            'is_superuser' => false,
        ]);
        Model::reguard();

        Auth::forgetGuards();
    }

    public function testSharesAuthenticatedBackendUser(): void
    {
        $this->actingAs($this->user);

        $props = (new HandleInertiaRequests())->share($this->request());

        $this->assertSame($this->user->id, $props['auth']['user']['id']);
        $this->assertSame('Inertia User', $props['auth']['user']['name']);
        $this->assertSame('inertia@test.com', $props['auth']['user']['email']);
    }

    public function testSharesExplicitNullWhenUnauthenticated(): void
    {
        BackendAuth::logout();
        Auth::forgetGuards();

        $props = (new HandleInertiaRequests())->share($this->request());

        $this->assertArrayHasKey('auth', $props);
        $this->assertNull($props['auth']['user']);
    }

    protected function request(): Request
    {
        $request = Request::create('/');

        $request->setUserResolver(
            fn ($guard = null) => $this->app['auth']->guard($guard)->user()
        );

        return $request;
    }
}

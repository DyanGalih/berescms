<?php

namespace Backend\Tests\Middleware;

use Backend\Facades\BackendAuth;
use Backend\Models\User;
use Backend\Tests\Concerns\InteractsWithAuthentication;
use Illuminate\Support\Facades\Auth;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Database\Model;

class BackendAuthGuardTest extends PluginTestCase
{
    use InteractsWithAuthentication;
    use MigratesDatabaseOnce;

    protected User $user;

    public function setUp(): void
    {
        parent::setUp();

        Model::unguard();
        $this->user = User::create([
            'first_name' => 'Guard',
            'last_name' => 'User',
            'login' => 'guarduser',
            'email' => 'guard@test.com',
            'password' => 'TestPassword1',
            'password_confirmation' => 'TestPassword1',
            'is_activated' => true,
            'is_superuser' => false,
        ]);
        Model::reguard();

        Auth::forgetGuards();
    }

    public function testDefaultGuardResolvesAuthenticatedBackendUser(): void
    {
        $this->actingAs($this->user);

        $this->assertSame('web', $this->app['auth']->getDefaultDriver());
        $this->assertSame($this->user->id, Auth::guard()->id());
        $this->assertSame($this->user, Auth::guard()->user());
    }

    public function testGuardResolvesNoUserWithoutBackendSession(): void
    {
        BackendAuth::logout();
        Auth::forgetGuards();

        $this->assertNull(Auth::guard()->user());
        $this->assertNull(Auth::guard()->id());
    }

    public function testGuardMemoisesTheResolvedUser(): void
    {
        $this->actingAs($this->user);

        $guard = Auth::guard();

        $this->assertSame($this->user, $guard->user());
        $this->assertSame($guard->user(), $guard->user());
    }
}

<?php

namespace Backend\Tests\Middleware;

use Backend\Facades\BackendAuth;
use Backend\Models\User;
use Backend\Tests\Concerns\InteractsWithAuthentication;
use Illuminate\Support\Facades\Auth;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Database\Model;

/**
 * Proves Winter's permission store stays the single authorization owner for the
 * bridged identity: the guard resolves the user, but hasAccess() still decides.
 */
class BackendAuthPermissionOwnerTest extends PluginTestCase
{
    use InteractsWithAuthentication;
    use MigratesDatabaseOnce;

    protected User $user;
    protected User $superUser;

    public function setUp(): void
    {
        parent::setUp();

        Model::unguard();
        $this->user = User::create([
            'first_name' => 'Plain',
            'last_name' => 'User',
            'login' => 'plainpermissionuser',
            'email' => 'plain-permission@test.com',
            'password' => 'TestPassword1',
            'password_confirmation' => 'TestPassword1',
            'is_activated' => true,
            'is_superuser' => false,
        ]);
        $this->superUser = User::create([
            'first_name' => 'Super',
            'last_name' => 'User',
            'login' => 'superpermissionuser',
            'email' => 'super-permission@test.com',
            'password' => 'TestPassword1',
            'password_confirmation' => 'TestPassword1',
            'is_activated' => true,
            'is_superuser' => true,
        ]);
        Model::reguard();

        Auth::forgetGuards();
    }

    public function testGuardResolvesUserButWinterStillDeniesMissingPermission(): void
    {
        $this->actingAs($this->user);

        $this->assertSame($this->user->id, Auth::guard()->id());
        $this->assertSame($this->user->id, BackendAuth::getUser()->id);
        $this->assertFalse($this->user->hasAccess('backend.manage_users'));
    }

    public function testWinterAllowsSuperUser(): void
    {
        $this->assertTrue($this->superUser->hasAccess('backend.manage_users'));
    }

    public function testRequestInputCannotGrantAPermissionOrSuperUserStatus(): void
    {
        $this->actingAs($this->user);

        request()->merge([
            'permissions' => ['backend.manage_users'],
            'is_superuser' => true,
        ]);

        $this->assertFalse($this->user->isSuperUser());
        $this->assertFalse($this->user->hasAccess('backend.manage_users'));
    }
}

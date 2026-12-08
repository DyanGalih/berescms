<?php

namespace Backend\Tests\Middleware;

use Backend\Classes\AuthManager;
use Backend\Facades\BackendAuth;
use Backend\Models\User;
use Illuminate\Support\Facades\Auth;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Database\Model;

/**
 * Proves the shipped invalidation mechanism: writing a user's password through the
 * Storm model nulls persist_code (User::setPasswordAttribute), and Manager::check()
 * rejects any session whose stored persist code no longer matches.
 *
 * @see openspec/changes/auth-session-invalidation (root repository)
 */
class BackendAuthSessionInvalidationTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    protected User $user;

    public function setUp(): void
    {
        parent::setUp();

        Model::unguard();
        $this->user = User::create([
            'first_name' => 'Rotation',
            'last_name' => 'User',
            'login' => 'rotationuser',
            'email' => 'rotation@test.com',
            'password' => 'TestPassword1',
            'password_confirmation' => 'TestPassword1',
            'is_activated' => true,
            'is_superuser' => false,
        ]);
        Model::reguard();
    }

    /**
     * Seed the backend session the way a real sign-in leaves it:
     * [user_id, persist_code] under the admin_auth key.
     */
    protected function seedSession(User $user): void
    {
        $this->app['session']->put('admin_auth', [$user->id, $user->getPersistCode()]);
        $this->forgetAuthState();
    }

    /**
     * Drop every cached identity: both manager singletons and the Laravel guards,
     * so resolution re-runs check() against the session and the stored user.
     */
    protected function forgetAuthState(): void
    {
        AuthManager::forgetInstance();
        $this->app->forgetInstance('backend.auth');
        Auth::forgetGuards();
        // The facade statically caches its resolved manager; without clearing it,
        // check() would keep answering from the pre-change memoised user.
        BackendAuth::clearResolvedInstances();
    }

    public function testSeededSessionResolvesThroughBothSurfaces(): void
    {
        $this->seedSession($this->user);

        $this->assertTrue(BackendAuth::check(), 'Seeded admin_auth session must authenticate.');
        $this->assertSame($this->user->id, Auth::guard()->id());
        $this->assertNotNull(Auth::guard()->user());
    }

    public function testPasswordChangeEndsPriorSession(): void
    {
        $this->seedSession($this->user);
        $this->assertTrue(BackendAuth::check());

        $user = User::find($this->user->id);
        $user->password = 'TestPassword2';
        $user->password_confirmation = 'TestPassword2';
        $user->save();

        $this->forgetAuthState();

        $this->assertFalse(
            BackendAuth::check(),
            'A session established before the password change must no longer authenticate.'
        );
        $this->assertNull(Auth::guard()->id());
        $this->assertNull(Auth::guard()->user());
    }

    public function testUpdateWithoutPasswordKeepsSessionValid(): void
    {
        $this->seedSession($this->user);

        $user = User::find($this->user->id);
        $user->first_name = 'Renamed';
        $user->save();

        $this->forgetAuthState();

        $this->assertTrue(BackendAuth::check());
        $this->assertSame($this->user->id, Auth::guard()->id());
    }

    public function testSignInAfterPasswordChangeResolvesUser(): void
    {
        $this->seedSession($this->user);

        $user = User::find($this->user->id);
        $user->password = 'TestPassword2';
        $user->password_confirmation = 'TestPassword2';
        $user->save();
        $this->forgetAuthState();

        $manager = $this->app->make('backend.auth');
        $this->assertTrue($manager->attempt([
            'login' => 'rotationuser',
            'password' => 'TestPassword2',
        ]), 'Sign-in with the new password must succeed.');

        $this->assertTrue(BackendAuth::check());
        $this->forgetAuthState();
        $this->assertSame($this->user->id, Auth::guard()->id());
    }
}

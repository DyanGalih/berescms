<?php

namespace System\Tests\Controllers;

use Backend\Models\User;
use Backend\Models\UserRole;
use System\Classes\SettingsManager;
use System\Models\MailSetting;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Database\Model;
use Winter\Storm\Support\Facades\Config;
use Winter\Storm\Support\Facades\Mail;

/**
 * "Send test message" on Mail configuration saves the form and sends a test email. The backend shows one flash message
 * per type, so the save's "settings updated" must not hide the test's own confirmation.
 *
 * The mail send itself is replaced: in this process the mailer is set up before the save, so the settings being saved
 * would not reach it, and a real send could leave the machine. The browser tests SET-24 and SET-26 cover real delivery.
 */
class SettingsMailTestTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    public function setUp(): void
    {
        parent::setUp();

        Config::set('cms.backendUri', 'backend');
        Config::set('cms.enableCsrfProtection', false);

        SettingsManager::forgetInstance();
        MailSetting::clearInternalCache();
        \Cache::flush();

        // registerBackendSettings() is gated behind runningInBackend(), which is false here.
        $provider = new \System\ServiceProvider($this->app);
        $method = new \ReflectionMethod($provider, 'registerBackendSettings');
        $method->setAccessible(true);
        $method->invoke($provider);

        Model::unguard();
        $role = UserRole::create([
            'name' => 'mailtester',
            'code' => 'mailtester',
            'permissions' => ['system.manage_mail_settings' => 1],
        ]);
        $user = User::create([
            'first_name' => 'Mail',
            'last_name' => 'Tester',
            'login' => 'mailtester',
            'email' => 'mailtester@test.test',
            'password' => 'TestPassword1',
            'password_confirmation' => 'TestPassword1',
            'is_activated' => true,
            'role_id' => $role->id,
        ]);
        Model::reguard();

        $this->actingAs($user);
    }

    protected function sendTest(array $settings): string
    {
        $response = $this->post('backend/system/settings/update/winter/system/mail_settings', [
            'MailSetting' => $settings,
        ], [
            'X-WINTER-REQUEST-HANDLER' => 'onTest',
            'X-Requested-With' => 'XMLHttpRequest',
        ]);

        $this->assertEquals(200, $response->getStatusCode());

        return (string) $response->json('#layout-flash-messages');
    }

    public function testASuccessfulTestSendConfirmsTheTestMessage(): void
    {
        Mail::shouldReceive('raw')->once();

        $flash = $this->sendTest([
            'send_mode' => MailSetting::MODE_LOG,
            'sender_name' => 'Confirm Sender',
            'sender_email' => 'confirm@test.test',
        ]);

        $this->assertStringContainsString('Test message sent.', $flash);
        $this->assertSame(1, substr_count($flash, '<p '), 'Only the test confirmation is shown');

        MailSetting::clearInternalCache();
        $this->assertSame('Confirm Sender', MailSetting::instance()->sender_name, 'The settings are still saved');
    }

    public function testAFailedTestSendShowsTheErrorAndThatTheSettingsWereSaved(): void
    {
        Mail::shouldReceive('raw')->once()->andThrow(new \RuntimeException('Connection could not be established with host 127.0.0.1:1'));

        $flash = $this->sendTest([
            'send_mode' => MailSetting::MODE_LOG,
            'sender_name' => 'Failing Sender',
            'sender_email' => 'failing@test.test',
        ]);

        $this->assertMatchesRegularExpression('/flash-message fade error[^>]*>[^<]*127\.0\.0\.1:1/', $flash);
        $this->assertStringContainsString('flash-message fade success', $flash);
        $this->assertStringNotContainsString('Test message sent.', $flash);

        MailSetting::clearInternalCache();
        $this->assertSame('Failing Sender', MailSetting::instance()->sender_name);
    }
}

<?php

namespace Cms\Tests\Models;

use Cache;
use Cms\Classes\Theme;
use Cms\Models\MaintenanceSetting;
use Config;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;

class MaintenanceSettingTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    protected $originalActiveTheme;

    protected $originalEditTheme;

    public function setUp(): void
    {
        parent::setUp();

        // Only fixture themes are used; the settings row lives in the test database
        $this->originalActiveTheme = Config::get('cms.activeTheme');
        $this->originalEditTheme = Config::get('cms.editTheme');
        Config::set('cms.editTheme', null);
        $this->useTheme('test');
    }

    public function tearDown(): void
    {
        MaintenanceSetting::resetDefault();
        MaintenanceSetting::clearInternalCache();

        Config::set('cms.activeTheme', $this->originalActiveTheme);
        Config::set('cms.editTheme', $this->originalEditTheme);
        Theme::resetCache();

        parent::tearDown();
    }

    public function testMaintenanceIsOffForThemeWithoutItsOwnPage()
    {
        MaintenanceSetting::set(['is_enabled' => true, 'cms_page' => 'index.htm']);

        $this->useTheme('childtest');

        $this->assertFalse((bool) MaintenanceSetting::get('is_enabled'));
    }

    public function testMaintenanceReturnsForThemeWithItsOwnPage()
    {
        MaintenanceSetting::set(['is_enabled' => true, 'cms_page' => 'index.htm']);

        $this->useTheme('childtest');
        $this->useTheme('test');

        $this->assertTrue((bool) MaintenanceSetting::get('is_enabled'));
        $this->assertSame('index.htm', MaintenanceSetting::get('cms_page'));
    }

    public function testEachThemeGetsItsOwnPage()
    {
        MaintenanceSetting::set(['is_enabled' => true, 'cms_page' => 'index.htm']);

        $this->useTheme('childtest');
        MaintenanceSetting::set(['is_enabled' => true, 'cms_page' => '404.htm']);

        $this->useTheme('test');
        $this->assertSame('index.htm', MaintenanceSetting::get('cms_page'));

        $this->useTheme('childtest');
        $this->assertSame('404.htm', MaintenanceSetting::get('cms_page'));
    }

    /**
     * Make a fixture theme active and drop every cached copy of the settings,
     * as a new request after activating that theme would.
     */
    protected function useTheme(string $code): void
    {
        Config::set('cms.activeTheme', $code);
        Theme::resetCache();
        MaintenanceSetting::clearInternalCache();
        Cache::forget('system::settings.cms_maintenance_settings');

        $this->assertSame($code, Theme::getEditThemeCode());
    }
}

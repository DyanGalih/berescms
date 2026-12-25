<?php

namespace System\Tests\Controllers;

use System\Controllers\Updates;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;

class UpdatesDetailsTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    public function testUnknownPluginReportsNotFound()
    {
        $controller = new Updates;
        $controller->details('Acme-Missing');

        $this->assertSame('Plugin not found', $controller->getFatalError());
    }

    public function testInstalledPluginDetailsLoad()
    {
        $controller = new Updates;
        $controller->details('Winter-Sample');

        $this->assertNull($controller->getFatalError());
        $this->assertSame('Winter-Sample', $controller->vars['urlCode']);
        $this->assertArrayHasKey('pluginName', $controller->vars);
    }
}

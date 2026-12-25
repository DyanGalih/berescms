<?php

namespace Cms\Tests\Console;

use Artisan;
use File;
use System\Tests\Bootstrap\TestCase;

class CreateThemeTest extends TestCase
{
    /**
     * Directories the tests may create, including the slugged forms.
     */
    protected array $dirs = ['ct_keep_x', 'ct-keep-x', 'CtKeepCase', 'ctkeepcase', 'Ct_Slug_Me', 'ct-slug-me', 'bad.name', 'bad-name', 'badname'];

    public function setUp(): void
    {
        parent::setUp();

        // The testing config maps themes to the fixtures; never write into a real theme
        $this->assertSame(realpath(base_path('modules/cms/tests/fixtures/themes')), realpath(themes_path()));

        $this->removeThemes();
    }

    public function tearDown(): void
    {
        $this->removeThemes();

        parent::tearDown();
    }

    public function testKeepNameKeepsAnUnderscore()
    {
        $this->assertSame(0, $this->create('ct_keep_x', ['--keep-name' => true]));

        $this->assertFileExists(themes_path('ct_keep_x/theme.yaml'));
        $this->assertDirectoryDoesNotExist(themes_path('ct-keep-x'));
    }

    public function testKeepNameKeepsCapitals()
    {
        $this->assertSame(0, $this->create('CtKeepCase', ['--keep-name' => true]));

        $this->assertContains('CtKeepCase', scandir(themes_path()));
        $this->assertNotContains('ctkeepcase', scandir(themes_path()));
        $this->assertFileExists(themes_path('CtKeepCase/theme.yaml'));
    }

    public function testWithoutKeepNameTheNameIsSlugged()
    {
        $this->assertSame(0, $this->create('Ct_Slug_Me'));

        $this->assertFileExists(themes_path('ct-slug-me/theme.yaml'));
        $this->assertNotContains('Ct_Slug_Me', scandir(themes_path()));
    }

    public function testKeepNameRefusesAnInvalidDirectoryName()
    {
        $this->assertNotSame(0, $this->create('bad.name', ['--keep-name' => true]));

        foreach (['bad.name', 'bad-name', 'badname'] as $dir) {
            $this->assertNotContains($dir, scandir(themes_path()));
        }
    }

    protected function create(string $theme, array $options = []): int
    {
        return Artisan::call('create:theme', array_merge([
            'theme' => $theme,
            'scaffold' => 'less',
            '--uninspiring' => true,
        ], $options));
    }

    protected function removeThemes(): void
    {
        $present = scandir(themes_path()) ?: [];

        foreach ($this->dirs as $dir) {
            // Exact-case match only, so a fixture theme is never removed on a case-insensitive disk
            if (in_array($dir, $present, true)) {
                File::deleteDirectory(themes_path($dir));
            }
        }
    }
}

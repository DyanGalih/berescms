<?php

namespace Cms\Tests\Controllers;

use Cms\Classes\Theme;
use Cms\Controllers\Themes;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Exception\ApplicationException;
use Winter\Storm\Support\Facades\File;

/**
 * The Themes handlers look the posted theme up through findThemeObject(), which must report a theme that does not exist
 * as not found instead of letting the handler fail on its missing files.
 */
class ThemesFindThemeTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    const COPY = 'ct-dup-copy';

    public function setUp(): void
    {
        parent::setUp();

        // The fixture themes folder (config/testing/cms.php), never the site's own themes.
        $this->assertStringEndsWith('modules/cms/tests/fixtures/themes/test', Theme::load('test')->getPath());
        $this->removeCopy();
    }

    public function tearDown(): void
    {
        $this->removeCopy();

        parent::tearDown();
    }

    protected function removeCopy(): void
    {
        File::deleteDirectory(themes_path(self::COPY));
    }

    protected function duplicate(string|array $theme): void
    {
        // post() reads the request body, so the values go there.
        request()->setMethod('POST');
        request()->request->add(['theme' => $theme, 'new_dir_name' => self::COPY]);

        (new Themes)->index_onDuplicateTheme();
    }

    protected function assertRefusedAsNotFound(string $theme): void
    {
        try {
            $this->duplicate($theme);
            $this->fail('Duplicating "' . $theme . '" must be refused');
        } catch (ApplicationException $e) {
            $this->assertSame("The theme '" . $theme . "' is not found.", $e->getMessage());
        }

        $this->assertFalse(File::isDirectory(themes_path(self::COPY)), 'Nothing may be copied');
    }

    public function testDuplicatingAMissingThemeReportsItAsNotFound(): void
    {
        $this->assertRefusedAsNotFound('gone');
    }

    public function testANameThatIsNotAThemeDirectoryIsReportedAsNotFound(): void
    {
        $this->assertRefusedAsNotFound('../themes/test');
    }

    public function testAThemeNamePostedAsAListIsReportedAsNotFound(): void
    {
        try {
            $this->duplicate(['test']);
            $this->fail('A theme name posted as a list must be refused');
        } catch (ApplicationException $e) {
            $this->assertSame("The theme '' is not found.", $e->getMessage());
        }

        $this->assertFalse(File::isDirectory(themes_path(self::COPY)), 'Nothing may be copied');
    }

    public function testAnExistingThemeStillDuplicates(): void
    {
        // themedata is the fixture theme with a theme.yaml, which duplicating renames.
        $this->duplicate('themedata');

        $copy = Theme::load(self::COPY);
        $this->assertSame(Theme::load('themedata')->getConfigValue('name') . ' - Copy', $copy->getConfigValue('name'));
    }
}

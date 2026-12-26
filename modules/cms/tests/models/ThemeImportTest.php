<?php

namespace Cms\Tests\Models;

use Cms\Classes\Theme;
use Cms\Models\ThemeImport;
use File;
use System\Models\File as FileModel;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Exception\ApplicationException;
use Winter\Storm\Filesystem\Zip;

class ThemeImportTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    protected string $themeDir = 'importtest';

    protected string $themePath;

    protected string $sessionKey = 'theme-import-test';

    protected string $workDir;

    public function setUp(): void
    {
        parent::setUp();

        // The testing config maps themes to the fixtures; never write into a real theme
        $this->themePath = base_path('modules/cms/tests/fixtures/themes/' . $this->themeDir);
        $this->assertSame(realpath(base_path('modules/cms/tests/fixtures/themes')), realpath(themes_path()));

        File::deleteDirectory($this->themePath);
        File::makeDirectory($this->themePath . '/pages', 0777, true);
        File::put($this->themePath . '/theme.yaml', "name: Import test\n");
        File::put($this->themePath . '/pages/home.htm', 'original home');

        $this->workDir = temp_path('theme-import-test');
        File::deleteDirectory($this->workDir);
        File::makeDirectory($this->workDir, 0777, true);
    }

    public function tearDown(): void
    {
        File::deleteDirectory($this->themePath);
        File::deleteDirectory($this->workDir);

        FileModel::where('file_name', 'like', 'theme-import-%')->get()->each->delete();

        parent::tearDown();
    }

    public function testCorruptArchiveIsRefused()
    {
        $tempBefore = $this->tempEntries();

        try {
            $this->import('theme-import-broken.zip', 'this is not an archive');
            $this->fail('A corrupt archive must be refused');
        } catch (ApplicationException $e) {
            $this->assertSame('The uploaded file is not a valid theme archive (.zip).', $e->getMessage());
        }

        $this->assertSame('original home', File::get($this->themePath . '/pages/home.htm'));
        $this->assertSame($tempBefore, $this->tempEntries(), 'Temporary files are removed');
    }

    public function testValidArchiveImportsSelectedFolders()
    {
        File::makeDirectory($this->workDir . '/src/pages', 0777, true);
        File::put($this->workDir . '/src/pages/home.htm', 'imported home');
        File::put($this->workDir . '/src/pages/about.htm', 'imported about');
        Zip::make($this->workDir . '/theme.zip', $this->workDir . '/src/*');

        $this->import('theme-import-valid.zip', File::get($this->workDir . '/theme.zip'));

        $this->assertSame('imported home', File::get($this->themePath . '/pages/home.htm'));
        $this->assertSame('imported about', File::get($this->themePath . '/pages/about.htm'));
    }

    protected function import(string $name, string $contents): void
    {
        $source = $this->workDir . '/' . $name;
        File::put($source, $contents);

        $file = new FileModel;
        $file->is_public = false;
        $file->fromFile($source, $name);
        $file->save();

        $import = new ThemeImport;
        $import->uploaded_file()->add($file, $this->sessionKey);
        $import->import(Theme::load($this->themeDir), ['overwrite' => true, 'folders' => ['pages']], $this->sessionKey);
    }

    /**
     * Theme import working files in the temp folder (names start with "oc").
     */
    protected function tempEntries(): array
    {
        $entries = array_values(array_filter(
            scandir(temp_path()) ?: [],
            fn ($entry) => str_starts_with($entry, 'oc')
        ));
        sort($entries);

        return $entries;
    }
}

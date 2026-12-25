<?php

namespace Cms\Tests\Widgets;

use Backend\Tests\Fixtures\Models\UserFixture;
use Cms\Classes\Theme;
use Cms\Controllers\Index;
use File;
use Illuminate\Support\Facades\Request;
use Lang;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;
use Winter\Storm\Exception\ApplicationException;

/**
 * Moving assets in the CMS asset list must never overwrite or merge into an item that
 * already exists in the destination folder.
 */
class AssetListMoveCollisionTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    protected Theme $theme;

    protected string $root;

    public function setUp(): void
    {
        parent::setUp();

        // The testing config maps themes to the fixtures; never write into a real theme
        $this->theme = Theme::getEditTheme();
        $this->assertSame(
            realpath(base_path('modules/cms/tests/fixtures/themes/test')),
            realpath($this->theme->getPath())
        );
        $this->root = $this->theme->getPath() . '/assets/move-test';
        File::deleteDirectory($this->root);
        File::makeDirectory($this->root, 0777, true, true);
    }

    public function tearDown(): void
    {
        File::deleteDirectory($this->root);

        parent::tearDown();
    }

    public function testMoveWithoutConflictSucceeds()
    {
        $this->write('css/a.css', 'A');
        File::makeDirectory($this->path('dest'));

        $this->move('dest', ['css/a.css']);

        $this->assertSame('A', $this->read('dest/a.css'));
        $this->assertFileDoesNotExist($this->path('css/a.css'));
    }

    public function testMoveFileOntoExistingFileIsRefused()
    {
        $this->write('css/a.css', 'moved');
        $this->write('dest/a.css', 'existing');

        $message = $this->assertRefused(fn () => $this->move('dest', ['css/a.css']));

        $this->assertStringContainsString('a.css', $message);
        $this->assertSame('moved', $this->read('css/a.css'));
        $this->assertSame('existing', $this->read('dest/a.css'));
    }

    public function testMoveFolderOntoExistingFolderIsRefused()
    {
        $this->write('x/new.css', 'new');
        $this->write('dest/x/old.css', 'old');

        $message = $this->assertRefused(fn () => $this->move('dest', ['x']));

        $this->assertStringContainsString('x', $message);
        $this->assertSame('new', $this->read('x/new.css'));
        $this->assertSame('old', $this->read('dest/x/old.css'));
        $this->assertFileDoesNotExist($this->path('dest/x/new.css'));
    }

    public function testMoveWithOneConflictMovesNothing()
    {
        $this->write('css/a.css', 'A');
        $this->write('css/b.css', 'B');
        $this->write('dest/a.css', 'existing');

        $message = $this->assertRefused(fn () => $this->move('dest', ['css/a.css', 'css/b.css']));

        $this->assertStringContainsString('a.css', $message);
        $this->assertSame('A', $this->read('css/a.css'));
        $this->assertSame('B', $this->read('css/b.css'));
        $this->assertSame('existing', $this->read('dest/a.css'));
        $this->assertFileDoesNotExist($this->path('dest/b.css'));
    }

    public function testMoveWithCaseOnlyDuplicateNamesIsRefused()
    {
        $this->write('one/X.css', 'upper');
        $this->write('two/x.css', 'lower');
        File::makeDirectory($this->path('dest'));

        $message = $this->assertRefused(fn () => $this->move('dest', ['one/X.css', 'two/x.css']));

        $this->assertStringContainsStringIgnoringCase('x.css', $message);
        $this->assertSame('upper', $this->read('one/X.css'));
        $this->assertSame('lower', $this->read('two/x.css'));
        $this->assertSame([], File::files($this->path('dest')));
    }

    public function testMoveSkipsItemAlreadyInDestination()
    {
        $this->write('dest/y.css', 'Y');
        $this->write('css/a.css', 'A');

        $this->move('dest', ['dest/y.css', 'css/a.css']);

        $this->assertSame('Y', $this->read('dest/y.css'));
        $this->assertSame('A', $this->read('dest/a.css'));
        $this->assertFileDoesNotExist($this->path('css/a.css'));
    }

    public function testMoveWithInvalidPathMovesNothing()
    {
        $this->write('css/a.css', 'A');
        File::makeDirectory($this->path('dest'));

        try {
            $this->move('dest', ['css/a.css', '../x.css']);
            $this->fail('Expected the move to be refused because a path is invalid.');
        } catch (ApplicationException $e) {
            $this->assertSame(Lang::get('cms::lang.asset.invalid_path'), $e->getMessage());
        }

        $this->assertSame('A', $this->read('css/a.css'));
        $this->assertSame([], File::files($this->path('dest')));
    }

    /**
     * Calls AssetList::onMove the way the move form does: selected paths are relative to
     * the theme's assets folder and sent as base64 encoded JSON.
     */
    protected function move(string $dest, array $paths): void
    {
        $user = (new UserFixture)->withPermission('cms.manage_assets', true);
        $this->actingAs($user);
        $assetList = (new Index)->widget->assetList;

        $prefix = '/move-test/';
        Request::merge([
            'theme' => $this->theme->getDirName(),
            'dest' => $prefix . $dest,
            'selectedList' => base64_encode(json_encode(array_map(
                fn ($path) => str_starts_with($path, '../') ? $path : $prefix . $path,
                $paths
            ))),
        ]);

        $assetList->onMove();
    }

    protected function assertRefused(callable $action): string
    {
        try {
            $action();
        } catch (ApplicationException $e) {
            $this->assertStringContainsString('already exists', $e->getMessage());
            return $e->getMessage();
        }

        $this->fail('Expected the move to be refused because the target name already exists.');
    }

    protected function path(string $path): string
    {
        return $this->root . '/' . $path;
    }

    protected function write(string $path, string $content): void
    {
        File::makeDirectory(dirname($this->path($path)), 0777, true, true);
        File::put($this->path($path), $content);
    }

    protected function read(string $path): string
    {
        $this->assertFileExists($this->path($path));

        return File::get($this->path($path));
    }
}

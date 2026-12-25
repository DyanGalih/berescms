<?php

namespace Backend\Tests\Widgets;

use ApplicationException;
use Backend\Classes\Controller as BackendController;
use Backend\Widgets\MediaManager;
use Config;
use File;
use Request;
use System\Classes\MediaLibrary;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;

/**
 * Rename and move in the Media Manager must never overwrite or merge into an item
 * that already exists at the target name.
 */
class MediaManagerCollisionTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    public function setUp(): void
    {
        parent::setUp();

        $this->app->useStoragePath(base_path('storage/temp'));

        Config::set('filesystems.disks.test_local', [
            'driver' => 'local',
            'root'   => storage_path('app'),
            'url'    => '/storage/temp/app',
        ]);
        Config::set('cms.storage.media', [
            'disk'   => 'test_local',
            'folder' => 'media',
            'path'   => '/storage/temp/app/media',
        ]);

        File::deleteDirectory($this->media());
        File::makeDirectory($this->media(), 0777, true, true);
        MediaLibrary::instance()->resetCache();
    }

    public function tearDown(): void
    {
        File::deleteDirectory($this->media());
        MediaLibrary::instance()->resetCache();

        parent::tearDown();
    }

    public function testRenameToFreeNameSucceeds()
    {
        $this->write('a.txt', 'A');

        $this->rename('/a.txt', 'c.txt', 'file');

        $this->assertSame('A', $this->read('c.txt'));
        $this->assertFileDoesNotExist($this->media('a.txt'));
    }

    public function testRenameFileOntoExistingIsRefused()
    {
        $this->write('a.txt', 'A');
        $this->write('b.txt', 'B');

        $this->assertRefused(fn () => $this->rename('/a.txt', 'b.txt', 'file'));

        $this->assertSame('A', $this->read('a.txt'));
        $this->assertSame('B', $this->read('b.txt'));
    }

    public function testRenameFolderOntoExistingIsRefused()
    {
        $this->write('x/one.txt', '1');
        $this->write('y/two.txt', '2');

        $this->assertRefused(fn () => $this->rename('/x', 'y', 'folder'));

        $this->assertSame('1', $this->read('x/one.txt'));
        $this->assertSame('2', $this->read('y/two.txt'));
        $this->assertFileDoesNotExist($this->media('y/one.txt'));
    }

    public function testCaseOnlyRenameAllowed()
    {
        $this->write('photo.txt', 'P');

        $this->rename('/photo.txt', 'Photo.txt', 'file');

        $this->assertSame('P', $this->read('Photo.txt'));
    }

    public function testCaseOnlyRenameOfRootFolderKeepsItsContents()
    {
        $this->write('photo/inside.txt', 'I');

        $this->rename('/photo', 'Photo', 'folder');

        $this->assertSame('I', $this->read('Photo/inside.txt'));
    }

    public function testCaseOnlyRenameOntoDistinctFileIsRefused()
    {
        $this->write('photo.txt', 'lower');
        $this->write('Photo.txt', 'upper');

        $this->assertRefused(fn () => $this->rename('/photo.txt', 'Photo.txt', 'file'));

        $this->assertSame('lower', $this->read('photo.txt'));
        $this->assertSame('upper', $this->read('Photo.txt'));
    }

    public function testRenameFileOntoFolderNameIsRefused()
    {
        $this->write('a.txt', 'A');
        $this->write('y/two.txt', '2');

        $this->assertRefused(fn () => $this->rename('/a.txt', 'y', 'file'));

        $this->assertSame('A', $this->read('a.txt'));
        $this->assertSame('2', $this->read('y/two.txt'));
    }

    public function testRenameToSameNameIsNoOp()
    {
        $this->write('a.txt', 'A');

        $this->rename('/a.txt', 'a.txt', 'file');

        $this->assertSame('A', $this->read('a.txt'));
    }

    public function testMoveWithoutCollisionSucceeds()
    {
        $this->write('a.txt', 'A');
        File::makeDirectory($this->media('f'));

        $this->move('/f', ['/a.txt']);

        $this->assertSame('A', $this->read('f/a.txt'));
        $this->assertFileDoesNotExist($this->media('a.txt'));
    }

    public function testMoveWithCollisionMovesNothing()
    {
        $this->write('a.txt', 'root A');
        $this->write('d.txt', 'D');
        $this->write('f/a.txt', 'f A');

        $message = $this->assertRefused(fn () => $this->move('/f', ['/a.txt', '/d.txt']));

        $this->assertStringContainsString('a.txt', $message);
        $this->assertSame('root A', $this->read('a.txt'));
        $this->assertSame('D', $this->read('d.txt'));
        $this->assertSame('f A', $this->read('f/a.txt'));
        $this->assertFileDoesNotExist($this->media('f/d.txt'));
    }

    public function testMoveFolderOntoExistingIsRefused()
    {
        $this->write('x/new.txt', 'new');
        $this->write('f/x/old.txt', 'old');

        $message = $this->assertRefused(fn () => $this->move('/f', [], ['/x']));

        $this->assertStringContainsString('x', $message);
        $this->assertSame('new', $this->read('x/new.txt'));
        $this->assertSame('old', $this->read('f/x/old.txt'));
        $this->assertFileDoesNotExist($this->media('f/x/new.txt'));
    }

    public function testMoveWithDuplicateNamesInBatchIsRefused()
    {
        $this->write('a/x.txt', 'from a');
        $this->write('b/x.txt', 'from b');
        File::makeDirectory($this->media('f'));

        $message = $this->assertRefused(fn () => $this->move('/f', ['/a/x.txt', '/b/x.txt']));

        $this->assertStringContainsString('x.txt', $message);
        $this->assertSame('from a', $this->read('a/x.txt'));
        $this->assertSame('from b', $this->read('b/x.txt'));
        $this->assertFileDoesNotExist($this->media('f/x.txt'));
    }

    public function testMoveWithCaseOnlyDuplicateNamesIsRefused()
    {
        $this->write('a/X.txt', 'upper');
        $this->write('b/x.txt', 'lower');
        File::makeDirectory($this->media('f'));

        $message = $this->assertRefused(fn () => $this->move('/f', ['/a/X.txt', '/b/x.txt']));

        $this->assertStringContainsStringIgnoringCase('x.txt', $message);

        $this->assertSame('upper', $this->read('a/X.txt'));
        $this->assertSame('lower', $this->read('b/x.txt'));
        $this->assertSame([], File::files($this->media('f')));
    }

    public function testMoveFileOntoFolderNameIsRefused()
    {
        $this->write('a.txt', 'A');
        $this->write('f/a.txt/inner.txt', 'inner');

        $message = $this->assertRefused(fn () => $this->move('/f', ['/a.txt']));

        $this->assertStringContainsString('a.txt', $message);
        $this->assertSame('A', $this->read('a.txt'));
        $this->assertSame('inner', $this->read('f/a.txt/inner.txt'));
    }

    public function testMoveChecksTheSamePathItMoves()
    {
        // A crafted request may use a backslash; the path that is checked must be the path that is moved
        $this->write('a/b.txt', 'source');
        $this->write('d/a/b.txt', 'existing');

        $this->move('/d', ['/a\\b.txt']);

        // The file lands on the checked target, never on the existing d/a/b.txt
        $this->assertSame('source', $this->read('d/b.txt'));
        $this->assertSame('existing', $this->read('d/a/b.txt'));
        $this->assertFileDoesNotExist($this->media('a/b.txt'));
    }

    public function testMoveSkipsItemAlreadyInDestination()
    {
        $this->write('f/y.txt', 'Y');
        $this->write('a.txt', 'A');

        // Browsing the library root (for example search results), moving into f
        $this->move('/f', ['/f/y.txt', '/a.txt'], [], '/');

        $this->assertSame('Y', $this->read('f/y.txt'));
        $this->assertSame('A', $this->read('f/a.txt'));
        $this->assertFileDoesNotExist($this->media('a.txt'));
    }

    protected function rename(string $originalPath, string $name, string $type): void
    {
        Request::merge([
            'name' => $name,
            'originalPath' => $originalPath,
            'type' => $type,
        ]);

        $this->widget()->onApplyName();
    }

    protected function move(string $dest, array $files, array $folders = [], string $originalPath = '/'): void
    {
        Request::merge([
            'dest' => $dest,
            'originalPath' => $originalPath,
            'files' => $files,
            'folders' => $folders,
        ]);

        $this->widget()->onMoveItems();
    }

    protected function assertRefused(callable $action): string
    {
        try {
            $action();
        } catch (ApplicationException $e) {
            $this->assertStringContainsString('already exists', $e->getMessage());
            return $e->getMessage();
        }

        $this->fail('Expected the operation to be refused because the target name already exists.');
    }

    protected function widget(): MediaManager
    {
        return new MediaManager(new BackendController(), 'manager');
    }

    protected function media(string $path = ''): string
    {
        return rtrim(storage_path('app/media/' . $path), '/');
    }

    protected function write(string $path, string $content): void
    {
        File::makeDirectory(dirname($this->media($path)), 0777, true, true);
        File::put($this->media($path), $content);
    }

    protected function read(string $path): string
    {
        $this->assertFileExists($this->media($path));

        return File::get($this->media($path));
    }
}

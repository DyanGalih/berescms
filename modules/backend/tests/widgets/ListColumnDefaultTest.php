<?php

namespace Backend\Tests\Widgets;

use Backend\Models\User;
use Backend\Widgets\Lists;
use System\Tests\Bootstrap\PluginTestCase;
use System\Tests\Concerns\MigratesDatabaseOnce;

/**
 * A list column's `default` is shown when the record has no value for it.
 *
 * Regression coverage for BUG-13, where `default: 0` (the user count on the
 * Roles and Groups lists) was skipped because PHP treats 0 as empty.
 */
class ListColumnDefaultTest extends PluginTestCase
{
    use MigratesDatabaseOnce;

    /**
     * Renders the `email` column of a record whose email is $value, with the
     * column definition extended by $config.
     */
    protected function renderColumn($value, array $config = []): string
    {
        $record = new User;
        $record->email = $value;

        $list = new Lists(null, [
            'model' => new User,
            'arrayName' => 'array',
            'columns' => ['email' => array_merge(['type' => 'text', 'label' => 'Email'], $config)],
        ]);

        $list->getColumns();

        return (string) $list->getColumnValue($record, $list->getColumn('email'));
    }

    public function testAZeroDefaultIsShownForAnEmptyValue(): void
    {
        $this->assertSame('0', $this->renderColumn(null, ['default' => 0]));
    }

    public function testATextDefaultIsShownForAnEmptyValue(): void
    {
        $this->assertSame('n/a', $this->renderColumn('', ['default' => 'n/a']));
    }

    public function testAnEmptyValueWithoutADefaultStaysEmpty(): void
    {
        $this->assertSame('', $this->renderColumn(null));
    }

    public function testAListDefaultIsIgnored(): void
    {
        $this->assertSame('', $this->renderColumn(null, ['default' => []]));
    }

    public function testARealValueIsNotReplacedByTheDefault(): void
    {
        $this->assertSame('7', $this->renderColumn('7', ['default' => 0]));
    }
}

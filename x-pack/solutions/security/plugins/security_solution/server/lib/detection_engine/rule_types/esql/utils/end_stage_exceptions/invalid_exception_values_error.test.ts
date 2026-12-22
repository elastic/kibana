/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { InvalidExceptionValuesError } from './invalid_exception_values_error';
import type { SkippedItem } from './types';
import { SkipReasonCode } from './types';

type Entry = EntriesArray[number];

const sourceIp: Entry = { field: 'source.ip', operator: 'included', type: 'match', value: 'bogus' };
const destIp: Entry = { field: 'dest.ip', operator: 'included', type: 'match', value: 'nope' };

const invalidItem = (id: string, listId = 'list-1'): SkippedItem => ({
  item: getExceptionListItemSchemaMock({
    item_id: id,
    name: `Name of ${id}`,
    list_id: listId,
    entries: [sourceIp, destIp] as EntriesArray,
  }),
  code: SkipReasonCode.ValueNotSupported,
  explanation: 'the column is ip. "bogus" is not a valid ip value.',
  entry: sourceIp,
});

describe('InvalidExceptionValuesError', () => {
  it('names the item with its id and list, then its conditions by value, with the problem after its condition', () => {
    const error = new InvalidExceptionValuesError([invalidItem('a')]);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(
      [
        'Cannot apply the following exception items:',
        '',
        '- "Name of a" (Item ID: a, List ID: list-1):',
        '  source.ip is "bogus": the column is ip. "bogus" is not a valid ip value.',
        '  dest.ip is "nope"',
      ].join('\n')
    );
  });

  it('writes a problem about the item as a sentence after its conditions', () => {
    const { item } = invalidItem('a');
    const error = new InvalidExceptionValuesError([
      {
        item,
        code: SkipReasonCode.OsTypesNotSupported,
        explanation: 'The item is limited to the operating systems windows (os_types).',
      },
    ]);

    expect(error.message.split('\n').slice(2)).toEqual([
      '- "Name of a" (Item ID: a, List ID: list-1):',
      '  source.ip is "bogus"',
      '  dest.ip is "nope"',
      '  The item is limited to the operating systems windows (os_types).',
    ]);
  });

  it('writes an item without conditions with its problem and no colon in the title', () => {
    const item = getExceptionListItemSchemaMock({
      item_id: 'a',
      name: 'Name of a',
      list_id: 'list-1',
      entries: [] as unknown as EntriesArray,
    });
    const error = new InvalidExceptionValuesError([
      {
        item,
        code: SkipReasonCode.ItemHasNoEntries,
        explanation: 'The item has no conditions. Add at least one condition.',
      },
    ]);

    expect(error.message.split('\n').slice(2)).toEqual([
      '- "Name of a" (Item ID: a, List ID: list-1):',
      '  The item has no conditions. Add at least one condition.',
    ]);
  });

  it('writes each item in its own paragraph', () => {
    const error = new InvalidExceptionValuesError([invalidItem('a'), invalidItem('b', 'list-2')]);

    expect(error.message.split('\n\n')).toHaveLength(3);
    expect(error.message).toContain('- "Name of b" (Item ID: b, List ID: list-2):');
  });

  it('writes the problems of an entry once, in order, and the problems of each entry under its condition', () => {
    const first = invalidItem('a');
    const error = new InvalidExceptionValuesError([
      first,
      { ...first, entry: destIp, explanation: 'the column is ip. "nope" is not a valid ip value.' },
      { ...first, explanation: 'the column is ip. Another problem.' },
      first,
    ]);

    expect(error.message.split('\n').slice(2)).toEqual([
      '- "Name of a" (Item ID: a, List ID: list-1):',
      '  source.ip is "bogus": the column is ip. "bogus" is not a valid ip value. the column is ip. Another problem.',
      '  dest.ip is "nope": the column is ip. "nope" is not a valid ip value.',
    ]);
    expect(error.message.match(/"Name of a"/g)).toHaveLength(1);
  });

  it('treats the same item id in two lists as two items', () => {
    const error = new InvalidExceptionValuesError([invalidItem('a'), invalidItem('a', 'list-2')]);

    expect(error.message).toContain('(Item ID: a, List ID: list-1)');
    expect(error.message).toContain('(Item ID: a, List ID: list-2)');
  });

  it('names the first 5 items and counts the others', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => invalidItem(id));
    const error = new InvalidExceptionValuesError(items);

    expect(error.message).toContain('"Name of e"');
    expect(error.message).not.toContain('"Name of f"');
    expect(error.message.endsWith('\n\nAnd 2 more exception items.')).toBe(true);
    expect(error.invalidItems).toHaveLength(7);
  });

  it('counts the sixth item as 1 more exception item', () => {
    const error = new InvalidExceptionValuesError(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => invalidItem(id))
    );

    expect(error.message).not.toContain('"Name of f"');
    expect(error.message.endsWith('\n\nAnd 1 more exception item.')).toBe(true);
  });

  it('writes a long problem on the line of its condition, without a break', () => {
    const error = new InvalidExceptionValuesError([
      {
        ...invalidItem('a'),
        explanation:
          'the column is ip. "matches" and "does not match" work only on keyword and text columns.',
      },
    ]);

    expect(error.message.split('\n')[3]).toBe(
      '  source.ip is "bogus": the column is ip. "matches" and "does not match" work only on keyword and text columns.'
    );
  });

  it('writes a problem on one line, whatever white space it holds', () => {
    const error = new InvalidExceptionValuesError([
      { ...invalidItem('a'), explanation: 'the column is long.\n"a\nb" is not valid.' },
    ]);

    expect(error.message.split('\n')[3]).toBe(
      '  source.ip is "bogus": the column is long. "a b" is not valid.'
    );
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { InvalidExceptionValuesError } from './invalid_exception_values_error';
import type { SkippedItem } from './types';
import { SkipReasonCode } from './types';

const invalidItem = (id: string): SkippedItem => ({
  item: getExceptionListItemSchemaMock({ item_id: id, name: `Name of ${id}`, list_id: 'list-1' }),
  code: SkipReasonCode.ValueNotSupported,
  explanation: 'value "bogus" cannot be written for a column of type ip at the end of the query',
  fields: ['source.ip'],
});

describe('InvalidExceptionValuesError', () => {
  it('names the reason, then the item with its id and list, and adds the field when the reason does not name it', () => {
    const error = new InvalidExceptionValuesError([invalidItem('a')]);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(
      [
        'The rule did not run because these exception items cannot be used at the end of the query:',
        '- value "bogus" cannot be written for a column of type ip at the end of the query, in the field "source.ip"',
        '  - "Name of a" (a) in list list-1',
        'Fix or delete these exception items.',
      ].join('\n')
    );
  });

  it('does not repeat the field when the reason names it', () => {
    const error = new InvalidExceptionValuesError([
      {
        ...invalidItem('a'),
        code: SkipReasonCode.ColumnTypeNotSupported,
        explanation:
          'the column "source.ip" is output with the type "geo_point", which is not supported at the end of the query',
      },
    ]);

    expect(error.message).toContain(
      '- the column "source.ip" is output with the type "geo_point", which is not supported at the end of the query\n  - "Name of a" (a) in list list-1'
    );
    expect(error.message).not.toContain('in the field');
  });

  it('writes a reason once, with the items from several lists that have it', () => {
    const [first] = [invalidItem('a')];
    const second = {
      ...invalidItem('b'),
      item: getExceptionListItemSchemaMock({ item_id: 'b', name: 'Name of b', list_id: 'list-2' }),
    };

    const error = new InvalidExceptionValuesError([first, second]);

    expect(error.message.split('\n')).toEqual([
      'The rule did not run because these exception items cannot be used at the end of the query:',
      '- value "bogus" cannot be written for a column of type ip at the end of the query, in the field "source.ip"',
      '  - "Name of a" (a) in list list-1',
      '  - "Name of b" (b) in list list-2',
      'Fix or delete these exception items.',
    ]);
  });

  it('writes a line for each different reason', () => {
    const [first] = [invalidItem('a')];
    const error = new InvalidExceptionValuesError([
      first,
      {
        ...first,
        explanation:
          'value "nope" cannot be written for a column of type ip at the end of the query',
        fields: ['dest.ip'],
      },
    ]);

    expect(error.message).toContain('- value "bogus" cannot be written');
    expect(error.message).toContain('- value "nope" cannot be written');
    expect(error.message).toContain('in the field "dest.ip"');
  });

  it('writes an item with two reasons under each reason', () => {
    const [first] = [invalidItem('a')];
    const error = new InvalidExceptionValuesError([
      first,
      {
        ...first,
        code: SkipReasonCode.ItemHasNoEntries,
        explanation: 'the exception item has no entries',
        fields: undefined,
      },
    ]);

    expect(error.message).toContain(
      '- the exception item has no entries\n  - "Name of a" (a) in list list-1'
    );
    expect(error.message.match(/"Name of a" \(a\)/g)).toHaveLength(2);
  });

  it('names the first 5 pairs of a reason and an item, and counts the others', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(invalidItem);
    const error = new InvalidExceptionValuesError(items);

    expect(error.message).toContain('"Name of e"');
    expect(error.message).not.toContain('"Name of f"');
    expect(error.message.split('\n').slice(-2)).toEqual([
      'and 2 more',
      'Fix or delete these exception items.',
    ]);
    expect(error.invalidItems).toHaveLength(7);
  });

  it('names the first 5 pairs and counts the sixth as 1 more', () => {
    const error = new InvalidExceptionValuesError(['a', 'b', 'c', 'd', 'e', 'f'].map(invalidItem));

    expect(error.message).not.toContain('"Name of f"');
    expect(error.message.split('\n').slice(-2)).toEqual([
      'and 1 more',
      'Fix or delete these exception items.',
    ]);
  });
});

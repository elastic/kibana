/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { buildAbsentColumnWarnings } from './build_absent_column_warnings';
import type { EndStageItem, SkippedItem } from './types';
import { SkipReasonCode } from './types';

const buildItem = (index: number) =>
  getExceptionListItemSchemaMock({
    name: `Item ${index}`,
    item_id: `item_${index}`,
    list_id: `list_${index}`,
  });

const neverMatches = (index: number): SkippedItem => ({
  item: buildItem(index),
  code: SkipReasonCode.ItemNeverMatches,
  explanation: '"ghost" is not in the output of the query',
  fields: ['ghost'],
});

const excludesEveryRow = (index: number): EndStageItem => ({
  item: buildItem(index),
  clause: 'false',
  terms: 1,
  usages: [],
  excludesEveryRow: true,
  leftOutEntries: [{ field: 'ghost', operator: 'excluded', type: 'match', value: 'x' }],
});

const leftOut = (index: number): EndStageItem => ({
  item: buildItem(index),
  clause: 'NOT (MV_CONTAINS(risk, "low"))',
  terms: 1,
  usages: [],
  leftOutEntries: [{ field: 'ghost', operator: 'excluded', type: 'match', value: 'x' }],
});

describe('buildAbsentColumnWarnings', () => {
  it('returns no warning when every item is applied as written', () => {
    const asWritten: EndStageItem = { ...leftOut(1), leftOutEntries: undefined };

    expect(buildAbsentColumnWarnings({ endStageItems: [asWritten], skippedItems: [] })).toEqual([]);
  });

  it('warns about an item that is skipped because it can never match', () => {
    expect(
      buildAbsentColumnWarnings({ endStageItems: [], skippedItems: [neverMatches(1)] })
    ).toEqual([
      [
        'The rule did not apply 1 exception item. It has an entry on a column that the query does not output, which means that the item can never match:',
        '- "Item 1" (item_1) in list list_1',
      ].join('\n'),
    ]);
  });

  it('does not warn about the items that are skipped for another reason', () => {
    const invalid: SkippedItem = { ...neverMatches(1), code: SkipReasonCode.ValueNotSupported };

    expect(buildAbsentColumnWarnings({ endStageItems: [], skippedItems: [invalid] })).toEqual([]);
  });

  it('warns that the rule creates no alerts when an item excludes every row', () => {
    expect(
      buildAbsentColumnWarnings({ endStageItems: [excludesEveryRow(1)], skippedItems: [] })
    ).toEqual([
      [
        'The rule creates no alerts because 1 exception item excludes every row. Every entry of the item uses an exclusive operator on a column that the query does not output:',
        '- "Item 1" (item_1) in list list_1',
      ].join('\n'),
    ]);
  });

  it('warns about the entries that were left out', () => {
    expect(
      buildAbsentColumnWarnings({ endStageItems: [leftOut(1), leftOut(2)], skippedItems: [] })
    ).toEqual([
      [
        'The rule left out entries of 2 exception items because they use an exclusive operator on a column that the query does not output. The rest of each item applies:',
        '- "Item 1" (item_1) in list list_1',
        '- "Item 2" (item_2) in list list_2',
      ].join('\n'),
    ]);
  });

  it('writes one message for each case, in the order of skipped, excluding every row, left out', () => {
    const warnings = buildAbsentColumnWarnings({
      endStageItems: [leftOut(3), excludesEveryRow(2)],
      skippedItems: [neverMatches(1), neverMatches(4)],
    });

    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('The rule did not apply 2 exception items. Each has an entry');
    expect(warnings[1]).toContain('The rule creates no alerts because 1 exception item excludes');
    expect(warnings[2]).toContain('The rule left out entries of 1 exception item because');
  });

  it('names the first 5 items and counts the others', () => {
    const six = buildAbsentColumnWarnings({
      endStageItems: [],
      skippedItems: [1, 2, 3, 4, 5, 6].map(neverMatches),
    });
    const seven = buildAbsentColumnWarnings({
      endStageItems: [],
      skippedItems: [1, 2, 3, 4, 5, 6, 7].map(neverMatches),
    });

    expect(six[0]).not.toContain('Item 6');
    expect(six[0].split('\n').slice(-1)).toEqual(['and 1 more']);
    expect(seven[0]).not.toContain('Item 6');
    expect(seven[0].split('\n').slice(-1)).toEqual(['and 2 more']);
  });

  it('uses the plural for several items', () => {
    const [warning] = buildAbsentColumnWarnings({
      endStageItems: [excludesEveryRow(1), excludesEveryRow(2)],
      skippedItems: [],
    });

    expect(warning).toContain(
      'The rule creates no alerts because 2 exception items exclude every row. Every entry of each item'
    );
  });
});

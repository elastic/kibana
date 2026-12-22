/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Entry, EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { buildAbsentColumnWarnings } from './build_absent_column_warnings';
import type { EndStageItem, SkippedItem } from './types';
import { SkipReasonCode } from './types';

const risk: Entry = { field: 'risk', operator: 'included', type: 'match', value: 'low' };
const ghost: Entry = { field: 'ghost', operator: 'included', type: 'match', value: 'x' };
const notGhost: Entry = { field: 'ghost', operator: 'excluded', type: 'match', value: 'x' };

const buildItem = (index: number, entries: Entry[]) =>
  getExceptionListItemSchemaMock({
    name: `Item ${index}`,
    item_id: `item_${index}`,
    list_id: `list_${index}`,
    entries: entries as EntriesArray,
  });

const neverMatches = (index: number): SkippedItem => {
  const item = buildItem(index, [risk, ghost]);
  return {
    item,
    code: SkipReasonCode.ItemNeverMatches,
    explanation: 'the query does not output this column.',
    entry: item.entries[1],
  };
};

const excludesEveryRow = (index: number): EndStageItem => {
  const item = buildItem(index, [notGhost]);
  return {
    item,
    clause: 'false',
    terms: 1,
    usages: [],
    excludesEveryRow: true,
    leftOutEntries: [item.entries[0]],
  };
};

const leftOut = (index: number): EndStageItem => {
  const item = buildItem(index, [risk, notGhost]);
  return {
    item,
    clause: 'NOT (MV_CONTAINS(risk, "low"))',
    terms: 1,
    usages: [],
    leftOutEntries: [item.entries[1]],
  };
};

describe('buildAbsentColumnWarnings', () => {
  it('returns no warning when every item is applied as written', () => {
    const asWritten: EndStageItem = { ...leftOut(1), leftOutEntries: undefined };

    expect(buildAbsentColumnWarnings({ endStageItems: [asWritten], skippedItems: [] })).toEqual([]);
  });

  it('warns about an item that is skipped because it can never match, and notes the condition on the column', () => {
    expect(
      buildAbsentColumnWarnings({ endStageItems: [], skippedItems: [neverMatches(1)] })
    ).toEqual([
      [
        'The rule skipped these exception items. A condition on a column that the query does not output can never be true:',
        '',
        '- "Item 1" (Item ID: item_1, List ID: list_1):',
        '  risk is "low"',
        '  ghost is "x": the query does not output this column.',
      ].join('\n'),
    ]);
  });

  it('notes each condition of an item that is on a column that the query does not output', () => {
    const item = buildItem(1, [ghost, { ...ghost, field: 'phantom' }]);
    const skippedItems: SkippedItem[] = item.entries.map((entry) => ({
      item,
      code: SkipReasonCode.ItemNeverMatches,
      explanation: 'the query does not output this column.',
      entry,
    }));

    const [warning] = buildAbsentColumnWarnings({ endStageItems: [], skippedItems });

    expect(warning.split('\n').slice(2)).toEqual([
      '- "Item 1" (Item ID: item_1, List ID: list_1):',
      '  ghost is "x": the query does not output this column.',
      '  phantom is "x": the query does not output this column.',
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
        'The rule creates no alerts because these exception items exclude every row. Conditions such as "is not" on a column that the query does not output are true for every row:',
        '',
        '- "Item 1" (Item ID: item_1, List ID: list_1):',
        '  ghost is not "x": the query does not output this column.',
      ].join('\n'),
    ]);
  });

  it('warns about the conditions that were left out', () => {
    expect(
      buildAbsentColumnWarnings({ endStageItems: [leftOut(1), leftOut(2)], skippedItems: [] })
    ).toEqual([
      [
        'The rule left out conditions of these exception items. Conditions such as "is not" on a column that the query does not output are true for every row. The rest of each item applies:',
        '',
        '- "Item 1" (Item ID: item_1, List ID: list_1):',
        '  risk is "low"',
        '  ghost is not "x": the query does not output this column. Left out.',
        '',
        '- "Item 2" (Item ID: item_2, List ID: list_2):',
        '  risk is "low"',
        '  ghost is not "x": the query does not output this column. Left out.',
      ].join('\n'),
    ]);
  });

  it('writes one message for each case, in the order of skipped, excluding every row, left out', () => {
    const warnings = buildAbsentColumnWarnings({
      endStageItems: [leftOut(3), excludesEveryRow(2)],
      skippedItems: [neverMatches(1), neverMatches(4)],
    });

    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('The rule skipped these exception items.');
    expect(warnings[0]).toContain('"Item 1"');
    expect(warnings[0]).toContain('"Item 4"');
    expect(warnings[1]).toContain('The rule creates no alerts because these exception items');
    expect(warnings[2]).toContain('The rule left out conditions of these exception items.');
  });

  it('shows the first 5 items and counts the others', () => {
    const six = buildAbsentColumnWarnings({
      endStageItems: [],
      skippedItems: [1, 2, 3, 4, 5, 6].map(neverMatches),
    });
    const seven = buildAbsentColumnWarnings({
      endStageItems: [],
      skippedItems: [1, 2, 3, 4, 5, 6, 7].map(neverMatches),
    });

    expect(six[0]).not.toContain('Item 6');
    expect(six[0].endsWith('\n\nAnd 1 more exception item.')).toBe(true);
    expect(seven[0]).not.toContain('Item 6');
    expect(seven[0].endsWith('\n\nAnd 2 more exception items.')).toBe(true);
  });
});

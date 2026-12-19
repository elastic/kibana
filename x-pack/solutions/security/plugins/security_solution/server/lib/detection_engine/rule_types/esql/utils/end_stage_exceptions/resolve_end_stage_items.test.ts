/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { resolveEndStageItems } from './resolve_end_stage_items';
import type { OutputColumns } from './types';

type Entry = EntriesArray[number];

const match = (
  field: string,
  value: string,
  operator: 'included' | 'excluded' = 'included'
): Entry => ({ field, operator, type: 'match', value });

const itemOf = (id: string, entries: Entry[]) =>
  getExceptionListItemSchemaMock({ item_id: id, name: id, entries: entries as EntriesArray });

const columns = (entries: Array<[string, string]>): OutputColumns => new Map(entries);

describe('resolveEndStageItems', () => {
  it('writes an item whose columns the query outputs with the declared types', () => {
    const item = itemOf('a', [match('risk', 'low'), match('count', '3')]);

    const result = resolveEndStageItems({
      items: [item],
      outputColumns: columns([
        ['risk', 'keyword'],
        ['count', 'long'],
      ]),
    });

    expect(result.skippedItems).toEqual([]);
    expect(result.endStageItems).toEqual([
      {
        item,
        clause: 'NOT ((MV_CONTAINS(risk, "low")) AND (MV_CONTAINS(count, TO_LONG("3"))))',
        terms: 2,
        usages: [
          { function: 'MV_CONTAINS', entry: match('risk', 'low') },
          { function: 'MV_CONTAINS', entry: match('count', '3') },
        ],
      },
    ]);
  });

  it('skips an item with an entry that has an inclusive operator on a column that the query does not output, because it never matches', () => {
    const item = itemOf('a', [match('risk', 'low'), match('ghost', 'x')]);

    const result = resolveEndStageItems({
      items: [item],
      outputColumns: columns([['risk', 'keyword']]),
    });

    expect(result.endStageItems).toEqual([]);
    expect(result.skippedItems).toEqual([
      {
        item,
        code: 'item_never_matches',
        explanation: 'the query does not output this column.',
        entry: match('ghost', 'x'),
      },
    ]);
  });

  it('skips an item with an inclusive entry on a column that the query does not output, even when another entry has an exclusive operator on one', () => {
    const item = itemOf('a', [match('ghost', 'x'), match('other', 'y', 'excluded')]);

    const result = resolveEndStageItems({ items: [item], outputColumns: columns([]) });

    expect(result.endStageItems).toEqual([]);
    expect(result.skippedItems).toEqual([
      expect.objectContaining({ code: 'item_never_matches', entry: match('ghost', 'x') }),
    ]);
  });

  it('reports each inclusive entry on a column that the query does not output', () => {
    const item = itemOf('a', [match('x', '1'), match('y', '1'), match('z', '2', 'excluded')]);

    const { skippedItems } = resolveEndStageItems({ items: [item], outputColumns: columns([]) });

    expect(skippedItems).toEqual([
      expect.objectContaining({ code: 'item_never_matches', entry: match('x', '1') }),
      expect.objectContaining({ code: 'item_never_matches', entry: match('y', '1') }),
    ]);
  });

  it('treats a column of the type null as a column that the query does not output', () => {
    const neverMatches = itemOf('a', [match('risk', 'low')]);
    const leftOut = itemOf('b', [match('risk', 'low', 'excluded'), match('count', '3')]);

    const result = resolveEndStageItems({
      items: [neverMatches, leftOut],
      outputColumns: columns([
        ['risk', 'null'],
        ['count', 'long'],
      ]),
    });

    expect(result.skippedItems).toEqual([
      expect.objectContaining({ code: 'item_never_matches', entry: match('risk', 'low') }),
    ]);
    expect(result.endStageItems).toEqual([
      expect.objectContaining({
        clause: 'NOT (MV_CONTAINS(count, TO_LONG("3")))',
        leftOutEntries: [match('risk', 'low', 'excluded')],
      }),
    ]);
  });

  it('leaves out an entry with an exclusive operator on a column that the query does not output, because it is true for every row', () => {
    const item = itemOf('a', [match('risk', 'low'), match('ghost', 'x', 'excluded')]);

    const result = resolveEndStageItems({
      items: [item],
      outputColumns: columns([['risk', 'keyword']]),
    });

    expect(result.skippedItems).toEqual([]);
    expect(result.endStageItems).toEqual([
      {
        item,
        clause: 'NOT (MV_CONTAINS(risk, "low"))',
        terms: 1,
        usages: [{ function: 'MV_CONTAINS', entry: match('risk', 'low') }],
        leftOutEntries: [match('ghost', 'x', 'excluded')],
      },
    ]);
  });

  it('excludes every row for an item whose entries all have an exclusive operator on columns that the query does not output, as the DSL filter does for a field that exists nowhere', () => {
    const item = itemOf('a', [match('ghost', 'x', 'excluded'), match('other', 'y', 'excluded')]);

    const result = resolveEndStageItems({ items: [item], outputColumns: columns([]) });

    expect(result.skippedItems).toEqual([]);
    expect(result.endStageItems).toEqual([
      {
        item,
        clause: 'false',
        terms: 1,
        usages: [],
        excludesEveryRow: true,
        leftOutEntries: item.entries,
      },
    ]);
  });

  it('does not check the entries that it left out, and still fails for the entries on columns that the query outputs', () => {
    const item = itemOf('a', [match('ghost', 'x', 'excluded'), match('count', 'many')]);

    const result = resolveEndStageItems({
      items: [item],
      outputColumns: columns([['count', 'long']]),
    });

    expect(result.endStageItems).toEqual([]);
    expect(result.skippedItems).toEqual([
      expect.objectContaining({ code: 'value_not_supported', entry: match('count', 'many') }),
    ]);
  });

  it('reports an item that has no entries at all, which the API does not accept', () => {
    const item = itemOf('a', []);

    const result = resolveEndStageItems({ items: [item], outputColumns: columns([]) });

    expect(result.endStageItems).toEqual([]);
    expect(result.skippedItems).toEqual([
      {
        item,
        code: 'item_has_no_entries',
        explanation: 'The item has no conditions. Add at least one condition.',
      },
    ]);
  });

  it('writes the value for the type that the query outputs for the column', () => {
    const item = itemOf('a', [match('count', '3')]);

    const result = resolveEndStageItems({
      items: [item],
      outputColumns: columns([['count', 'long']]),
    });

    expect(result.skippedItems).toEqual([]);
    expect(result.endStageItems).toEqual([
      expect.objectContaining({ clause: 'NOT (MV_CONTAINS(count, TO_LONG("3")))' }),
    ]);
  });

  it('reports each value that cannot be written for the type of its column, and does not write the item', () => {
    const item = itemOf('a', [match('a', 'bogus'), match('b', 'many')]);

    const result = resolveEndStageItems({
      items: [item],
      outputColumns: columns([
        ['a', 'ip'],
        ['b', 'long'],
      ]),
    });

    expect(result.endStageItems).toEqual([]);
    expect(result.skippedItems.map(({ code, entry }) => [code, entry?.field])).toEqual([
      ['value_not_supported', 'a'],
      ['value_not_supported', 'b'],
    ]);
  });

  it('keeps writing the other items when one is skipped or cannot be written', () => {
    const good = itemOf('good', [match('risk', 'low')]);
    const invalid = itemOf('invalid', [match('count', 'many')]);
    const ghost = itemOf('ghost', [match('ghost', 'x')]);

    const result = resolveEndStageItems({
      items: [invalid, good, ghost],
      outputColumns: columns([
        ['risk', 'keyword'],
        ['count', 'long'],
      ]),
    });

    expect(result.endStageItems.map(({ item }) => item.item_id)).toEqual(['good']);
    expect(result.skippedItems.map(({ item, code }) => [item.item_id, code])).toEqual([
      ['invalid', 'value_not_supported'],
      ['ghost', 'item_never_matches'],
    ]);
  });

  it('reports a column that the query outputs with a type that is not supported at the end of the query', () => {
    const item = itemOf('a', [match('location', '1,2')]);

    const result = resolveEndStageItems({
      items: [item],
      outputColumns: columns([['location', 'geo_point']]),
    });

    expect(result.endStageItems).toEqual([]);
    expect(result.skippedItems).toEqual([
      expect.objectContaining({
        code: 'column_type_not_supported',
        entry: match('location', '1,2'),
      }),
    ]);
  });
});

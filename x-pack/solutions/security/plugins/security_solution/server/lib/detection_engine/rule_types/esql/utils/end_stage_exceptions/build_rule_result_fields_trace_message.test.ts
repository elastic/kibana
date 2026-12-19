/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import {
  MAX_ENTRIES_PER_ITEM,
  MAX_ITEMS,
  MAX_MESSAGE_LENGTH,
  MAX_VALUES_PER_ENTRY,
  MAX_VALUE_LENGTH,
  buildRuleResultFieldsTraceMessage,
} from './build_rule_result_fields_trace_message';
import type { EndStageItem } from './types';

type Entry = EntriesArray[number];

const HEADER = 'Exception items on rule result fields';

const endStageItem = (
  id: string,
  entries: Entry[],
  extra: Partial<EndStageItem> = {}
): EndStageItem => ({
  item: getExceptionListItemSchemaMock({
    item_id: id,
    list_id: 'list_a',
    name: `name of ${id}`,
    entries,
  }),
  clause: 'unused',
  terms: 1,
  usages: [],
  ...extra,
});

const match = (field: string, value: string, operator: 'included' | 'excluded' = 'included') =>
  ({ field, operator, type: 'match', value } as Entry);

describe('buildRuleResultFieldsTraceMessage', () => {
  it('returns no message when no item is applied', () => {
    expect(buildRuleResultFieldsTraceMessage([])).toBeUndefined();
  });

  it('writes the id, the list and the entries by value, and not the name', () => {
    const message = buildRuleResultFieldsTraceMessage([
      endStageItem('item_a', [match('risk', 'low'), match('host.name', 'web', 'excluded')]),
    ]);

    expect(message).toBe(`${HEADER}\n- item_a (list_a): risk is "low" AND host.name is not "web"`);
  });

  it.each([
    [{ field: 'f', operator: 'included', type: 'match', value: 'a' }, 'f is "a"'],
    [{ field: 'f', operator: 'excluded', type: 'match', value: 'a' }, 'f is not "a"'],
    [
      { field: 'f', operator: 'included', type: 'match_any', value: ['a', 'b'] },
      'f is one of ["a", "b"]',
    ],
    [
      { field: 'f', operator: 'excluded', type: 'match_any', value: ['a'] },
      'f is not one of ["a"]',
    ],
    [{ field: 'f', operator: 'included', type: 'wildcard', value: 'a*' }, 'f matches "a*"'],
    [{ field: 'f', operator: 'excluded', type: 'wildcard', value: 'a*' }, 'f does not match "a*"'],
    [{ field: 'f', operator: 'included', type: 'exists' }, 'f exists'],
    [{ field: 'f', operator: 'excluded', type: 'exists' }, 'f does not exist'],
  ])('writes the entry %j as %s', (entry, expected) => {
    expect(buildRuleResultFieldsTraceMessage([endStageItem('item_a', [entry as Entry])])).toBe(
      `${HEADER}\n- item_a (list_a): ${expected}`
    );
  });

  it('cuts a long value', () => {
    const message = buildRuleResultFieldsTraceMessage([
      endStageItem('item_a', [match('f', 'x'.repeat(MAX_VALUE_LENGTH + 50))]),
    ]);

    expect(message).toContain(`"${'x'.repeat(MAX_VALUE_LENGTH - 3)}..."`);
    expect(message).not.toContain('x'.repeat(MAX_VALUE_LENGTH));
  });

  it('shows the first values of an "is one of" entry and counts the others', () => {
    const values = Array.from({ length: MAX_VALUES_PER_ENTRY + 4 }, (_, i) => `v${i}`);
    const message = buildRuleResultFieldsTraceMessage([
      endStageItem('item_a', [
        { field: 'f', operator: 'included', type: 'match_any', value: values } as Entry,
      ]),
    ]);

    expect(message).toContain(`"v${MAX_VALUES_PER_ENTRY - 1}", and 4 more]`);
    expect(message).not.toContain(`"v${MAX_VALUES_PER_ENTRY}"`);
  });

  it('shows the first entries of an item and counts the others', () => {
    const entries = Array.from({ length: MAX_ENTRIES_PER_ITEM + 3 }, (_, i) => match(`f${i}`, 'x'));
    const message = buildRuleResultFieldsTraceMessage([endStageItem('item_a', entries)]);

    expect(message).toContain(`f${MAX_ENTRIES_PER_ITEM - 1} is "x" and 3 more entries`);
    expect(message).not.toContain(`f${MAX_ENTRIES_PER_ITEM} `);
  });

  it('writes only the entries that apply and not the entries that were left out', () => {
    const [risk, ghost] = [match('risk', 'low'), match('ghost', 'x', 'excluded')];
    const message = buildRuleResultFieldsTraceMessage([
      endStageItem('item_a', [risk, ghost], { leftOutEntries: [ghost] }),
    ]);

    expect(message).toBe(`${HEADER}\n- item_a (list_a): risk is "low"`);
  });

  it('says that an item excludes every row when all its entries were left out', () => {
    const ghost = match('ghost', 'x', 'excluded');
    const message = buildRuleResultFieldsTraceMessage([
      endStageItem('item_a', [ghost], { excludesEveryRow: true, leftOutEntries: [ghost] }),
    ]);

    expect(message).toBe(`${HEADER}\n- item_a (list_a): excludes every row`);
  });

  it('shows the first items and counts the others', () => {
    const items = Array.from({ length: MAX_ITEMS + 2 }, (_, i) =>
      endStageItem(`item_${i}`, [match('f', 'x')])
    );
    const message = buildRuleResultFieldsTraceMessage(items);

    expect(message).toContain(`item_${MAX_ITEMS - 1} (`);
    expect(message).not.toContain(`item_${MAX_ITEMS} (`);
    expect(message?.split('\n').slice(-1)).toEqual(['and 2 more']);
  });

  it('cuts the whole message at the length that the rule execution logger allows', () => {
    const items = Array.from({ length: MAX_ITEMS }, (_, i) =>
      endStageItem(
        `item_${i}`,
        Array.from({ length: MAX_ENTRIES_PER_ITEM }, (__, j) =>
          match(`field_${j}`, 'y'.repeat(MAX_VALUE_LENGTH))
        )
      )
    );

    expect(buildRuleResultFieldsTraceMessage(items)).toHaveLength(MAX_MESSAGE_LENGTH);
  });
});

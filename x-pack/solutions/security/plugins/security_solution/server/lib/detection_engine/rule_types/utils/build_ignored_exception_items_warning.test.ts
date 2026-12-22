/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntriesArray } from '@kbn/securitysolution-io-ts-list-types';
import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { buildIgnoredExceptionItemsWarning } from './build_ignored_exception_items_warning';

const buildItem = (index: number) =>
  getExceptionListItemSchemaMock({
    name: `Item ${index}`,
    item_id: `item_${index}`,
    list_id: `list_${index}`,
    entries: [{ field: 'risk', operator: 'included', type: 'match', value: 'low' }] as EntriesArray,
  });

const HEADER =
  'The rule did not apply these exception items. They apply to computed columns, which only ES|QL rules have:';

describe('buildIgnoredExceptionItemsWarning', () => {
  it('returns no warning when no item was ignored', () => {
    expect(buildIgnoredExceptionItemsWarning([])).toBeUndefined();
  });

  it('shows a single ignored item with its conditions by value', () => {
    expect(buildIgnoredExceptionItemsWarning([buildItem(1)])).toBe(
      [HEADER, '', '- "Item 1" (Item ID: item_1, List ID: list_1):', '  risk is "low"'].join('\n')
    );
  });

  it('shows every ignored item in one warning, in its own paragraph', () => {
    expect(buildIgnoredExceptionItemsWarning([buildItem(1), buildItem(2)])).toBe(
      [
        HEADER,
        '',
        '- "Item 1" (Item ID: item_1, List ID: list_1):',
        '  risk is "low"',
        '',
        '- "Item 2" (Item ID: item_2, List ID: list_2):',
        '  risk is "low"',
      ].join('\n')
    );
  });

  it('shows the first 5 items and counts the others', () => {
    const warning = buildIgnoredExceptionItemsWarning([1, 2, 3, 4, 5, 6, 7].map(buildItem));

    expect(warning).toContain('"Item 5"');
    expect(warning).not.toContain('Item 6');
    expect(warning?.endsWith('\n\nAnd 2 more exception items.')).toBe(true);
  });

  it('counts the sixth item as 1 more exception item', () => {
    const warning = buildIgnoredExceptionItemsWarning([1, 2, 3, 4, 5, 6].map(buildItem));

    expect(warning).not.toContain('Item 6');
    expect(warning?.endsWith('\n\nAnd 1 more exception item.')).toBe(true);
  });
});

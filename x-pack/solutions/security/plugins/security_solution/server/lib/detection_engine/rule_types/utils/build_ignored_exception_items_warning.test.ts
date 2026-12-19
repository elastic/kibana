/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { buildIgnoredExceptionItemsWarning } from './build_ignored_exception_items_warning';

const buildItem = (index: number) =>
  getExceptionListItemSchemaMock({
    name: `Item ${index}`,
    item_id: `item_${index}`,
    list_id: `list_${index}`,
  });

describe('buildIgnoredExceptionItemsWarning', () => {
  it('returns no warning when no item was ignored', () => {
    expect(buildIgnoredExceptionItemsWarning([])).toBeUndefined();
  });

  it('names a single ignored item', () => {
    expect(buildIgnoredExceptionItemsWarning([buildItem(1)])).toBe(
      [
        'The rule did not apply 1 exception item because it applies to rule result fields, which only ES|QL rules have:',
        '- "Item 1" (item_1) in list list_1',
      ].join('\n')
    );
  });

  it('names every ignored item in one warning', () => {
    expect(buildIgnoredExceptionItemsWarning([buildItem(1), buildItem(2)])).toBe(
      [
        'The rule did not apply 2 exception items because they apply to rule result fields, which only ES|QL rules have:',
        '- "Item 1" (item_1) in list list_1',
        '- "Item 2" (item_2) in list list_2',
      ].join('\n')
    );
  });

  it('names the first 5 items and counts the others', () => {
    const warning = buildIgnoredExceptionItemsWarning([1, 2, 3, 4, 5, 6, 7].map(buildItem));
    expect(warning?.split('\n').slice(-2)).toEqual([
      '- "Item 5" (item_5) in list list_5',
      'and 2 more',
    ]);
    expect(warning).not.toContain('Item 6');
    expect(warning).toContain('did not apply 7 exception items');
  });

  it('names the first 5 items and counts the sixth as 1 more', () => {
    const warning = buildIgnoredExceptionItemsWarning([1, 2, 3, 4, 5, 6].map(buildItem));
    expect(warning).not.toContain('Item 6');
    expect(warning?.split('\n').slice(-1)).toEqual(['and 1 more']);
  });
});

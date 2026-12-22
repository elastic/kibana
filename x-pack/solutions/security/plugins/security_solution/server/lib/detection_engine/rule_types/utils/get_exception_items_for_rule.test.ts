/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExceptionListItemSchemaMock } from '@kbn/lists-plugin/common/schemas/response/exception_list_item_schema.mock';

import { getExceptionItemsForRule } from './get_exception_items_for_rule';

describe('getExceptionItemsForRule', () => {
  const startedAt = new Date('2026-12-21T10:00:00.000Z');
  const legacyItem = getExceptionListItemSchemaMock({ item_id: 'legacy' });
  const columnsItem = {
    ...getExceptionListItemSchemaMock({ item_id: 'columns' }),
    applies_to: 'rule_result_fields' as const,
  };
  const items = [legacyItem, columnsItem];

  it('gives an ES|QL rule the items on the source documents and the items on the output columns apart', () => {
    expect(getExceptionItemsForRule({ items, isEsqlRule: true, startedAt })).toEqual({
      sourceItems: [legacyItem],
      outputColumnItems: [columnsItem],
      ignoredItems: [],
    });
  });

  it('does not give another rule type the items that apply to the rule result fields, and returns them as ignored', () => {
    expect(getExceptionItemsForRule({ items, isEsqlRule: false, startedAt })).toEqual({
      sourceItems: [legacyItem],
      outputColumnItems: [],
      ignoredItems: [columnsItem],
    });
  });

  it('gives another rule type every item that does not say what it applies to, as it always did', () => {
    expect(getExceptionItemsForRule({ items: [legacyItem], isEsqlRule: false, startedAt })).toEqual(
      {
        sourceItems: [legacyItem],
        outputColumnItems: [],
        ignoredItems: [],
      }
    );
  });

  it('does not return an item that expired before the execution started as ignored, so that it adds no warning', () => {
    const expired = { ...columnsItem, item_id: 'expired', expire_time: '2026-11-01T00:00:00.000Z' };
    const notExpired = {
      ...columnsItem,
      item_id: 'not-expired',
      expire_time: '2027-01-01T00:00:00.000Z',
    };

    expect(
      getExceptionItemsForRule({ items: [expired, notExpired], isEsqlRule: false, startedAt })
    ).toEqual({ sourceItems: [], outputColumnItems: [], ignoredItems: [notExpired] });
  });

  it('leaves the expired items of an ES|QL rule to the executor, which removes them', () => {
    const expired = { ...columnsItem, item_id: 'expired', expire_time: '2026-11-01T00:00:00.000Z' };

    expect(getExceptionItemsForRule({ items: [expired], isEsqlRule: true, startedAt })).toEqual({
      sourceItems: [],
      outputColumnItems: [expired],
      ignoredItems: [],
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EXCEPTION_APPLIES_TO_VALUES } from '../rule_result_fields';

import {
  CreateExceptionListItemRequestBody,
  CreateRuleExceptionListItemProps,
  ExceptionListItem,
  ExceptionListItemAppliesTo,
  UpdateExceptionListItemRequestBody,
} from '.';

const entry = { type: 'match', field: 'target_host', operator: 'included', value: 'dc-01' };

const createBody = {
  description: 'item',
  entries: [entry],
  list_id: 'list-1',
  name: 'item',
  type: 'simple',
};

describe('applies_to of the exceptions API', () => {
  it('has the values of the shared constants', () => {
    expect([ExceptionListItemAppliesTo.value]).toEqual([...EXCEPTION_APPLIES_TO_VALUES]);
  });

  describe('creating an item', () => {
    it.each(['rule_result_fields'])('accepts applies_to %s', (appliesTo) => {
      const parsed = CreateExceptionListItemRequestBody.parse({
        ...createBody,
        applies_to: appliesTo,
      });
      expect(parsed).toEqual(expect.objectContaining({ applies_to: appliesTo }));
    });

    it('does not write applies_to when the body does not have it, so the item stays as it is today', () => {
      const parsed = CreateExceptionListItemRequestBody.parse({
        ...createBody,
        entries: [entry],
      });
      expect(parsed).not.toHaveProperty('applies_to');
    });

    it('rejects an applies_to that does not exist', () => {
      expect(
        CreateExceptionListItemRequestBody.safeParse({
          ...createBody,
          applies_to: 'esql_output_column',
        }).success
      ).toBe(false);
    });
  });

  it('accepts applies_to when updating an item', () => {
    const { list_id: listId, ...rest } = createBody;
    const parsed = UpdateExceptionListItemRequestBody.parse({
      ...rest,
      applies_to: 'rule_result_fields',
      item_id: 'item-1',
    });
    expect(parsed).toEqual(expect.objectContaining({ applies_to: 'rule_result_fields' }));
    expect(listId).toBe('list-1');
  });

  it('accepts a null applies_to when updating an item, to apply it to the source document fields', () => {
    const { list_id: _listId, ...rest } = createBody;
    const parsed = UpdateExceptionListItemRequestBody.parse({
      ...rest,
      applies_to: null,
      item_id: 'item-1',
    });
    expect(parsed).toEqual(expect.objectContaining({ applies_to: null }));
  });

  it('rejects a null applies_to when creating an item', () => {
    expect(
      CreateExceptionListItemRequestBody.safeParse({ ...createBody, applies_to: null }).success
    ).toBe(false);
  });

  it('accepts applies_to when creating an item for a rule', () => {
    const { list_id: _listId, ...rest } = createBody;
    expect(
      CreateRuleExceptionListItemProps.parse({ ...rest, applies_to: 'rule_result_fields' })
    ).toEqual(expect.objectContaining({ applies_to: 'rule_result_fields' }));
    expect(CreateRuleExceptionListItemProps.parse(rest)).not.toHaveProperty('applies_to');
  });

  it('returns an item with and without applies_to', () => {
    const item = {
      id: '1',
      item_id: 'item-1',
      list_id: 'list-1',
      type: 'simple',
      name: 'item',
      description: 'item',
      entries: createBody.entries,
      namespace_type: 'single',
      comments: [],
      tie_breaker_id: 'tie-breaker',
      created_at: '2026-10-01T00:00:00.000Z',
      created_by: 'elastic',
      updated_at: '2026-10-01T00:00:00.000Z',
      updated_by: 'elastic',
    };
    expect(ExceptionListItem.parse(item)).not.toHaveProperty('applies_to');
    expect(ExceptionListItem.parse({ ...item, applies_to: 'rule_result_fields' })).toEqual(
      expect.objectContaining({ applies_to: 'rule_result_fields' })
    );
  });
});

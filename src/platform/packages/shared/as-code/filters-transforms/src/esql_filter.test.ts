/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { asCodeFilterSchema } from '@kbn/as-code-filters-schema';
import { fromStoredFilter } from './from_stored_filter';
import { toStoredFilter } from './to_stored_filter';
import type { StoredFilter } from './types';

const getStoredFilter = (meta: Partial<StoredFilter['meta']> = {}): StoredFilter => ({
  meta: {
    index: 'esql-dataset-id',
    type: 'phrase',
    key: 'size_class',
    params: { query: 'large' },
    negate: false,
    disabled: false,
    kind: 'esql',
    ...meta,
  },
  query: { match_phrase: { size_class: 'large' } },
});

describe('ES|QL filters', () => {
  it('converts to the esql_condition type of the as code format', () => {
    const asCode = fromStoredFilter(getStoredFilter());

    expect(asCode).toEqual(expect.objectContaining({ type: 'esql_condition' }));
    expect(asCode).not.toHaveProperty('kind');
    expect(asCodeFilterSchema.safeParse(asCode).success).toBe(true);
  });

  it('keeps the ES|QL kind when converting back to a stored filter', () => {
    const stored = toStoredFilter(fromStoredFilter(getStoredFilter())!);

    expect(stored?.meta.kind).toBe('esql');
  });

  it('converts the exists and several values filters too', () => {
    const exists = getStoredFilter({ type: 'exists', params: undefined });
    exists.query = { exists: { field: 'size_class' } };
    const phrases = getStoredFilter({ type: 'phrases', params: ['large', 'small'] });
    phrases.query = {
      bool: {
        should: [
          { match_phrase: { size_class: 'large' } },
          { match_phrase: { size_class: 'small' } },
        ],
        minimum_should_match: 1,
      },
    };

    [exists, phrases].forEach((filter) => {
      const asCode = fromStoredFilter(filter);

      expect(asCode).toEqual(expect.objectContaining({ type: 'esql_condition' }));
      expect(toStoredFilter(asCode!)?.meta.kind).toBe('esql');
    });
  });

  it('keeps the dataset, the label and the negation when converting back and forth', () => {
    const asCode = {
      type: 'esql_condition' as const,
      data_view_id: 'esql-dataset-id',
      label: 'Big ones',
      negate: true,
      condition: { field: 'size_class', operator: 'is' as const, value: 'large' },
    };

    const stored = toStoredFilter(asCode)!;

    expect(stored.meta).toEqual(
      expect.objectContaining({ kind: 'esql', index: 'esql-dataset-id', alias: 'Big ones' })
    );
    expect(stored.meta.negate).toBe(true);
    // like for the other conditions, the negation is also read into the condition
    expect(fromStoredFilter(stored)).toEqual({
      type: 'esql_condition',
      data_view_id: 'esql-dataset-id',
      label: 'Big ones',
      negate: true,
      condition: { field: 'size_class', operator: 'is', value: 'large', negate: true },
    });
  });

  it('does not convert other filters to the ES|QL type', () => {
    const { kind, ...meta } = getStoredFilter().meta;
    const asCode = fromStoredFilter({ ...getStoredFilter(), meta });

    expect(asCode).toEqual(expect.objectContaining({ type: 'condition' }));
    expect(toStoredFilter(asCode!)?.meta).not.toHaveProperty('kind');
  });

  it('only converts condition filters to the ES|QL type, the other types are DSL ones', () => {
    const custom: StoredFilter = {
      meta: { type: 'custom', kind: 'esql' },
      query: { bool: { filter: [{ term: { host: 'a' } }] } },
    };

    const asCode = fromStoredFilter(custom);

    expect(asCode).toEqual(expect.objectContaining({ type: 'dsl' }));
    expect(asCodeFilterSchema.safeParse(asCode).success).toBe(true);
  });

  describe('schema', () => {
    const getEsqlCondition = (condition: Record<string, unknown>) => ({
      type: 'esql_condition',
      condition,
    });

    it.each([
      ['is', { field: 'size', operator: 'is', value: 'big' }],
      ['is_one_of', { field: 'size', operator: 'is_one_of', value: ['a', 'b'] }],
      ['exists', { field: 'size', operator: 'exists' }],
    ])('accepts the %s operator', (_, condition) => {
      expect(asCodeFilterSchema.safeParse(getEsqlCondition(condition)).success).toBe(true);
    });

    it('rejects the range operator, as it is never applied', () => {
      const range = { field: 'size', operator: 'range', value: { gte: 1 } };

      expect(asCodeFilterSchema.safeParse(getEsqlCondition(range)).success).toBe(false);
      // a range filter on a field is still accepted
      expect(asCodeFilterSchema.safeParse({ type: 'condition', condition: range }).success).toBe(
        true
      );
    });

    it('rejects no values to match, as it would filter nothing', () => {
      const empty = { field: 'size', operator: 'is_one_of', value: [] };

      expect(asCodeFilterSchema.safeParse(getEsqlCondition(empty)).success).toBe(false);
      expect(asCodeFilterSchema.safeParse({ type: 'condition', condition: empty }).success).toBe(
        true
      );
    });

    it('does not accept the old kind property', () => {
      expect(
        asCodeFilterSchema.safeParse({
          type: 'condition',
          kind: 'esql',
          condition: { field: 'size', operator: 'is', value: 'big' },
        }).success
      ).toBe(false);
    });
  });
});

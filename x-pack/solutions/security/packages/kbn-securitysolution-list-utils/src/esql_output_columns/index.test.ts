/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ListOperatorEnum as OperatorEnum,
  ListOperatorTypeEnum as OperatorTypeEnum,
} from '@kbn/securitysolution-io-ts-list-types';

import {
  doesNotExistOperator,
  doesNotMatchOperator,
  existsOperator,
  isNotOneOfOperator,
  isNotOperator,
  isOneOfOperator,
  isOperator,
  matchesOperator,
} from '../autocomplete_operators';
import { filterExceptionItems, getNewExceptionItem } from '../helpers';
import type { BuilderEntry, CreateExceptionListItemBuilderSchema } from '../types';
import {
  ESQL_OUTPUT_COLUMN_OPERATORS,
  getDefaultEsqlOutputColumnEntry,
  getEntryOnEsqlOutputColumnFieldChange,
  getEntryOnEsqlOutputColumnOperatorChange,
  getEntryOnEsqlOutputColumnValueChange,
  getEsqlOutputColumnOperator,
  isEsqlOutputColumnEntryComplete,
} from '.';

const matchEntry = (overrides: Record<string, unknown> = {}): BuilderEntry =>
  ({
    field: 'target_host',
    id: 'entry-1',
    operator: OperatorEnum.INCLUDED,
    type: OperatorTypeEnum.MATCH,
    value: 'dc-01',
    ...overrides,
  } as BuilderEntry);

describe('the entries of an item that applies to the ES|QL output columns', () => {
  describe('operators', () => {
    it('offers the operators that the end of the query supports, and no value list or nested operator', () => {
      expect(ESQL_OUTPUT_COLUMN_OPERATORS).toEqual([
        isOperator,
        isNotOperator,
        isOneOfOperator,
        isNotOneOfOperator,
        matchesOperator,
        doesNotMatchOperator,
        existsOperator,
        doesNotExistOperator,
      ]);
    });

    it('finds the operator of an entry', () => {
      expect(getEsqlOutputColumnOperator(matchEntry())).toBe(isOperator);
      expect(getEsqlOutputColumnOperator(matchEntry({ operator: OperatorEnum.EXCLUDED }))).toBe(
        isNotOperator
      );
      expect(
        getEsqlOutputColumnOperator(
          matchEntry({ type: OperatorTypeEnum.WILDCARD, operator: OperatorEnum.EXCLUDED })
        )
      ).toBe(doesNotMatchOperator);
    });
  });

  describe('changing an entry', () => {
    it('changes the field and nothing else', () => {
      expect(getEntryOnEsqlOutputColumnFieldChange(matchEntry(), 'risk')).toEqual(
        matchEntry({ field: 'risk' })
      );
    });

    it('keeps the value when the operator changes to one of the same shape', () => {
      expect(getEntryOnEsqlOutputColumnOperatorChange(matchEntry(), isNotOperator)).toEqual(
        matchEntry({ operator: OperatorEnum.EXCLUDED })
      );
    });

    it('clears the value when the new operator has another shape', () => {
      const updated = getEntryOnEsqlOutputColumnOperatorChange(
        matchEntry({ value: '10.0.0.1' }),
        matchesOperator
      );
      expect(updated).toMatchObject({ type: 'wildcard', operator: 'included', value: '' });
    });

    it('turns an is entry into an is one of entry with an empty list, and back with an empty value', () => {
      const oneOf = getEntryOnEsqlOutputColumnOperatorChange(matchEntry(), isOneOfOperator);
      expect(oneOf).toMatchObject({ type: 'match_any', value: [] });
      expect(getEntryOnEsqlOutputColumnOperatorChange(oneOf, isOperator)).toMatchObject({
        type: 'match',
        value: '',
      });
    });

    it('drops the value of an exists entry', () => {
      const updated = getEntryOnEsqlOutputColumnOperatorChange(matchEntry(), existsOperator);
      expect(updated).toEqual({
        field: 'target_host',
        id: 'entry-1',
        operator: 'included',
        type: 'exists',
      });
    });

    it('sets a value for each entry type', () => {
      expect(getEntryOnEsqlOutputColumnValueChange(matchEntry(), 'dc-02')).toMatchObject({
        type: 'match',
        value: 'dc-02',
      });
      expect(
        getEntryOnEsqlOutputColumnValueChange(
          matchEntry({ type: OperatorTypeEnum.MATCH_ANY, value: [] }),
          ['a', 'b']
        )
      ).toMatchObject({ type: 'match_any', value: ['a', 'b'] });
      expect(
        getEntryOnEsqlOutputColumnValueChange(
          matchEntry({ type: OperatorTypeEnum.WILDCARD, value: '' }),
          'dc-*'
        )
      ).toMatchObject({ type: 'wildcard', value: 'dc-*' });
    });

    it('keeps the id and the operator when the value changes', () => {
      expect(
        getEntryOnEsqlOutputColumnValueChange(
          matchEntry({ operator: OperatorEnum.EXCLUDED }),
          '10.0.0.1'
        )
      ).toMatchObject({ id: 'entry-1', operator: 'excluded' });
    });

    it('starts with an empty is entry', () => {
      const entry = getDefaultEsqlOutputColumnEntry();
      expect(entry).toMatchObject({ field: '', operator: 'included', type: 'match', value: '' });
    });
  });

  describe('isEsqlOutputColumnEntryComplete', () => {
    it('is true for an entry with a field and a value', () => {
      expect(isEsqlOutputColumnEntryComplete(matchEntry())).toBe(true);
    });

    it.each([
      ['no field', { field: '' }],
      ['a blank field', { field: '  ' }],
      ['no value', { value: '' }],
      ['a blank value', { value: '   ' }],
      ['an empty list', { type: OperatorTypeEnum.MATCH_ANY, value: [] }],
      ['a blank value in the list', { type: OperatorTypeEnum.MATCH_ANY, value: ['a', ' '] }],
    ])('is false for an entry with %s', (_, overrides) => {
      expect(isEsqlOutputColumnEntryComplete(matchEntry(overrides))).toBe(false);
    });

    it('does not need a value for an exists entry', () => {
      expect(
        isEsqlOutputColumnEntryComplete(
          matchEntry({ type: OperatorTypeEnum.EXISTS, value: undefined })
        )
      ).toBe(true);
    });

    it('is false for a nested or a list entry', () => {
      expect(
        isEsqlOutputColumnEntryComplete({
          field: 'a',
          id: 'n',
          type: OperatorTypeEnum.NESTED,
          entries: [],
        } as unknown as BuilderEntry)
      ).toBe(false);
      expect(
        isEsqlOutputColumnEntryComplete(
          matchEntry({ type: OperatorTypeEnum.LIST, list: { id: 'l', type: 'ip' } })
        )
      ).toBe(false);
    });
  });

  describe('the item', () => {
    const item = (
      appliesTo: 'esql_output_columns' | undefined
    ): CreateExceptionListItemBuilderSchema => ({
      ...getNewExceptionItem({
        listId: 'list-1',
        name: 'item',
        namespaceType: 'single',
        appliesTo,
      }),
      entries: [matchEntry({ id: 'a' }), matchEntry({ id: 'b', field: '' })],
    });

    it('is created without applies_to for the source documents, as every item is today', () => {
      expect(
        getNewExceptionItem({ listId: 'l', name: 'n', namespaceType: 'single' })
      ).not.toHaveProperty('applies_to');
      expect(
        getNewExceptionItem({
          listId: 'l',
          name: 'n',
          namespaceType: 'single',
          appliesTo: 'source_documents' as const,
        })
      ).not.toHaveProperty('applies_to');
    });

    it('is created with applies_to for the ES|QL output columns', () => {
      expect(item('esql_output_columns')).toHaveProperty('applies_to', 'esql_output_columns');
    });

    it('keeps only the complete entries of an item on the ES|QL output columns', () => {
      const [filtered] = filterExceptionItems([item('esql_output_columns')]);
      expect(filtered).toHaveProperty('applies_to', 'esql_output_columns');
      expect(filtered.entries).toHaveLength(1);
      expect(filtered.entries[0]).toMatchObject({ field: 'target_host' });
    });

    it('drops the item when none of its entries is complete', () => {
      expect(
        filterExceptionItems([
          { ...item('esql_output_columns'), entries: [matchEntry({ field: '' })] },
        ])
      ).toEqual([]);
    });
  });
});

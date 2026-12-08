/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import type { ExceptionAppliesTo } from '@kbn/securitysolution-exceptions-common/esql_output_columns';

import type { Rule } from '../../rule_management/logic/types';
import { useEsqlQueryColumns } from '../../rule_creation/logic/esql_query_columns';
import { useEsqlOutputColumnOptions } from './use_esql_output_column_options';

jest.mock('../../rule_creation/logic/esql_query_columns');

const useEsqlQueryColumnsMock = useEsqlQueryColumns as jest.Mock;

const COMPUTED: ExceptionAppliesTo = 'esql_output_columns';
const QUERY = 'FROM logs-* METADATA _id | EVAL risk = "low"';

const column = (name: string, esType?: string): DatatableColumn =>
  ({ id: name, name, meta: { type: 'string', esType } } as DatatableColumn);

const esqlRule = { type: 'esql', query: QUERY } as unknown as Rule;
const queryRule = { type: 'query', query: 'host.name: *' } as unknown as Rule;

const renderOptions = (rules: Rule[] | null, appliesTo: ExceptionAppliesTo | undefined) =>
  renderHook(() => useEsqlOutputColumnOptions({ rules, appliesTo })).result.current;

describe('useEsqlOutputColumnOptions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useEsqlQueryColumnsMock.mockReturnValue({
      columns: [
        column('risk', 'keyword'),
        column('count', 'long'),
        column('location', 'geo_point'),
      ],
      isLoading: false,
    });
  });

  it('returns the columns of the query of the only rule, with their ES|QL type', () => {
    const { options, isLoading } = renderOptions([esqlRule], COMPUTED);

    expect(useEsqlQueryColumnsMock).toHaveBeenCalledWith(QUERY);
    expect(isLoading).toBe(false);
    expect(options).toEqual([
      { name: 'risk', type: 'keyword', supported: true },
      { name: 'count', type: 'long', supported: true },
      { name: 'location', type: 'geo_point', supported: false },
    ]);
  });

  it('marks a column without a type as not supported', () => {
    useEsqlQueryColumnsMock.mockReturnValue({ columns: [column('x')], isLoading: false });

    expect(renderOptions([esqlRule], COMPUTED).options).toEqual([
      { name: 'x', type: undefined, supported: false },
    ]);
  });

  it('reports that the columns load', () => {
    useEsqlQueryColumnsMock.mockReturnValue({ columns: [], isLoading: true });

    expect(renderOptions([esqlRule], COMPUTED)).toEqual({ options: [], isLoading: true });
  });

  it('returns no options when the columns cannot be read', () => {
    useEsqlQueryColumnsMock.mockReturnValue({ columns: [], isLoading: false });

    expect(renderOptions([esqlRule], COMPUTED)).toEqual({ options: [], isLoading: false });
  });

  it.each<[string, Rule[] | null, ExceptionAppliesTo | undefined]>([
    ['there are no rules', null, 'esql_output_columns'],
    ['there are no rules in the list', [], 'esql_output_columns'],
    ['there are several rules', [esqlRule, esqlRule], 'esql_output_columns'],
    ['the rule is not an ES|QL rule', [queryRule], 'esql_output_columns'],
    ['the item applies to the source documents', [esqlRule], 'source_documents'],
    ['the item does not say what it applies to', [esqlRule], undefined],
  ])('makes no request and returns nothing when %s', (_, rules, appliesTo) => {
    useEsqlQueryColumnsMock.mockReturnValue({
      columns: [column('risk', 'keyword')],
      isLoading: true,
    });

    expect(renderOptions(rules, appliesTo)).toEqual({ options: undefined, isLoading: false });
    expect(useEsqlQueryColumnsMock).toHaveBeenCalledWith('');
  });
});

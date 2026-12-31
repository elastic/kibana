/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLControlVariable } from '@kbn/esql-types';
import { ESQLVariableType } from '@kbn/esql-types';
import { dataService } from '../../../services/kibana_services';
import { setStubKibanaServices } from '../../../services/mocks';
import { getESQLSingleColumnValues } from '../../../../common/options_list';
import { getEsqlColumnName, haveSameVariableKeys } from './esql_column_name';

jest.mock('../../../../common/options_list', () => {
  const fn = jest.fn();
  return {
    getESQLSingleColumnValues: Object.assign(fn, {
      isSuccess: (result: unknown) => !!result && 'column' in (result as Record<string, unknown>),
    }),
  };
});

const variable = (key: string, value: string | number = 'x'): ESQLControlVariable => ({
  key,
  value,
  type: ESQLVariableType.VALUES,
});

describe('getEsqlColumnName', () => {
  const mockGetValues = getESQLSingleColumnValues as unknown as jest.Mock;
  const timeRange = { from: 'now-15m', to: 'now' };

  beforeAll(() => {
    setStubKibanaServices();
  });

  beforeEach(() => {
    mockGetValues.mockReset();
    jest.spyOn(dataService.query.timefilter.timefilter, 'getTime').mockReturnValue(timeRange);
  });

  it('does not run anything without a query', async () => {
    expect(await getEsqlColumnName(undefined, [])).toEqual({});
    expect(await getEsqlColumnName('', [])).toEqual({});
    expect(mockGetValues).not.toHaveBeenCalled();
  });

  it('returns the name of the column of the query', async () => {
    mockGetValues.mockResolvedValue({ values: [], column: { name: 'host', type: 'keyword' } });

    expect(await getEsqlColumnName('FROM logs | KEEP host', [])).toEqual({ fieldName: 'host' });
  });

  it('only asks for the column, on a line of its own, with the variables and the time range', async () => {
    mockGetValues.mockResolvedValue({ values: [], column: { name: 'host', type: 'keyword' } });
    const esqlVariables = [variable('region')];

    // a line comment at the end of the query must not swallow the limit
    await getEsqlColumnName('FROM logs | KEEP host // the hosts', esqlVariables);

    expect(mockGetValues).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'FROM logs | KEEP host // the hosts\n| LIMIT 0',
        esqlVariables,
        timeRange,
        search: dataService.search,
      })
    );
  });

  it('returns the first error of a query that fails', async () => {
    const firstError = new Error('Unknown column [missing]');
    mockGetValues.mockResolvedValue({ errors: [firstError, new Error('second')] });

    expect(await getEsqlColumnName('FROM logs | KEEP missing', [])).toEqual({
      error: firstError,
    });
  });

  it('returns the error of a search that throws', async () => {
    const error = new Error('Network failure');
    mockGetValues.mockRejectedValue(error);

    expect(await getEsqlColumnName('FROM logs | KEEP host', [])).toEqual({ error });
  });
});

describe('haveSameVariableKeys', () => {
  it.each([
    ['both are empty', [], []],
    ['the keys are the same', [variable('a'), variable('b')], [variable('a'), variable('b')]],
    [
      'the keys are in another order',
      [variable('a'), variable('b')],
      [variable('b'), variable('a')],
    ],
    ['only the values differ', [variable('a', 'x')], [variable('a', 'y')]],
  ])('is true when %s', (_, prev, next) => {
    expect(haveSameVariableKeys(prev, next)).toBe(true);
  });

  it.each([
    ['there is a new variable', [variable('a')], [variable('a'), variable('b')]],
    ['a variable is gone', [variable('a'), variable('b')], [variable('a')]],
    ['a key changed', [variable('a')], [variable('b')]],
  ])('is false when %s', (_, prev, next) => {
    expect(haveSameVariableKeys(prev, next)).toBe(false);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getCachedQueryColumns } from '@kbn/esql-language';
import { getQuerySteps } from '@kbn/esql-utils';
import { getStepColumnChanges } from './column_changes';

jest.mock('@kbn/esql-language', () => ({
  ...jest.requireActual('@kbn/esql-language'),
  getCachedQueryColumns: jest.fn(),
}));

const steps = getQuerySteps('FROM logs | STATS c = COUNT(*) BY host | LIMIT 5');

const mockColumns = (columnsByQuery: Record<string, string[]>) =>
  jest
    .mocked(getCachedQueryColumns)
    .mockImplementation(async (query) => columnsByQuery[query.trim()]);

describe('getStepColumnChanges', () => {
  it('tells which columns the step adds and removes', async () => {
    mockColumns({
      'FROM logs': ['host', 'message'],
      'FROM logs | STATS c = COUNT(*) BY host': ['c', 'host'],
    });

    expect(await getStepColumnChanges(steps, 1)).toEqual({ added: ['c'], removed: ['message'] });
  });

  it('is undefined for the first step, which has nothing before it', async () => {
    mockColumns({ 'FROM logs': ['host'] });

    expect(await getStepColumnChanges(steps, 0)).toBeUndefined();
  });

  it('is undefined when the columns of either step are not known', async () => {
    mockColumns({ 'FROM logs': ['host'] });

    expect(await getStepColumnChanges(steps, 1)).toBeUndefined();
  });
});

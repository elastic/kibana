/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { renderHook } from '@testing-library/react';
import type { CoreStart } from '@kbn/core/public';
import type { FavoritesClient } from '@kbn/content-management-favorites-public';
import { getESQLSourcesByName } from '@kbn/esql-utils';
import type { StarredQueryMetadata } from '../editor_footer/esql_starred_queries_service';
import { useMemoizedCaches } from './use_memoized_caches';

jest.mock('@kbn/esql-utils', () => ({
  ...jest.requireActual('@kbn/esql-utils'),
  getESQLSourcesByName: jest.fn(),
}));

const getESQLSourcesByNameMock = jest.mocked(getESQLSourcesByName);
const core = { http: {} } as CoreStart;
const logs = [{ name: 'logs', hidden: false }];

const renderCaches = (code = 'FROM logs') =>
  renderHook(() =>
    useMemoizedCaches({
      code,
      core,
      favoritesClient: {} as FavoritesClient<StarredQueryMetadata>,
      pickerProjectRouting: '_alias:_origin',
    })
  ).result.current.caches;

describe('useMemoizedCaches sourcesByName', () => {
  beforeEach(() => {
    getESQLSourcesByNameMock.mockReset();
  });

  it('asks once for the same names, with the project routing of the editor', async () => {
    getESQLSourcesByNameMock.mockResolvedValue(logs);
    const { sourcesByName } = renderCaches();
    const { signal } = new AbortController();

    const first = sourcesByName(['logs', 'metrics'], core.http, undefined, signal);
    const second = sourcesByName(['logs', 'metrics'], core.http, undefined, signal);

    expect(second).toBe(first);
    expect(await first.result).toBe(logs);
    expect(getESQLSourcesByNameMock).toHaveBeenCalledTimes(1);
    expect(getESQLSourcesByNameMock).toHaveBeenCalledWith({
      core: { http: core.http },
      names: ['logs', 'metrics'],
      getLicense: undefined,
      signal,
      projectRouting: '_alias:_origin',
    });
  });

  it('asks separately for other names', () => {
    getESQLSourcesByNameMock.mockResolvedValue(logs);
    const { sourcesByName } = renderCaches();

    sourcesByName(['logs'], core.http, undefined);
    sourcesByName(['metrics'], core.http, undefined);

    expect(getESQLSourcesByNameMock).toHaveBeenCalledTimes(2);
  });

  it('prefers the project routing that the query sets', () => {
    getESQLSourcesByNameMock.mockResolvedValue(logs);
    const { sourcesByName } = renderCaches('SET project_routing = "_alias:other"; FROM logs');

    sourcesByName(['logs'], core.http, undefined);

    expect(getESQLSourcesByNameMock).toHaveBeenCalledWith(
      expect.objectContaining({ projectRouting: '_alias:other' })
    );
  });

  it('asks again after a request that failed', async () => {
    getESQLSourcesByNameMock.mockRejectedValueOnce(new Error('failed')).mockResolvedValue(logs);
    const { sourcesByName } = renderCaches();

    await expect(sourcesByName(['logs'], core.http, undefined).result).rejects.toThrow('failed');

    expect(await sourcesByName(['logs'], core.http, undefined).result).toBe(logs);
    expect(getESQLSourcesByNameMock).toHaveBeenCalledTimes(2);
  });
});

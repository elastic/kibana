/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of, throwError } from 'rxjs';
import type { IEsSearchRequest } from '@kbn/search-types';
import type { ISearchStart } from '@kbn/data-plugin/public';
import { createFetchData } from './fetch_data';

const request = { params: { index: ['logs-*'] } } as IEsSearchRequest;

describe('createFetchData', () => {
  const search = jest.fn();
  const searchService = { search } as unknown as ISearchStart;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resolves with the raw response of the last search response', async () => {
    search.mockReturnValue(
      of({ rawResponse: { partial: true } }, { rawResponse: { aggregations: {} } })
    );

    await expect(createFetchData(searchService, request)).resolves.toEqual({ aggregations: {} });
  });

  it('forwards the abort signal to the search, so the search can be cancelled', async () => {
    search.mockReturnValue(of({ rawResponse: {} }));
    const { signal } = new AbortController();

    await createFetchData(searchService, request, signal);

    expect(search).toHaveBeenCalledWith(request, { abortSignal: signal });
  });

  it('rejects when the search errors, for example when it is aborted', async () => {
    const error = new Error('aborted');
    search.mockReturnValue(throwError(() => error));

    await expect(createFetchData(searchService, request)).rejects.toBe(error);
  });
});

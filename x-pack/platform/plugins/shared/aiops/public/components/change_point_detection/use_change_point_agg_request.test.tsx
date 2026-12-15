/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { useCancellableSearch } from '@kbn/ml-cancellable-search';
import { useAiopsAppContext } from '../../hooks/use_aiops_app_context';
import { useDataSource } from '../../hooks/use_data_source';
import { useReload } from '../../hooks/use_reload';
import type { ChangePointDetectionRequestParams } from './change_point_detection_context';
import { useChangePointResults } from './use_change_point_agg_request';

jest.mock('../../hooks/use_aiops_app_context');
jest.mock('@kbn/ml-cancellable-search');
jest.mock('../../hooks/use_data_source');
jest.mock('../../hooks/use_reload');

const runRequest = jest.fn();
const cancelRequest = jest.fn();
const addError = jest.fn();
const data = dataPluginMock.createStartContract();

describe('useChangePointResults', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    jest.mocked(useAiopsAppContext).mockReturnValue({
      data,
      notifications: { toasts: { addError } },
    } as unknown as ReturnType<typeof useAiopsAppContext>);
    jest.mocked(useCancellableSearch).mockReturnValue({
      runRequest,
      cancelRequest,
      isLoading: false,
    });
    jest.mocked(useDataSource).mockReturnValue({
      dataView: {
        getIndexPattern: () => 'logs-*',
        timeFieldName: '@timestamp',
      },
    } as unknown as ReturnType<typeof useDataSource>);
    jest.mocked(useReload).mockReturnValue({ refreshTimestamp: 1 } as ReturnType<typeof useReload>);
  });

  it('stops loading and shows a toast when the search fails', async () => {
    const searchError = new Error('search failed');
    runRequest.mockRejectedValueOnce(searchError);

    const requestParams: ChangePointDetectionRequestParams = {
      fieldConfigs: [],
      interval: '1h',
      query: { query: '', language: 'kuery' },
      filters: [],
    };
    const query = {};
    const { result } = renderHook(() =>
      useChangePointResults({ fn: 'avg', metricField: 'bytes' }, requestParams, query, 10000)
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(addError).toHaveBeenCalledWith(searchError, expect.any(Object));
    expect(useCancellableSearch).toHaveBeenCalledWith(data, undefined);
  });

  it('passes the search session and fetches once on refresh with a new one', async () => {
    const context = {
      data,
      notifications: { toasts: { addError } },
      searchSessionId: 'first-session',
    } as unknown as ReturnType<typeof useAiopsAppContext>;
    jest.mocked(useAiopsAppContext).mockReturnValue(context);
    runRequest.mockResolvedValue(null);

    const requestParams: ChangePointDetectionRequestParams = {
      fieldConfigs: [],
      interval: '1h',
      query: { query: '', language: 'kuery' },
      filters: [],
    };
    const query = {};
    const { rerender } = renderHook(() =>
      useChangePointResults({ fn: 'avg', metricField: 'bytes' }, requestParams, query, 10000)
    );
    expect(runRequest).toHaveBeenLastCalledWith(expect.any(Object), { sessionId: 'first-session' });

    // On a dashboard refresh the new session arrives one render before the refresh timestamp
    context.searchSessionId = 'second-session';
    rerender();
    jest.mocked(useReload).mockReturnValue({ refreshTimestamp: 2 } as ReturnType<typeof useReload>);
    rerender();

    await waitFor(() => expect(runRequest).toHaveBeenCalledTimes(2));
    expect(runRequest).toHaveBeenLastCalledWith(expect.any(Object), {
      sessionId: 'second-session',
    });
  });
});

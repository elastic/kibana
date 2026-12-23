/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import type { ListKiConnectionsResponse } from '../../../common/http_api/knowledge_indicators';
import { useKiConnections } from './use_ki_connections';

const renderUseKiConnections = (
  core: CoreStart,
  args: { aiIndexId: string; kiId: string; enabled?: boolean }
) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
      KibanaContextProvider,
      { services: core },
      React.createElement(QueryClientProvider, { client: queryClient }, children)
    );

  return renderHook(() => useKiConnections(args), { wrapper });
};

describe('useKiConnections', () => {
  it('does not fetch until enabled', () => {
    const core = coreMock.createStart();

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      enabled: false,
    });

    expect(core.http.get).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.truncated).toBe(false);
  });

  it('returns the connections of the KI when enabled', async () => {
    const core = coreMock.createStart();
    const response: ListKiConnectionsResponse = {
      connections: [
        {
          relationship: { id: 'rel-1', index: 'ai-index-idx-sample-ki' },
          relation: 'hosts',
          ki: { id: 'ki-2', type: 'entity.service' },
        },
      ],
      truncated: true,
    };
    jest.mocked(core.http.get).mockResolvedValue(response);

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
    });

    await waitFor(() => expect(result.current.isLoading).toBe(true));
    await waitFor(() => expect(result.current.connections).toEqual(response.connections));
    expect(result.current.truncated).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(core.http.get).toHaveBeenCalledWith(
      '/internal/context_engine/ai_index/sample-ki/kis/ki-1/_connections',
      expect.objectContaining({ version: '1' })
    );
  });

  it('returns the error when the request fails', async () => {
    const core = coreMock.createStart();
    const fetchError = new Error('boom');
    jest.mocked(core.http.get).mockRejectedValue(fetchError);

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
    });

    await waitFor(() => expect(result.current.error).toBe(fetchError));
  });
});

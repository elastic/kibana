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
  args: { aiIndexId: string; kiId: string; index: string; enabled?: boolean }
) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

    renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
      enabled: false,
    });

    expect(core.http.get).not.toHaveBeenCalled();
  });

  it('does not fetch when index is empty', () => {
    const core = coreMock.createStart();

    renderUseKiConnections(core, { aiIndexId: 'sample-ki', kiId: 'ki-1', index: '' });

    expect(core.http.get).not.toHaveBeenCalled();
  });

  it('returns the connections of the KI when enabled', async () => {
    const core = coreMock.createStart();
    const response: ListKiConnectionsResponse = {
      connections: [
        {
          relationship: { id: 'rel-1', index: 'ai-index-idx-sample-ki' },
          relation: 'hosts',
          direction: 'outgoing',
          ki: { id: 'ki-2', index: 'ai-index-idx-sample-ki', type: 'entity.service' },
        },
      ],
      truncated: false,
    };
    jest.mocked(core.http.get).mockResolvedValue(response);

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
    });

    await waitFor(() => expect(result.current.connections).toEqual(response.connections));
    expect(result.current.isTruncated).toBe(false);
    expect(core.http.get).toHaveBeenCalledWith(
      '/internal/context_engine/ai_index/sample-ki/kis/ki-1/_connections',
      expect.objectContaining({ version: '1', query: { index: 'ai-index-idx-sample-ki' } })
    );
  });

  it('returns the error when the request fails', async () => {
    const core = coreMock.createStart();
    const fetchError = new Error('boom');
    jest.mocked(core.http.get).mockRejectedValue(fetchError);

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
    });

    await waitFor(() => expect(result.current.error).toBe(fetchError));
  });

  it('returns isTruncated true when the API response is truncated', async () => {
    const core = coreMock.createStart();
    const response: ListKiConnectionsResponse = {
      connections: [],
      truncated: true,
    };
    jest.mocked(core.http.get).mockResolvedValue(response);

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
    });

    await waitFor(() => expect(result.current.isTruncated).toBe(true));
  });

  it('returns isTruncated false when truncated is absent from the response', async () => {
    const core = coreMock.createStart();
    jest.mocked(core.http.get).mockResolvedValue({ connections: [] });

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
    });

    await waitFor(() => expect(result.current.connections).toEqual([]));
    expect(result.current.isTruncated).toBe(false);
  });
});

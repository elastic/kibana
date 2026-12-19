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
import type { KiConnection } from '../../../common/http_api/knowledge_indicators';
import { useKiConnections } from './use_ki_connections';

const renderUseKiConnections = (
  core: CoreStart,
  args: { aiIndexId: string; kiId: string; enabled?: boolean }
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

const connection: KiConnection = {
  relationship: { id: 'rel-1', index: 'backing-1', title: 'Elitelligence supplies Clothing' },
  relation: 'supplies',
  direction: 'outgoing',
  ki: { id: 'clothing', index: 'backing-1', status: 'active', title: 'Clothing' },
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
    expect(result.current.connections).toEqual([]);
    expect(result.current.truncated).toBe(false);
  });

  it('fetches the connections of the KI', async () => {
    const core = coreMock.createStart();
    (core.http.get as jest.Mock).mockResolvedValue({
      connections: [connection],
      truncated: true,
    });

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
    });

    await waitFor(() => expect(result.current.connections).toEqual([connection]));
    expect(result.current.truncated).toBe(true);
    expect(core.http.get).toHaveBeenCalledWith(
      '/internal/context_engine/ai_index/sample-ki/kis/ki-1/_connections',
      expect.objectContaining({ version: '1' })
    );
  });

  it('surfaces request errors on the hook result', async () => {
    const core = coreMock.createStart();
    const requestError = new Error('boom');
    (core.http.get as jest.Mock).mockRejectedValue(requestError);

    const { result } = renderUseKiConnections(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
    });

    await waitFor(() => expect(result.current.error).toBe(requestError));
    expect(result.current.connections).toEqual([]);
  });
});

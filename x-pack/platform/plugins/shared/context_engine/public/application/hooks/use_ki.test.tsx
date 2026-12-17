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
import { KI_LIFECYCLE_STATUSES } from '../../../common/step_types/ki';
import { useKi } from './use_ki';

interface UseKiTestArgs {
  aiIndexId: string;
  kiId: string;
  index: string;
  enabled?: boolean;
  retry?: number;
}

const renderUseKi = (core: CoreStart, args: UseKiTestArgs, queryRetry: number | false = false) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: queryRetry } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
      KibanaContextProvider,
      { services: core },
      React.createElement(QueryClientProvider, { client: queryClient }, children)
    );

  return { ...renderHook(() => useKi(args), { wrapper }), queryClient };
};

describe('useKi', () => {
  it('does not fetch until enabled', () => {
    const core = coreMock.createStart();

    renderUseKi(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
      enabled: false,
    });

    expect(core.http.get).not.toHaveBeenCalled();
  });

  it('fetches the KI document when enabled', async () => {
    const core = coreMock.createStart();
    const response = {
      id: 'ki-1',
      document: { type: 'playbook', title: 'Refund playbook' },
    };
    (core.http.get as jest.Mock).mockResolvedValue(response);

    const { result } = renderUseKi(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
    });

    await waitFor(() => expect(result.current.ki).toEqual(response));
    expect(core.http.get).toHaveBeenCalledWith(
      '/internal/context_engine/ai_index/sample-ki/kis/ki-1',
      expect.objectContaining({
        version: '1',
        query: {
          index: 'ai-index-idx-sample-ki',
          lifecycle_status: [...KI_LIFECYCLE_STATUSES],
        },
      })
    );
  });

  it('surfaces request errors on the hook result', async () => {
    const core = coreMock.createStart();
    const requestError = new Error('Not found');
    (core.http.get as jest.Mock).mockRejectedValue(requestError);

    const { result } = renderUseKi(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: 'ai-index-idx-sample-ki',
    });

    await waitFor(() => {
      expect(result.current.error).toBe(requestError);
    });
    expect(result.current.ki).toBeUndefined();
  });

  it('does not fetch when index is empty', () => {
    const core = coreMock.createStart();

    renderUseKi(core, {
      aiIndexId: 'sample-ki',
      kiId: 'ki-1',
      index: '',
    });

    expect(core.http.get).not.toHaveBeenCalled();
  });

  it('forwards retry: 0 to the query so a failed request is not retried', async () => {
    const core = coreMock.createStart();
    const requestError = new Error('Server error');
    (core.http.get as jest.Mock).mockRejectedValue(requestError);

    renderUseKi(
      core,
      {
        aiIndexId: 'sample-ki',
        kiId: 'ki-1',
        index: 'ai-index-idx-sample-ki',
        retry: 0,
      },
      3
    );

    await waitFor(() => {
      expect(core.http.get).toHaveBeenCalledTimes(1);
    });
  });

  it('does not override the query client default retry when retry is omitted', async () => {
    const core = coreMock.createStart();
    const requestError = new Error('Server error');
    (core.http.get as jest.Mock).mockRejectedValue(requestError);

    renderUseKi(
      core,
      {
        aiIndexId: 'sample-ki',
        kiId: 'ki-1',
        index: 'ai-index-idx-sample-ki',
      },
      1
    );

    await waitFor(() => {
      expect(core.http.get).toHaveBeenCalledTimes(2);
    });
  });
});

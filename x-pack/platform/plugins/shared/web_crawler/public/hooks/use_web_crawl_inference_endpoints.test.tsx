/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type PropsWithChildren } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@kbn/react-query';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { WEB_CRAWL_INFERENCE_ENDPOINTS_PATH } from '../../common/constants';
import { createHttpError, createTestQueryClient, webCrawlerContextWrapper } from '../test_utils';
import { useWebCrawlInferenceEndpoints } from './use_web_crawl_inference_endpoints';

describe('useWebCrawlInferenceEndpoints', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;

  const renderEndpoints = () => {
    const queryClient = createTestQueryClient();
    const WebCrawlerContext = webCrawlerContextWrapper({ services: { http } });

    return renderHook(() => useWebCrawlInferenceEndpoints(), {
      wrapper: ({ children }: PropsWithChildren) => (
        <QueryClientProvider client={queryClient}>
          <WebCrawlerContext>{children}</WebCrawlerContext>
        </QueryClientProvider>
      ),
    });
  };

  beforeEach(() => {
    http = httpServiceMock.createStartContract();
  });

  it('has no endpoints until they arrive, then lists them in the order of the server', async () => {
    const endpoints = [
      { inferenceId: '.jina-reader', service: 'elastic' },
      { inferenceId: 'custom-jina', service: 'jinaai' },
    ];
    http.get.mockResolvedValue({ endpoints });

    const { result } = renderEndpoints();

    expect(result.current).toEqual({});
    await waitFor(() => expect(result.current).toEqual({ endpoints }));
    expect(http.get).toHaveBeenCalledWith(WEB_CRAWL_INFERENCE_ENDPOINTS_PATH);
  });

  it('reports why the endpoints cannot be listed', async () => {
    http.get.mockRejectedValue(createHttpError('Forbidden', 403));

    const { result } = renderEndpoints();

    await waitFor(() => expect(result.current).toEqual({ errorMessage: 'Forbidden' }));
  });
});

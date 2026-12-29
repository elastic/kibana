/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { WebCrawlerServices } from './types';
import { WebCrawlsPage } from './web_crawls_page';

export const renderApp = (services: WebCrawlerServices, element: HTMLElement): (() => void) => {
  const queryClient = new QueryClient();

  const root = createRoot(element);
  root.render(
    services.rendering.addContext(
      <QueryClientProvider client={queryClient}>
        <KibanaContextProvider services={services}>
          <WebCrawlsPage />
        </KibanaContextProvider>
      </QueryClientProvider>
    )
  );

  return () => {
    root.unmount();
    queryClient.clear();
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import React from 'react';
import type { PropsWithChildren } from 'react';

import { QueryClient, QueryClientProvider } from '@kbn/react-query';

/**
 * Renders a hook inside a `QueryClientProvider`, like `ContextSwitcherComponent` does at runtime.
 * Every call gets its own client, with retries disabled, so tests never share cached queries.
 */
export const renderHookWithQueryClient = <Result,>(callback: () => Result) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  return renderHook(callback, { wrapper });
};

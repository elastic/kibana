/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Context } from '@kbn/core-di-browser';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { Container } from 'inversify';
import type { PropsWithChildren } from 'react';
import React from 'react';

/**
 * A render wrapper that provides a real DI container, so `useService` resolves bindings as it does
 * in the app, plus i18n and react-query. `configure` binds the services the test needs.
 */
export const createDiTestWrapper = (configure: (container: Container) => void) => {
  const container = new Container({ defaultScope: 'Singleton' });
  configure(container);

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  const Wrapper = ({ children }: PropsWithChildren) => (
    <I18nProvider>
      <Context.Provider value={container}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </Context.Provider>
    </I18nProvider>
  );

  return { container, queryClient, Wrapper };
};

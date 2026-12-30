/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import React, { type PropsWithChildren } from 'react';
import { Provider } from 'react-redux-v7';
import { MemoryRouter } from 'react-router-dom';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { I18nProviderMock } from '@kbn/core-i18n-browser-mocks/src/i18n_context_mock';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { QueryClient } from '@kbn/react-query';
import { QueryClientProvider } from '@kbn/react-query';
import { WorkflowsUiServicesProvider } from '@kbn/workflows-ui';
import { WorkflowsContextProvider } from '../../common/context';
import { WorkflowsSecretsUiProvider } from '../../entities/secrets';
import { createMockStore } from '../../entities/workflows/store/__mocks__/store.mock';
import { createStartServicesMock, type StartServicesMock } from '../../mocks';
import { createTestQueryClient } from '../test_utils';

interface TestProviderProps {
  store?: ReturnType<typeof createMockStore>;
  queryClient?: QueryClient;
  services?: StartServicesMock;
  initialEntries?: React.ComponentProps<typeof MemoryRouter>['initialEntries'];
}

export const TestProvider: React.FC<PropsWithChildren<TestProviderProps>> = ({
  children,
  store,
  queryClient,
  services,
  initialEntries,
}) => {
  const testStore = store ?? createMockStore();
  const testQueryClient = queryClient ?? createTestQueryClient();
  const mockServices = services ?? createStartServicesMock();
  return (
    <EuiProvider colorMode="light">
      <KibanaContextProvider services={mockServices}>
        <QueryClientProvider client={testQueryClient}>
          <WorkflowsContextProvider>
            <WorkflowsUiServicesProvider services={mockServices}>
              <WorkflowsSecretsUiProvider>
                <MemoryRouter initialEntries={initialEntries}>
                  <I18nProviderMock>
                    <MockAppHeaderProvider chrome={mockServices.chrome}>
                      <Provider store={testStore}>{children}</Provider>
                    </MockAppHeaderProvider>
                  </I18nProviderMock>
                </MemoryRouter>
              </WorkflowsSecretsUiProvider>
            </WorkflowsUiServicesProvider>
          </WorkflowsContextProvider>
        </QueryClientProvider>
      </KibanaContextProvider>
    </EuiProvider>
  );
};

export const getTestProvider = (params: TestProviderProps): React.FC<PropsWithChildren> => {
  return function WithTestProviders({ children }) {
    return <TestProvider {...params}>{children}</TestProvider>;
  };
};

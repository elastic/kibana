/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { History } from 'history';
import { MockAppHeaderProvider } from '@kbn/app-header/mocks';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { coreMock } from '@kbn/core/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { ObservabilitySharedPluginStart } from '@kbn/observability-shared-plugin/public';
import { Router } from '@kbn/shared-ux-router';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { unifiedSearchPluginMock } from '@kbn/unified-search-plugin/public/mocks';
import type { StartServices } from './hooks/use_kibana';
import { createFixtureEntityInventoryApiClient } from './__fixtures__/inventory_client';
import { EntityInventoryDateRangeProvider } from './application/context/date_range_context';
import { EntityInventorySearchProvider } from './application/context/search_context';
import type {
  EntityInventoryAppPublicConfig,
  EntityInventoryAppStartDependencies,
  EntityInventoryEntityCategory,
} from './types';

const MockPageTemplate = ({ children }: { children?: React.ReactNode }) => (
  <div data-test-subj="mockPageTemplate">{children}</div>
);

export const createStartDependenciesMock = (): EntityInventoryAppStartDependencies => {
  const unifiedSearch = unifiedSearchPluginMock.createStartContract();
  unifiedSearch.ui.SearchBar = () => <div data-test-subj="mockSearchBar" />;

  const observabilityShared = {
    navigation: { PageTemplate: MockPageTemplate, registerSections: jest.fn() },
  } as unknown as ObservabilitySharedPluginStart;

  return {
    charts: chartPluginMock.createStartContract(),
    dataViews: dataViewPluginMocks.createStartContract(),
    observabilityShared,
    share: sharePluginMock.createStartContract(),
    unifiedSearch,
  };
};

/** Browser config of the app, with the time range limit on unless it is disabled. */
export const createPublicConfigMock = ({
  timeRangeLimitDisabled = false,
}: { timeRangeLimitDisabled?: boolean } = {}): EntityInventoryAppPublicConfig => ({
  timeRangeLimit: { disabled: timeRangeLimitDisabled },
});

/** Core start mock whose rendering context also supplies the chrome that `AppHeader` reads. */
export const createCoreStartMock = () => {
  const core = coreMock.createStart();
  const addContext = core.rendering.addContext.getMockImplementation();
  core.rendering.addContext.mockImplementation((element) => (
    <MockAppHeaderProvider>{addContext ? addContext(element) : element}</MockAppHeaderProvider>
  ));
  return core;
};

/** Services of the mounted app, with a fixture inventory client unless one is given. */
export const createAppServicesMock = (overrides: Partial<StartServices> = {}): StartServices => ({
  ...createCoreStartMock(),
  ...createStartDependenciesMock(),
  inventoryApi: createFixtureEntityInventoryApiClient(),
  config: createPublicConfigMock(),
  ...overrides,
});

export const MockEntityInventoryProvider = ({
  entityCategory,
  services,
  history,
  children,
}: {
  entityCategory: EntityInventoryEntityCategory;
  services: React.ComponentProps<typeof KibanaContextProvider>['services'];
  history: History;
  children?: React.ReactNode;
}) => {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <KibanaContextProvider services={services}>
      <QueryClientProvider client={queryClient}>
        <Router history={history}>
          <EntityInventoryDateRangeProvider>
            <EntityInventorySearchProvider entityCategory={entityCategory}>
              {children}
            </EntityInventorySearchProvider>
          </EntityInventoryDateRangeProvider>
        </Router>
      </QueryClientProvider>
    </KibanaContextProvider>
  );
};

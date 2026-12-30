/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { ContentListClientProviderProps } from '@kbn/content-list-provider-client';

import { DASHBOARD_APP_ID } from '../../common/page_bundle_constants';
import { coreServices } from '../services/kibana_services';
import type { DashboardContentListProps } from './dashboard_content_list';
import { getDashboardsTab } from './get_dashboards_tab';
import { useDashboardListingTable } from './hooks/use_dashboard_listing_table';

const mockContentListClientProvider = jest.fn(({ children }: ContentListClientProviderProps) => (
  <>{children}</>
));
const mockDashboardContentList = jest.fn((_props: DashboardContentListProps) => null);

jest.mock('@kbn/content-list-provider-client', () => ({
  ContentListClientProvider: (props: ContentListClientProviderProps) =>
    mockContentListClientProvider(props),
}));

jest.mock('./dashboard_content_list', () => ({
  DashboardContentList: (props: DashboardContentListProps) => mockDashboardContentList(props),
}));

const mockRefetch = jest.fn();
jest.mock('@kbn/content-list', () => ({
  useContentListItems: () => ({ refetch: mockRefetch }),
}));

jest.mock('./hooks/use_dashboard_listing_table', () => ({
  useDashboardListingTable: jest.fn(),
}));

const mockUseDashboardListingTable = jest.mocked(useDashboardListingTable);

const emptyState = <div>Empty</div>;
const refreshUnsavedDashboards = jest.fn();
const contentListProviderProps = {
  id: DASHBOARD_APP_ID,
  core: coreServices,
  labels: { entity: 'Dashboard', entityPlural: 'Dashboards' },
  findItems: jest.fn().mockResolvedValue({ total: 0, hits: [] }),
};

beforeEach(() => {
  jest.clearAllMocks();

  mockUseDashboardListingTable.mockReturnValue({
    contentListProviderProps,
    emptyState,
    refreshUnsavedDashboards,
    unsavedDashboardIds: ['dashboard-1'],
  });
});

test('configures the main Dashboards tab with favorites and a stable page selector', () => {
  const goToDashboard = jest.fn();
  const getDashboardUrl = jest.fn();
  const dashboardTab = getDashboardsTab({
    goToDashboard,
    getDashboardUrl,
    initialFilter: 'my-filter',
    useSessionStorageIntegration: true,
    importRefreshSignal: false,
  });

  render(<>{dashboardTab.render?.()}</>);

  expect(mockUseDashboardListingTable).toHaveBeenCalledWith({
    goToDashboard,
    getDashboardUrl,
    initialFilter: 'my-filter',
    useSessionStorageIntegration: true,
  });

  const providerProps = mockContentListClientProvider.mock.calls[0][0];
  expect(providerProps.services?.favorites).toBeDefined();

  expect(dashboardTab.pageDataTestSubject).toBe('dashboardLandingPage');

  expect(mockDashboardContentList).toHaveBeenCalledWith({
    emptyState,
    goToDashboard,
    refreshUnsavedDashboards,
    unsavedDashboardIds: ['dashboard-1'],
  });
});

test('refetches the list only after the import signal changes', () => {
  const goToDashboard = jest.fn();
  const getDashboardUrl = jest.fn();
  const renderTab = (importRefreshSignal: boolean) => {
    const tab = getDashboardsTab({ goToDashboard, getDashboardUrl, importRefreshSignal });
    return <>{tab.render?.()}</>;
  };

  const { rerender } = render(renderTab(false));

  expect(mockRefetch).not.toHaveBeenCalled();

  rerender(renderTab(true));

  expect(mockRefetch).toHaveBeenCalledTimes(1);
});

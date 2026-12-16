/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useEffect, useMemo, useRef } from 'react';
import type { KibanaContentListPageTab } from '@kbn/content-list-page';
import { FavoritesClient } from '@kbn/content-management-favorites-public';
import { ContentListClientProvider } from '@kbn/content-list-provider-client';
import { i18n } from '@kbn/i18n';
import { useContentListItems } from '@kbn/content-list';
import { DASHBOARD_APP_ID } from '../../common/page_bundle_constants';
import { DASHBOARD_SAVED_OBJECT_TYPE } from '../../common/constants';
import { coreServices, usageCollectionService } from '../services/kibana_services';
import { useDashboardListingTable } from './hooks/use_dashboard_listing_table';
import type { DashboardListingProps } from './types';
import { DashboardContentList } from './dashboard_content_list';

type DashboardsTabProps = Pick<
  DashboardListingProps,
  'goToDashboard' | 'getDashboardUrl' | 'useSessionStorageIntegration' | 'initialFilter'
> & {
  importRefreshSignal?: boolean;
};

const RefetchOnImport = ({ signal }: { signal?: boolean }) => {
  const { refetch } = useContentListItems();
  const previousSignal = useRef(signal);

  useEffect(() => {
    if (previousSignal.current === signal) {
      return;
    }

    previousSignal.current = signal;
    void refetch();
  }, [signal, refetch]);
  return null;
};

const DashboardsTabContent = ({
  goToDashboard,
  getDashboardUrl,
  useSessionStorageIntegration,
  initialFilter,
  importRefreshSignal,
}: DashboardsTabProps) => {
  const { contentListProviderProps, emptyState, unsavedDashboardIds, refreshUnsavedDashboards } =
    useDashboardListingTable({
      goToDashboard,
      getDashboardUrl,
      useSessionStorageIntegration,
      initialFilter,
    });

  const dashboardFavoritesClient = useMemo(
    () =>
      new FavoritesClient(DASHBOARD_APP_ID, DASHBOARD_SAVED_OBJECT_TYPE, {
        http: coreServices.http,
        usageCollection: usageCollectionService,
        userProfile: coreServices.userProfile,
      }),
    []
  );

  const services = useMemo(
    () => ({
      ...contentListProviderProps.services,
      favorites: dashboardFavoritesClient,
    }),
    [contentListProviderProps.services, dashboardFavoritesClient]
  );

  return (
    <ContentListClientProvider {...contentListProviderProps} services={services}>
      <RefetchOnImport signal={importRefreshSignal} />
      <DashboardContentList
        emptyState={emptyState}
        goToDashboard={goToDashboard}
        unsavedDashboardIds={unsavedDashboardIds}
        refreshUnsavedDashboards={refreshUnsavedDashboards}
      />
    </ContentListClientProvider>
  );
};

export const getDashboardsTab = (
  props: DashboardsTabProps
): KibanaContentListPageTab & { title: string; pageDataTestSubject: string } => ({
  id: DASHBOARD_APP_ID,
  title: i18n.translate('dashboard.listing.tabs.dashboards.title', {
    defaultMessage: 'Dashboards',
  }),
  pageDataTestSubject: 'dashboardLandingPage',
  render: () => <DashboardsTabContent {...props} />,
});

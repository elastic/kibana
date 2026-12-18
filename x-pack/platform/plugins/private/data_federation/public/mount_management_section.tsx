/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import ReactDOM from 'react-dom';
import type { CoreStart } from '@kbn/core/public';
import type { ManagementAppMountParams } from '@kbn/management-plugin/public';
import { Router } from '@kbn/shared-ux-router';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { UsageCollectionStart } from '@kbn/usage-collection-plugin/public';

import { PLUGIN_ID } from '../common';
import { Main } from './main';
import type { FederatedIdentityClusterInfo } from './create_data_source_flyout/federated_identity_cluster_info';
import type { DataFederationKibanaServices, FederatedDataFeatureFlags } from './types';
import { DataSourcesClient } from './data_sources_client';
import { DatasetsClient } from './datasets_client';
import { getDiscoverLocator } from './get_discover_locator';
import { getDashboardLocator } from './get_dashboard_locator';
import { UsageDashboardClient } from './usage_dashboard_client';
import { createServiceRegistry } from './service_registry';
import { createReportUiCounter } from './ui_counters';

export const mountManagementSection = (
  coreStart: CoreStart,
  { element, history }: ManagementAppMountParams,
  {
    cloudInfo,
    data,
    share,
    usageCollection,
    featureFlags: {
      enableGoogleCloudStorageDataSourceType = false,
      enableAzureDataSourceType = false,
    } = {},
  }: {
    cloudInfo?: FederatedIdentityClusterInfo;
    data: DataPublicPluginStart;
    share?: SharePluginStart;
    usageCollection?: UsageCollectionStart;
    featureFlags?: FederatedDataFeatureFlags;
  }
) => {
  const serviceRegistry = createServiceRegistry({
    enableGoogleCloudStorageDataSourceType,
    enableAzureDataSourceType,
  });

  const services: DataFederationKibanaServices = {
    dataSourcesClient: new DataSourcesClient(coreStart.http),
    datasetsClient: new DatasetsClient(coreStart.http),
    toasts: coreStart.notifications.toasts,
    docLinks: coreStart.docLinks,
    discoverLocator: getDiscoverLocator(coreStart.application.capabilities, share),
    dashboardLocator: getDashboardLocator(coreStart.application.capabilities, share),
    usageDashboardClient: new UsageDashboardClient(coreStart.http, data),
    queryLogAccess: coreStart.application.capabilities[PLUGIN_ID]?.queryLogAccess === true,
    cloudInfo,
    featureFlags: {
      enableGoogleCloudStorageDataSourceType,
      enableAzureDataSourceType,
    },
    serviceRegistry,
    reportUiCounter: createReportUiCounter(usageCollection),
  };

  ReactDOM.render(
    coreStart.rendering.addContext(
      <KibanaContextProvider services={services}>
        <Router history={history}>
          <Main />
        </Router>
      </KibanaContextProvider>
    ),
    element
  );

  return () => {
    ReactDOM.unmountComponentAtNode(element);
  };
};

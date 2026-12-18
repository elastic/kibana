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
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { UsageCollectionStart } from '@kbn/usage-collection-plugin/public';

import { Main } from './main';
import type { FederatedIdentityClusterInfo } from './create_data_source_flyout/federated_identity_cluster_info';
import type { DataFederationKibanaServices, FederatedDataFeatureFlags } from './types';
import { DataSourcesClient } from './clients/data_sources_client';
import { DatasetsClient } from './clients/datasets_client';
import { getDiscoverLocator } from './get_discover_locator';
import { createServiceRegistry } from './service_registry';
import { DatasetFieldsService } from './datasets_tab/create_dataset_wizard/options_step/dataset_fields_service';
import { createReportUiCounter } from './ui_counters';

export const mountManagementSection = (
  coreStart: CoreStart,
  { element, history }: ManagementAppMountParams,
  {
    cloudInfo,
    share,
    usageCollection,
    featureFlags: {
      enableGoogleCloudStorageDataSourceType = false,
      enableAzureDataSourceType = false,
    } = {},
  }: {
    cloudInfo?: FederatedIdentityClusterInfo;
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
    cloudInfo,
    featureFlags: {
      enableGoogleCloudStorageDataSourceType,
      enableAzureDataSourceType,
    },
    serviceRegistry,
    datasetFieldsService: new DatasetFieldsService(),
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

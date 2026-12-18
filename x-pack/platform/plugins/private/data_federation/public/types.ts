/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ManagementSetup } from '@kbn/management-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { CloudSetup } from '@kbn/cloud-plugin/public';
import type { LocatorPublic, SharePluginStart } from '@kbn/share-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { ToastsStart } from '@kbn/core/public';
import type { DocLinksStart } from '@kbn/core-doc-links-browser';
import type { UsageCollectionStart } from '@kbn/usage-collection-plugin/public';
import type { FederatedIdentityClusterInfo } from './create_data_source_flyout/federated_identity_cluster_info';
import type { DataSourcesClient } from './data_sources_client';
import type { DiscoverEsqlLinkParams } from './get_discover_locator';
import type { DashboardLinkParams } from './get_dashboard_locator';
import type { UsageDashboardClient } from './usage_dashboard_client';
import type { DatasetsClient } from './datasets_client';
import type { ServiceRegistry } from './service_registry';
import type { ReportUiCounter } from './ui_counters';

export interface SetupDependencies {
  management: ManagementSetup;
  cloud?: CloudSetup;
}

export interface StartDependencies {
  data: DataPublicPluginStart;
  share?: SharePluginStart;
  licensing: LicensingPluginStart;
  usageCollection?: UsageCollectionStart;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface DataFederationPluginStart {}

export interface FederatedDataFeatureFlags {
  enableGoogleCloudStorageDataSourceType?: boolean;
  enableAzureDataSourceType?: boolean;
}

export interface DataFederationKibanaServices {
  dataSourcesClient: DataSourcesClient;
  datasetsClient: DatasetsClient;
  toasts: ToastsStart;
  docLinks: DocLinksStart;
  discoverLocator?: LocatorPublic<DiscoverEsqlLinkParams>;
  dashboardLocator?: LocatorPublic<DashboardLinkParams>;
  usageDashboardClient: UsageDashboardClient;
  queryLogAccess: boolean;
  cloudInfo?: FederatedIdentityClusterInfo;
  featureFlags?: FederatedDataFeatureFlags;
  serviceRegistry: ServiceRegistry;
  reportUiCounter?: ReportUiCounter;
}

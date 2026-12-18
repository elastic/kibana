/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ManagementSetup } from '@kbn/management-plugin/public';
import type { CloudSetup } from '@kbn/cloud-plugin/public';
import type { LocatorPublic, SharePluginStart } from '@kbn/share-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { ToastsStart } from '@kbn/core/public';
import type { DocLinksStart } from '@kbn/core-doc-links-browser';
import type { UsageCollectionStart } from '@kbn/usage-collection-plugin/public';
import type { FederatedIdentityClusterInfo } from './create_data_source_flyout/federated_identity_cluster_info';
import type { DataSourcesClient } from './clients/data_sources_client';
import type { DiscoverEsqlLinkParams } from './get_discover_locator';
import type { DatasetsClient } from './clients/datasets_client';
import type { ServiceRegistry } from './service_registry';
import type { DatasetFieldsService } from './datasets_tab/create_dataset_wizard/options_step/dataset_fields_service';
import type { ReportUiCounter } from './ui_counters';

export interface SetupDependencies {
  management: ManagementSetup;
  cloud?: CloudSetup;
}

export interface StartDependencies {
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
  cloudInfo?: FederatedIdentityClusterInfo;
  featureFlags?: FederatedDataFeatureFlags;
  serviceRegistry: ServiceRegistry;
  datasetFieldsService: DatasetFieldsService;
  reportUiCounter?: ReportUiCounter;
}

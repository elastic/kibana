/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import type { AppMountParameters } from '@kbn/core/public';
import type { DataPublicPluginSetup, DataPublicPluginStart } from '@kbn/data-plugin/public';
import type {
  DataViewsPublicPluginSetup,
  DataViewsPublicPluginStart,
} from '@kbn/data-views-plugin/public';
import type {
  DiscoverSharedPublicSetup,
  DiscoverSharedPublicStart,
} from '@kbn/discover-shared-plugin/public';
import type { FieldsMetadataPublicStart } from '@kbn/fields-metadata-plugin/public';
import type { IndexManagementPluginStart } from '@kbn/index-management-shared-types';
import type { IndexLifecycleManagementPluginStart } from '@kbn/index-lifecycle-management-common-shared';
import type { IngestPipelinesPluginStart } from '@kbn/ingest-pipelines-plugin/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { NavigationPublicStart } from '@kbn/navigation-plugin/public/types';
import type { SavedObjectTaggingPluginStart } from '@kbn/saved-objects-tagging-plugin/public';
import type { SharePublicSetup, SharePublicStart } from '@kbn/share-plugin/public/plugin';
import type { StreamsPluginStart } from '@kbn/streams-plugin/public';
import type { UnifiedDocViewerStart } from '@kbn/unified-doc-viewer-plugin/public';
import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';
import type { DatasetQualityPluginStart } from '@kbn/dataset-quality-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { DashboardStart } from '@kbn/dashboard-plugin/public';
import type { CloudStart } from '@kbn/cloud-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { ConsolePluginStart } from '@kbn/console-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public';
import type { EvalsPublicStart } from '@kbn/evals-plugin/public';
import type { KqlPluginStart } from '@kbn/kql/public';
import type { EntityFlyoutServices } from '@kbn/entity-centric-lab-flyout';

/* eslint-disable @typescript-eslint/no-empty-interface*/
export interface ConfigSchema {}

export interface StreamsApplicationProps {
  appMountParameters: AppMountParameters;
}

export type StreamsApplicationComponentType = React.FC<StreamsApplicationProps>;

export interface StreamsAppSetupDependencies {
  data: DataPublicPluginSetup;
  dataViews: DataViewsPublicPluginSetup;
  discoverShared: DiscoverSharedPublicSetup;
  share: SharePublicSetup;
  unifiedSearch: {};
}

export interface StreamsAppStartDependencies {
  // Optional — Agent Builder is only wired in environments where it's
  // available. The entity-centric lab uses it to power the flyout's
  // "Add to chat" footer button; when omitted, the button is hidden.
  agentBuilder?: AgentBuilderPluginStart;
  charts: ChartsPluginStart;
  data: DataPublicPluginStart;
  datasetQuality: DatasetQualityPluginStart;
  dataViews: DataViewsPublicPluginStart;
  discoverShared: DiscoverSharedPublicStart;
  fieldFormats: FieldFormatsStart;
  fieldsMetadata: FieldsMetadataPublicStart;
  indexLifecycleManagement?: IndexLifecycleManagementPluginStart;
  // Optional — used by the entity-centric lab (ElasticOn) to inject
  // in-memory value suggestions into the unified search bar's autocomplete.
  kql?: KqlPluginStart;
  indexManagement: IndexManagementPluginStart;
  ingestPipelines: IngestPipelinesPluginStart;
  licensing: LicensingPluginStart;
  navigation: NavigationPublicStart;
  savedObjectsTagging: SavedObjectTaggingPluginStart;
  share: SharePublicStart;
  streams: StreamsPluginStart;
  unifiedSearch: UnifiedSearchPublicPluginStart;
  unifiedDocViewer: UnifiedDocViewerStart;
  dashboard: DashboardStart;
  cloud?: CloudStart;
  cps?: CPSPluginStart;
  spaces?: SpacesPluginStart;
  console: ConsolePluginStart;
  evals?: EvalsPublicStart;
  /** Observability — entity lab alert detail child flyout renderer (optional plugin). */
  observability?: {
    readonly renderEntityCentricLabAlertDetailFlyout?: EntityFlyoutServices['renderAlertDetailFlyout'];
  };
}

export interface StreamsAppPublicSetup {}

export interface StreamsAppPublicStart {}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ComponentType } from 'react';
import type { UiActionsSetup, UiActionsStart } from '@kbn/ui-actions-plugin/public';
import type { EmbeddableSetup, EmbeddableStart } from '@kbn/embeddable-plugin/public';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import type { GlobalSearchPluginSetup } from '@kbn/global-search-plugin/public';
import type { NavigationPublicPluginStart as NavigationStart } from '@kbn/navigation-plugin/public';
import type { SharePluginStart, SharePluginSetup } from '@kbn/share-plugin/public';
import type { UrlForwardingSetup, UrlForwardingStart } from '@kbn/url-forwarding-plugin/public';
import type { HomePublicPluginSetup } from '@kbn/home-plugin/public';
import type { Start as InspectorPublicPluginStart } from '@kbn/inspector-plugin/public';
import type { DataPublicPluginSetup, DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/public';
import type { IndexPatternFieldEditorStart } from '@kbn/data-view-field-editor-plugin/public';
import type { DataViewsServicePublic } from '@kbn/data-views-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import type { DataViewEditorStart } from '@kbn/data-view-editor-plugin/public';
import type { ContentManagementPublicStart } from '@kbn/content-management-plugin/public';
import type { TriggersAndActionsUIPublicPluginStart } from '@kbn/triggers-actions-ui-plugin/public';
import type { SavedObjectTaggingOssPluginStart } from '@kbn/saved-objects-tagging-oss-plugin/public';
import type { SavedObjectsManagementPluginStart } from '@kbn/saved-objects-management-plugin/public';
import type { SavedSearchPublicPluginStart } from '@kbn/saved-search-plugin/public';
import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';
import type { UnifiedDocViewerStart } from '@kbn/unified-doc-viewer-plugin/public';
import type { LensPublicStart } from '@kbn/lens-plugin/public';
import type { NoDataPagePluginStart } from '@kbn/no-data-page-plugin/public';
import type {
  ObservabilityAIAssistantPublicSetup,
  ObservabilityAIAssistantPublicStart,
} from '@kbn/observability-ai-assistant-plugin/public';
import type { AiopsPluginStart } from '@kbn/aiops-plugin/public';
import type { DataVisualizerPluginStart } from '@kbn/data-visualizer-plugin/public';
import type { FieldsMetadataPublicStart } from '@kbn/fields-metadata-plugin/public';
import type { LogsDataAccessPluginStart } from '@kbn/logs-data-access-plugin/public';
import type { DiscoverSharedPublicStart } from '@kbn/discover-shared-plugin/public';
import type { ApmSourceAccessPluginStart } from '@kbn/apm-sources-access-plugin/public';
import type { Setup as InspectorPublicPluginSetup } from '@kbn/inspector-plugin/public/plugin';
import type { FileUploadPluginStart } from '@kbn/file-upload-plugin/public';
import type { CPSPluginStart } from '@kbn/cps/public';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import type { AlertingV2PublicStart } from '@kbn/alerting-v2-plugin/public';
import type { SearchSessionsManagementPluginStart } from '@kbn/search-sessions-management-plugin/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { WebmcpStart } from '@kbn/webmcp-plugin/public';
import type { DiscoverAppLocator } from '../common';
import type { DiscoverContainerProps } from './components/discover_container';

/**
 * @public
 */
export interface DiscoverSetup {
  /**
   * `share` plugin URL locator for Discover app. Use it to generate links into
   * Discover application, for example, navigate:
   *
   * ```ts
   * await plugins.discover.locator.navigate({
   *   savedSearchId: '571aaf70-4c88-11e8-b3d7-01146121b73d',
   *   indexPatternId: 'c367b774-a4c2-11ea-bb37-0242ac130002',
   *   timeRange: {
   *     to: 'now',
   *     from: 'now-15m',
   *     mode: 'relative',
   *   },
   * });
   * ```
   *
   * Generate a location:
   *
   * ```ts
   * const location = await plugins.discover.locator.getLocation({
   *   savedSearchId: '571aaf70-4c88-11e8-b3d7-01146121b73d',
   *   indexPatternId: 'c367b774-a4c2-11ea-bb37-0242ac130002',
   *   timeRange: {
   *     to: 'now',
   *     from: 'now-15m',
   *     mode: 'relative',
   *   },
   * });
   * ```
   */
  readonly locator: undefined | DiscoverAppLocator;
}

export interface DiscoverStart {
  /**
   * `share` plugin URL locator for Discover app. Use it to generate links into
   * Discover application, for example, navigate:
   *
   * ```ts
   * await plugins.discover.locator.navigate({
   *   savedSearchId: '571aaf70-4c88-11e8-b3d7-01146121b73d',
   *   indexPatternId: 'c367b774-a4c2-11ea-bb37-0242ac130002',
   *   timeRange: {
   *     to: 'now',
   *     from: 'now-15m',
   *     mode: 'relative',
   *   },
   * });
   * ```
   *
   * Generate a location:
   *
   * ```ts
   * const location = await plugins.discover.locator.getLocation({
   *   savedSearchId: '571aaf70-4c88-11e8-b3d7-01146121b73d',
   *   indexPatternId: 'c367b774-a4c2-11ea-bb37-0242ac130002',
   *   timeRange: {
   *     to: 'now',
   *     from: 'now-15m',
   *     mode: 'relative',
   *   },
   * });
   * ```
   */
  readonly locator: undefined | DiscoverAppLocator;
  /**
   * @deprecated
   * Embedding Discover in other applications is discouraged and will be removed in the future.
   * Use the Discover context awareness framework instead to register a custom Discover profile.
   */
  readonly DiscoverContainer: ComponentType<DiscoverContainerProps>;
}

/**
 * @internal
 */
export interface DiscoverSetupPlugins {
  data: DataPublicPluginSetup;
  dataViews: DataViewsServicePublic;
  embeddable: EmbeddableSetup;
  globalSearch?: GlobalSearchPluginSetup;
  home?: HomePublicPluginSetup;
  inspector: InspectorPublicPluginSetup;
  observabilityAIAssistant?: ObservabilityAIAssistantPublicSetup;
  share?: SharePluginSetup;
  uiActions: UiActionsSetup;
  urlForwarding: UrlForwardingSetup;
}

/**
 * @internal
 */
export interface DiscoverStartPlugins {
  agentBuilder?: AgentBuilderPluginStart;
  /** Dev-only; absent in production and whenever the plugin is not discovered. */
  webmcp?: WebmcpStart;
  aiops?: AiopsPluginStart;
  alertingVTwo?: AlertingV2PublicStart;
  charts: ChartsPluginStart;
  contentManagement: ContentManagementPublicStart;
  data: DataPublicPluginStart;
  dataViewEditor: DataViewEditorStart;
  dataViewFieldEditor: IndexPatternFieldEditorStart;
  dataViews: DataViewsServicePublic;
  dataVisualizer?: DataVisualizerPluginStart;
  discoverShared: DiscoverSharedPublicStart;
  embeddable: EmbeddableStart;
  fieldFormats: FieldFormatsStart;
  fieldsMetadata: FieldsMetadataPublicStart;
  inspector: InspectorPublicPluginStart;
  lens: LensPublicStart;
  logsDataAccess?: LogsDataAccessPluginStart;
  navigation: NavigationStart;
  noDataPage?: NoDataPagePluginStart;
  observabilityAIAssistant?: ObservabilityAIAssistantPublicStart;
  savedObjectsManagement: SavedObjectsManagementPluginStart;
  savedObjectsTaggingOss?: SavedObjectTaggingOssPluginStart;
  savedSearch: SavedSearchPublicPluginStart;
  searchSessionsManagement?: SearchSessionsManagementPluginStart;
  share?: SharePluginStart;
  spaces?: SpacesPluginStart;
  triggersActionsUi: TriggersAndActionsUIPublicPluginStart;
  uiActions: UiActionsStart;
  unifiedDocViewer: UnifiedDocViewerStart;
  unifiedSearch: UnifiedSearchPublicPluginStart;
  urlForwarding: UrlForwardingStart;
  usageCollection?: UsageCollectionSetup;
  apmSourcesAccess?: ApmSourceAccessPluginStart;
  fileUpload?: FileUploadPluginStart;
  cps?: CPSPluginStart;
  licensing?: LicensingPluginStart;
  feedback?: {
    setContext: (
      appId: string,
      context: Record<string, string | boolean | number>,
      options?: { title?: string }
    ) => () => void;
  };
}

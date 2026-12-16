/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { EntityFlyout } from './src/entity_flyout';
export { pushFlyoutChromeCss } from './src/push_flyout_chrome';
export { AwsEc2Icon, AwsLambdaIcon, AwsS3Icon, awsServiceIcon } from './src/aws_service_icons';
export type { AwsServiceIconComponent } from './src/aws_service_icons';
export { entityTypeLogo } from './src/entity_type_logo';
export type { EntityTypeIcon } from './src/entity_type_logo';

// Individual tab components — exported so the full-page detail view
// (streams_app) can reuse them outside the flyout shell.
export { OverviewTab } from './src/overview_tab';
export { MetricsTab } from './src/metrics_tab';
export { LogsTab } from './src/logs_tab';
export { AlertsTab, AlertsNotConfiguredPrompt, AlertNotificationsCell } from './src/alerts_tab';
export { RelationshipsTab } from './src/relationships_tab';
export { TracesTab } from './src/traces_tab';
export { ProfilingTab } from './src/profiling_tab';
export { DashboardsTab, getOotbDashboards } from './src/dashboards_tab';
export type { DashboardDescriptor } from './src/dashboards_tab';
export { DashboardsListTab } from './src/dashboards_list_tab';
export type { DashboardPreviewRequest } from './src/dashboards_list_tab';
export { SlosTab } from './src/slos_tab';
export { ServicesTab } from './src/services_tab';
export { ProcessesTab } from './src/processes_tab';
export { KubernetesEventsTab, generatePodKubernetesEvents } from './src/kubernetes_events_tab';
export type { KubernetesPodEvent } from './src/kubernetes_events_tab';
export { labThing } from './src/lab_terminology';
export { formatIncidentTick } from './src/time_domain';
export { FlyoutTimeRangeProvider } from './src/time_range_context';
export {
  alertRowToStableAlertUuid,
  alertRowToStableRuleUuid,
  ENTITY_CENTRIC_LAB_SYNTHETIC_ID_PREFIX,
  isEntityCentricLabSyntheticRuleId,
  stableUuidFromSeed,
} from './src/alert_row_ids';
export { EntityFlyoutServicesProvider, useEntityFlyoutServices } from './src/services_context';
export type {
  EntityFlyoutServices,
  EntityDashboardRenderContext,
  FlyoutChartFrameData,
} from './src/services_context';
export type {
  K8sFlyoutRelatedResource,
  K8sFlyoutInventoryFilterApply,
  K8sInventoryEntitySnapshot,
} from './src/k8s_flyout_inventory';
export { k8sFlyoutFilterMatchBadgePresentation } from './src/k8s_flyout_inventory';
export { buildFakeEntityOverview, formatGoldenSignalValue } from './src/fake_entity_overview';
export type {
  EntityOverview,
  EntityAiSummary,
  EntityTag,
  EntityDetailRow,
  OwnershipContact,
  GoldenSignal,
  GoldenSignalLevel,
  EntityHealth,
} from './src/fake_entity_overview';

export { buildFakeEntityTabsData } from './src/fake_entity_tabs';
export type {
  EntityTabsData,
  MetricEvent,
  MetricSeries,
  MetricSeriesPoint,
  MetricsTabData,
  LogRow,
  LogSeverity,
  AlertRow,
  AlertNotificationSuppression,
  AlertsTabData,
  RelatedEntity,
  RelatedEntityHealth,
  EntitySelectionContext,
  OnSelectEntity,
  RelationshipsTabData,
  TopologyEdge,
  TopologyNode,
  SecurityIssue,
  SecuritySeverity,
  SecurityTabData,
  SloRow,
  SloStatus,
  SlosTabData,
  TraceServiceColor,
  TraceServiceLegendEntry,
  TraceSpan,
  TraceSpanType,
  TracesTabData,
} from './src/fake_entity_tabs';

export {
  ENTITY_CENTRIC_LAB_SESSION_TAG,
  buildEntityFlyoutAttachment,
  buildEntityFlyoutContextAttachment,
  buildEntityFlyoutInitialMessage,
} from './src/build_entity_flyout_attachment';

export {
  ENTITY_CENTRIC_LAB_ATTACHMENT_TYPE,
  entityCentricLabAttachmentDefinition,
  registerEntityCentricLabAttachment,
} from './src/entity_context_attachment';
export type {
  EntityCentricLabAttachment,
  EntityCentricLabAttachmentData,
  EntityCentricLabAttachmentHealth,
} from './src/entity_context_attachment';

export { entityTypeToKind, inferEntityKind, normalizeEntityHealth } from './src/kind_templates';
export type { EntityKind, EntityHealthVariant } from './src/kind_templates';

export {
  getFlyoutTemplateOverride,
  setFlyoutTemplateOverride,
  subscribeFlyoutTemplateOverrides,
  useFlyoutTemplateOverride,
} from './src/flyout_template_overrides';
export type {
  FlyoutCustomLink,
  FlyoutTabOverride,
  FlyoutTemplateOverride,
  LinkedDashboardOverride,
} from './src/flyout_template_overrides';

export {
  isEntityTypeEnabled,
  setEntityTypeEnabled,
  subscribeEntityTypeEnablement,
  useEntityTypeEnabled,
} from './src/entity_type_enablement';

export {
  KIND_TO_ENTITY_TYPE_ID,
  entityShowsHostRuntimeFlyoutTabs,
  entityTypeShowsHostRuntimeTabs,
  resolveEntityTypeIdForName,
  resolveHostedApmServiceNames,
  entityShowsKubernetesPodEventsTab,
} from './src/entity_type_id_mapping';

export {
  getEntityDisplayConfig,
  setEntityDisplayConfig,
  subscribeEntityDisplayConfig,
  useEntityDisplayConfig,
} from './src/entity_display_config';
export type { EntityDisplayConfig } from './src/entity_display_config';

export {
  resolveEntityDisplayName,
  resolveEntityFieldValue,
  useEntityDisplayName,
} from './src/entity_display_name';

export {
  getChaosModeEnabled,
  setChaosModeEnabled,
  subscribeChaosMode,
  useChaosModeEnabled,
  getEffectiveEntityHealth,
} from './src/chaos_mode';

export {
  INSTALLED_INTEGRATIONS,
  getInstalledIntegrations,
  getIntegrationSummary,
  getIntegrationDeepLinkId,
} from './src/integrations_registry';
export type { IntegrationSummary } from './src/integrations_registry';

export {
  getFavoriteIntegrationIds,
  getFavoritesState,
  getGroupForIntegration,
  isFavoriteIntegration,
  setFavoriteIntegration,
  toggleFavoriteIntegration,
  removeFavoriteIntegration,
  createGroup,
  renameGroup,
  deleteGroup,
  addFavoriteToGroup,
  addFavoriteToNewGroup,
  moveFavoriteToGroup,
  getFavoritesState$,
  getIntegrationFavorites$,
  useFavoritesState,
  useFavoriteIntegrations,
  getNestedNavEnabled,
  setNestedNavEnabled,
  toggleNestedNavEnabled,
  getNestedNavEnabled$,
  useNestedNavEnabled,
  getIntegrationsSearch,
  setIntegrationsSearch,
  getIntegrationsSearch$,
  useIntegrationsSearch,
} from './src/integrations_favorites';
export type { FavoriteGroup, FavoritesState } from './src/integrations_favorites';

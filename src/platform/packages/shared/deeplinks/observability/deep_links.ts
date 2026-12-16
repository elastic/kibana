/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  APM_APP_ID,
  ENTITY_INVENTORY_APP_ID,
  LOGS_APP_ID,
  METRICS_APP_ID,
  OBSERVABILITY_LOGS_EXPLORER_APP_ID,
  LAST_USED_LOGS_VIEWER_APP_ID,
  OBSERVABILITY_ONBOARDING_APP_ID,
  OBSERVABILITY_OVERVIEW_APP_ID,
  SYNTHETICS_APP_ID,
  UPTIME_APP_ID,
  SLO_APP_ID,
  AI_ASSISTANT_APP_ID,
  OBLT_UX_APP_ID,
  OBLT_DIGITAL_EXPERIENCE_APP_ID,
  OBLT_PROFILING_APP_ID,
  INVENTORY_APP_ID,
  STREAMS_APP_ID,
  INGEST_HUB_APP_ID,
  ONBOARDING_APP_ID,
  NIGHTSHIFT_APP_ID,
  OBSERVABILITY_ALERTING_APP_ID,
} from './constants';

type LogsApp = typeof LOGS_APP_ID;
type ObservabilityLogsExplorerApp = typeof OBSERVABILITY_LOGS_EXPLORER_APP_ID;
type LastUsedLogsViewerApp = typeof LAST_USED_LOGS_VIEWER_APP_ID;
type ObservabilityOverviewApp = typeof OBSERVABILITY_OVERVIEW_APP_ID;
type MetricsApp = typeof METRICS_APP_ID;
type ApmApp = typeof APM_APP_ID;
type SyntheticsApp = typeof SYNTHETICS_APP_ID;
type UptimeApp = typeof UPTIME_APP_ID;
type ObservabilityOnboardingApp = typeof OBSERVABILITY_ONBOARDING_APP_ID;
type SloApp = typeof SLO_APP_ID;
type AiAssistantApp = typeof AI_ASSISTANT_APP_ID;
type ObltUxApp = typeof OBLT_UX_APP_ID;
type ObltDigitalExperienceApp = typeof OBLT_DIGITAL_EXPERIENCE_APP_ID;
type ObltProfilingApp = typeof OBLT_PROFILING_APP_ID;
type InventoryApp = typeof INVENTORY_APP_ID;
type StreamsApp = typeof STREAMS_APP_ID;
type EntityInventoryApp = typeof ENTITY_INVENTORY_APP_ID;
type IngestHubApp = typeof INGEST_HUB_APP_ID;
type OnboardingApp = typeof ONBOARDING_APP_ID;
type NightshiftApp = typeof NIGHTSHIFT_APP_ID;
type ObservabilityAlertingApp = typeof OBSERVABILITY_ALERTING_APP_ID;

export type AppId =
  | LogsApp
  | ObservabilityLogsExplorerApp
  | LastUsedLogsViewerApp
  | ObservabilityOverviewApp
  | ObservabilityOnboardingApp
  | ApmApp
  | MetricsApp
  | SyntheticsApp
  | UptimeApp
  | SloApp
  | AiAssistantApp
  | ObltUxApp
  | ObltDigitalExperienceApp
  | ObltProfilingApp
  | InventoryApp
  | StreamsApp
  | IngestHubApp
  | OnboardingApp
  | NightshiftApp
  | ObservabilityAlertingApp
  | EntityInventoryApp;

export type LogsLinkId = 'log-categories' | 'settings' | 'anomalies' | 'stream';

export type InventoryLinkId = 'datastreams';

export type ObservabilityOverviewLinkId =
  | 'alerts'
  | 'cases'
  | 'cases_configure'
  | 'cases_create'
  | 'rules';

export type MetricsLinkId =
  | 'inventory'
  | 'metrics-explorer'
  | 'hosts'
  | 'settings'
  | 'assetDetails';

export type EntityInventoryAppLinkId = 'allResources' | 'hosts' | 'kubernetes';

export type ApmLinkId =
  | 'services'
  | 'traces'
  | 'service-groups-list'
  | 'service-map'
  | 'dependencies'
  | 'settings'
  | 'storage-explorer';

export type SyntheticsLinkId = 'certificates' | 'overview';

export type UptimeLinkId = 'Certificates';

export type ProfilingLinkId = 'stacktraces' | 'flamegraphs' | 'functions';

export type StreamsLinkId =
  | 'overview'
  | 'manageEntityTypes'
  | 'significantEvents'
  | 'entities'
  | 'entitiesAll'
  | 'entitiesHosts'
  | 'entitiesKubernetes'
  | 'entitiesDatabases'
  | 'entitiesServices'
  | 'entitiesCloud'
  // Nested Cloud hierarchy (Cloud > provider > service). Kept in sync
  // with the `cloudEntityDeepLinks` generated in `streams_app/public/plugin.tsx`
  // and the nested nav in the Observability `navigation_tree.ts`.
  | 'entitiesCloudAws'
  | 'entitiesCloudAwsEc2'
  | 'entitiesCloudAwsLambda'
  | 'entitiesCloudAwsS3'
  | 'entitiesCloudGcp'
  | 'entitiesCloudGcpCompute'
  | 'entitiesCloudGcpFunctions'
  | 'entitiesCloudGcpStorage'
  | 'entitiesCloudAzure'
  | 'entitiesCloudAzureVm'
  | 'entitiesCloudAzureFunctions'
  | 'entitiesCloudAzureBlob'
  | 'entitiesMiddlewares'
  | 'entitiesLlms'
  | 'entitiesOther'
  // Super-short-term lab: integrations content hub. `integrations` is the
  // starred Overview; the per-integration detail deep links below are generated
  // from the installed-integrations registry (kept in sync with
  // `getIntegrationDeepLinkId` in `@kbn/entity-centric-lab-flyout`).
  | 'integrations'
  | 'integrationsAwsEc2'
  | 'integrationsAwsLambda'
  | 'integrationsAwsRds'
  | 'integrationsAzure'
  | 'integrationsKubernetes'
  | 'integrationsSomethingElse';

export type NightshiftLinkId = 'detections' | 'knowledge_indicators' | 'rules' | 'sources';

export type ObservabilityAlertingLinkId =
  | 'alerts'
  | 'rules-v1'
  | 'rules-v2'
  | 'rule-library'
  | 'action-policies'
  | 'execution-history';

export type LinkId =
  | LogsLinkId
  | ObservabilityOverviewLinkId
  | MetricsLinkId
  | ApmLinkId
  | SyntheticsLinkId
  | UptimeLinkId
  | ProfilingLinkId
  | StreamsLinkId;

export type DeepLinkId =
  | AppId
  | `${LogsApp}:${LogsLinkId}`
  | `${ObservabilityOverviewApp}:${ObservabilityOverviewLinkId}`
  | `${MetricsApp}:${MetricsLinkId}`
  | `${ApmApp}:${ApmLinkId}`
  | `${SyntheticsApp}:${SyntheticsLinkId}`
  | `${UptimeApp}:${UptimeLinkId}`
  | `${ObltProfilingApp}:${ProfilingLinkId}`
  | `${InventoryApp}:${InventoryLinkId}`
  | `${StreamsApp}:${StreamsLinkId}`
  | `${NightshiftApp}:${NightshiftLinkId}`
  | `${ObservabilityAlertingApp}:${ObservabilityAlertingLinkId}`
  | `${EntityInventoryApp}:${EntityInventoryAppLinkId}`;

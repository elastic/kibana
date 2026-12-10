/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OwnershipClient } from '../ownership/ownership_client';
import type { ObservedService } from '../ownership/seen_in_data';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { CoreStart, ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import type { RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { DefaultRouteHandlerResources } from '@kbn/server-route-repository';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { RoutingDeps } from '../ownership/investigation_routing';
import type { ReapplyResult } from '../ownership/reapply_ownership';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import type { WikiPageStore } from '../wiki/page_store';
import type { ScanJobManager } from '../source_scan/scan_jobs';
import type { ScanStatusStore } from '../source_scan/scan_status_store';
import type {
  ListSandboxConnectors,
  ListSandboxConnectorTypes,
} from '../lib/list_sandbox_connectors';
import type { SandboxAllowlistClient } from '../sandbox_allowlist';
import type { CustomContextClient } from '../custom_context';
import type { InvestigationQuotaClient } from '../lib/investigation_quotas';
import type { OnboardingClient } from '../onboarding/onboarding_client';
import type { DecisionTreeStore } from '../decision_trees/store';
import type { MemoryPageStore } from '../memory/page_store';
import type { KnowledgePurgeClient } from '../purge/purge_client';
import type { KnowledgePurgeTasks } from '../purge/purge_task';
import type { GetTriggerEmitter, SlackChannelBindingChecker } from '../types';
import type { InvestigatorServiceAccountService } from '../lib/service_account/investigator_service_account';
import type { ConnectorSandboxCredentials } from '../lib/native_connector_execute';

export type GetInvestigationsClient = (
  request: KibanaRequest,
  spaceId?: string
) => NightshiftInvestigationsClient;

export type GetAlertsClient = (request: KibanaRequest) => Promise<AlertsClient> | undefined;

export type GetEpisodeLookup = (
  request: KibanaRequest,
  spaceId?: string
) => {
  esClient: ElasticsearchClient;
  getRulesClient?: () => Promise<RulesClientApi>;
  spaceId: string;
};

export type GetAutomationsSoClient = (
  request: KibanaRequest,
  spaceId: string
) => SavedObjectsClientContract;

export type GetWorkflowsManagement = () => WorkflowsServerPluginSetup | undefined;

export type GetWikiPageStore = (request: KibanaRequest) => WikiPageStore;

export type GetDecisionTreeStore = (request: KibanaRequest) => DecisionTreeStore;

/** Request-scoped store: reads and writes run as the caller's Elasticsearch user. */
export type GetMemoryPageStore = (request: KibanaRequest) => MemoryPageStore;

export type GetKnowledgePurgeClient = (request: KibanaRequest) => KnowledgePurgeClient;

export interface NightshiftInvestigationsRouteHandlerResources extends DefaultRouteHandlerResources {
  getInvestigationsClient: GetInvestigationsClient;
  getTriggerEmitter: GetTriggerEmitter;
  getAlertsClient: GetAlertsClient;
  getEpisodeLookup: GetEpisodeLookup;
  getAutomationsSoClient: GetAutomationsSoClient;
  getWorkflowsManagement: GetWorkflowsManagement;
  getUserProfileService: () => Promise<CoreStart['userProfile']>;
  isUniversalAlertingAvailable: () => boolean;
  getSlackChannelBindingChecker: () => SlackChannelBindingChecker | undefined;
  getWikiPageStore: GetWikiPageStore;
  isWikiEnabled: () => boolean;
  listSandboxConnectors: ListSandboxConnectors;
  /**
   * Runs one request through a connector as the caller. Actions applies the connector's own
   * credentials, host and response-size limits, so this code never handles a secret.
   */
  executeConnector: (
    request: KibanaRequest,
    connectorId: string,
    params: Record<string, unknown>
  ) => Promise<{
    status: 'ok' | 'error';
    data?: unknown;
    message?: string;
    serviceMessage?: string;
  }>;
  /**
   * A sandbox-capable connector's auth headers and allowed hosts, resolved by Actions as the
   * caller. Only for read-only imports through native connectors; never log the headers.
   */
  getConnectorSandboxCredentials: (
    request: KibanaRequest,
    connectorId: string
  ) => Promise<ConnectorSandboxCredentials>;
  listSandboxConnectorTypes: ListSandboxConnectorTypes;
  sandboxAllowlistClient: SandboxAllowlistClient;
  customContextClient: CustomContextClient;
  ownershipClient: OwnershipClient;
  /** Names in `service.name` over the last 7 days, as the caller (cached; none on any error). */
  getSeenServices: (request: KibanaRequest) => Promise<ObservedService[]>;
  /** Sets the team of existing investigations from the ownership records (see reapplyOwnership). */
  reapplyOwnership: (
    request: KibanaRequest,
    services?: string[],
    options?: { openOnly?: boolean; clearWhenUnowned?: boolean }
  ) => Promise<ReapplyResult>;
  /** What an investigation's routing reads and writes; undefined without investigations. */
  getRoutingDeps: (request: KibanaRequest) => Promise<RoutingDeps | undefined>;
  investigationQuotaClient: InvestigationQuotaClient;
  onboardingClient: OnboardingClient;
  getDecisionTreeStore: GetDecisionTreeStore;
  isDecisionTreesEnabled: () => boolean;
  getMemoryPageStore: GetMemoryPageStore;
  isMemoryEnabled: () => boolean;
  getInvestigatorServiceAccountService: () => InvestigatorServiceAccountService;
  getSpaceId: (request: KibanaRequest) => string;
  getKnowledgePurgeClient: GetKnowledgePurgeClient;
  knowledgePurgeTasks: KnowledgePurgeTasks;
  /** Source scans run by this Kibana process (one per process). */
  scanJobs: ScanJobManager;
  /** The saved scan statuses of the caller's space. */
  getScanStatusStore: (request: KibanaRequest) => ScanStatusStore;
}

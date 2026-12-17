/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { CoreStart, ElasticsearchClient, SavedObjectsClientContract } from '@kbn/core/server';
import type { RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { DefaultRouteHandlerResources } from '@kbn/server-route-repository';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { NightshiftInvestigationsClient } from '../client/investigations_client';
import type { WikiPageStore } from '../wiki/page_store';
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
import type { AlertOutcomeServices } from '../alert_outcomes/deps';
import type { GetTriggerEmitter, SlackChannelBindingChecker } from '../types';
import type { NotifyAutomationListening } from '../lib/automations/notify_automation_listening';
import type { NightshiftSandboxStart } from '../sandbox_audit';
import type { InvestigatorServiceAccountService } from '../lib/service_account/investigator_service_account';
import type { NotificationRoutingClient } from '../lib/notifications/notification_routing_client';
import type { AlertContextProviderRegistry } from '../lib/alert_context_providers';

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
  getNotificationRoutingClient: (
    request: KibanaRequest,
    spaceId: string,
    conversationId: string,
    investigationId: string
  ) => Promise<Pick<NotificationRoutingClient, 'get'>>;
  getTriggerEmitter: GetTriggerEmitter;
  getAlertsClient: GetAlertsClient;
  getEpisodeLookup: GetEpisodeLookup;
  alertContextProviders?: AlertContextProviderRegistry;
  getAutomationsSoClient: GetAutomationsSoClient;
  getWorkflowsManagement: GetWorkflowsManagement;
  getUserProfileService: () => Promise<CoreStart['userProfile']>;
  isUniversalAlertingAvailable: () => boolean;
  getSlackChannelBindingChecker: () => SlackChannelBindingChecker | undefined;
  notifyAutomationListening: NotifyAutomationListening;
  getWikiPageStore: GetWikiPageStore;
  isWikiEnabled: () => boolean;
  listSandboxConnectors: ListSandboxConnectors;
  listSandboxConnectorTypes: ListSandboxConnectorTypes;
  sandboxAllowlistClient: SandboxAllowlistClient;
  customContextClient: CustomContextClient;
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
  getAlertOutcomeServices: () => AlertOutcomeServices;
  getSandboxStart: () => NightshiftSandboxStart | undefined;
  assertCanAccessConversation: (request: KibanaRequest, conversationId: string) => Promise<void>;
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import type { WorkflowEnablementApi } from './feedback_analysis/schedule';
import type { AiIndexProperties } from '../common/http_api/ai_indices';
import type { AiIndexDataReadServiceApi } from './ai_indices/data_read_service';
import type { AiIndexService } from './ai_indices/service';
import type { ImprovementsServiceApi } from './improvements/service';
import type { ProposalsProvider } from './proposals/provider';
import type { RecallClient } from './recall_client/client';
import type { SessionMemoryClient } from './session_memory_client/client';
import type { SignalsServiceApi } from './signals/service';

export interface ContextEnginePluginSetup {
  registerAiIndex: (id: string, properties: AiIndexProperties) => void;
  /** Registers how Context Engine puts changes up for a person to approve. At most one. */
  registerProposalsProvider: (provider: ProposalsProvider) => void;
}

export interface GetAiIndexDataReadServiceParams {
  /** Request-scoped client; Elasticsearch authorizes every read. */
  esClient: ElasticsearchClient;
  /** Space and audit scope are resolved from this request. */
  request: KibanaRequest;
}

export interface ContextEnginePluginStart {
  getAiIndexService: () => AiIndexService;
  /** Caller-scoped AI-index reads (query, and later describe/list). */
  getAiIndexDataReadService: (params: GetAiIndexDataReadServiceParams) => AiIndexDataReadServiceApi;
  /** The signals store. */
  getSignalsService: () => SignalsServiceApi;
  /**
   * The improvements store for one space, bound to the caller's Elasticsearch client.
   * Pass a request-scoped client: the store is a user-owned index, so Elasticsearch authorizes each read and write.
   */
  getImprovementsService: (
    esClient: ElasticsearchClient,
    spaceId: string
  ) => ImprovementsServiceApi;
  /**
   * Writes session events and memories on behalf of `request`: checks the Context Engine and memory
   * settings, the caller's privileges and AI index write access, and audits every write.
   */
  getSessionMemoryClient: (request: KibanaRequest) => SessionMemoryClient;
  /**
   * Recalls context on behalf of `request`: checks the Context Engine and memory settings and the
   * caller's privileges, and searches AI indices as the caller.
   */
  getRecallClient: (request: KibanaRequest) => RecallClient;
}

/** Duck-typed so Context Engine does not depend on `@kbn/workflows-management-plugin` (Moon cycle). */
export interface ReadWorkflowsApi {
  /**
   * The workflows among `ids`, including soft-deleted ones, that the request may read. `source`
   * limits the fields returned.
   */
  getWorkflowsSourceByIds(
    ids: string[],
    spaceId: string,
    source: string[] | undefined,
    request: KibanaRequest,
    options?: { includeDeleted?: boolean }
  ): Promise<Array<{ id: string; name?: string; managed?: boolean }>>;
}

/** Duck-typed so Context Engine does not depend on `@kbn/workflows-management-plugin` (Moon cycle). */
export interface DeleteWorkflowsApi {
  deleteWorkflows(
    workflowIds: string[],
    spaceId: string,
    request: KibanaRequest,
    options?: { force?: boolean }
  ): Promise<{
    failures: Array<{ id: string; error: string }>;
  }>;
}

export interface ContextEngineSetupDependencies {
  features: FeaturesPluginSetup;
  taskManager: TaskManagerSetupContract;
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup;
  /** Provides the base URL of the Elastic price catalog used to price EIS usage. */
  cloud?: CloudSetup;
  /** Optional in the manifest; without it a feedback analysis schedule cannot be enabled. */
  workflowsManagement?: { management: WorkflowEnablementApi };
  usageCollection?: UsageCollectionSetup;
}

export interface ContextEngineStartDependencies {
  actions: ActionsPluginStart;
  taskManager: TaskManagerStartContract;
  security: SecurityPluginStart;
  spaces?: SpacesPluginStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
}

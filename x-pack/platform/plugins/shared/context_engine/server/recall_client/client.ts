/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_RECALL_RERANKER_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_RECALL_RERANKER_INFERENCE_ID_SETTING_ID,
} from '@kbn/management-settings-ids';
import type {
  RecallFormat,
  RecallIncludeEntry,
  RecallJsonResponse,
  RecallResponse,
  RecallYamlResponse,
} from '@kbn/context-engine-common';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import { apiPrivileges } from '../../common/features';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import { memoryRecallAuditEvent } from '../audit/audit_events';
import { extractRecallSessionStores, hasRecallSessionStores } from '../recall/include';
import type { RecallRerankSettings, RecallService, RecallServiceResult } from '../recall/service';
import {
  ContextEngineDisabledError,
  MANAGE_MEMORY_REQUIRED_MESSAGE,
  MemoryDisabledError,
  MemoryForbiddenError,
  NO_PROFILE_MESSAGE,
  READ_REQUIRED_MESSAGE,
} from '../session_memory_client/errors';
import type { ContextEngineAnalyticsService } from '../telemetry';
import { errorTypeForTelemetry } from '../telemetry';
import type { GetAiIndexDataReadServiceParams } from '../types';
import { resolveCallerMemoryId } from '../utils/resolve_caller_memory_id';
import { resolveSpaceId } from '../utils/resolve_space_id';

export interface RecallInput {
  /** The question to recall context for. */
  query: string;
  /** The user to recall for. Defaults to the caller; another user needs `contextEngine:manage_memory`. */
  userId?: string;
  /** The stores to search: `session_events`, `session_memory`, `ai_index:*` or `ai_index:<ai_index_id>`. */
  include: readonly RecallIncludeEntry[];
  /** Narrows `session_events` and `session_memory` results to these sessions. */
  sessionIds?: readonly string[];
  /** Approximate token budget for the returned context. Defaults to 6000; token counts are estimates. */
  tokenBudget?: number;
  /** The response shape: `json` (default for internal callers) or `yaml`. */
  format?: RecallFormat;
}

/**
 * Recalls context on behalf of one request. It checks that Context Engine is on, that memory is on
 * when a session store is included, and that the caller may read and may recall for the target
 * user. AI indices are searched as the caller, and reading `session_events` or `session_memory` is
 * audit logged.
 */
export interface RecallClient {
  /** Returns the recalled results, most relevant first. */
  recall(input: Omit<RecallInput, 'format'> & { format?: 'json' }): Promise<RecallJsonResponse>;
  /** Returns the recalled results formatted as YAML, most relevant first. */
  recall(input: Omit<RecallInput, 'format'> & { format: 'yaml' }): Promise<RecallYamlResponse>;
  /** Returns the recalled results in the requested format, most relevant first. */
  recall(input: RecallInput): Promise<RecallResponse>;
}

export interface RecallClientDeps {
  core: Pick<
    CoreStart,
    'uiSettings' | 'savedObjects' | 'userProfile' | 'security' | 'elasticsearch'
  >;
  authz: Pick<SecurityPluginStart['authz'], 'checkPrivilegesDynamicallyWithRequest' | 'actions'>;
  recallService: RecallService;
  getAiIndexDataReadService: (params: GetAiIndexDataReadServiceParams) => AiIndexDataReadServiceApi;
  analyticsService: Pick<ContextEngineAnalyticsService, 'reportRecall'>;
}

const toSafeAuditError = (error: unknown): Error => {
  if (error instanceof MemoryForbiddenError) {
    return error;
  }
  const name = error instanceof Error && error.name ? error.name : 'Error';
  const message =
    isResponseError(error) && error.statusCode !== undefined
      ? `${name} (status ${error.statusCode})`
      : name;
  return Object.assign(new Error(message), { name });
};

/** Creates the recall client for one request. */
export const createRecallClient = (
  { core, authz, recallService, getAiIndexDataReadService, analyticsService }: RecallClientDeps,
  request: KibanaRequest
): RecallClient => {
  const auditLogger = core.security.audit.asScoped(request);
  const readAction = authz.actions.api.get(apiPrivileges.readContextEngine);
  const manageMemoryAction = authz.actions.api.get(apiPrivileges.manageMemory);
  // Checks the request's space, or globally without Spaces, like route authorization does.
  const checkPrivileges = authz.checkPrivilegesDynamicallyWithRequest(request);

  const assertEnabled = async ({ memory }: { memory: boolean }): Promise<void> => {
    const soClient = core.savedObjects.getScopedClient(request);
    const contextEngineEnabled = await core.uiSettings
      .asScopedToClient(soClient)
      .get<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID);
    if (!contextEngineEnabled) {
      throw new ContextEngineDisabledError();
    }
    const memoryEnabled =
      !memory ||
      (await core.uiSettings
        .globalAsScopedToClient(soClient)
        .get<boolean>(CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID));
    if (!memoryEnabled) {
      throw new MemoryDisabledError();
    }
  };

  const getRerankSettings = async (): Promise<RecallRerankSettings> => {
    const uiSettingsClient = core.uiSettings.asScopedToClient(
      core.savedObjects.getScopedClient(request)
    );
    const [enabled, configuredInferenceId] = await Promise.all([
      uiSettingsClient.get<boolean>(CONTEXT_ENGINE_RECALL_RERANKER_ENABLED_SETTING_ID),
      uiSettingsClient.get<string>(CONTEXT_ENGINE_RECALL_RERANKER_INFERENCE_ID_SETTING_ID),
    ]);
    const inferenceId = configuredInferenceId.trim();
    return { enabled, ...(inferenceId !== '' ? { inferenceId } : {}) };
  };

  /** Returns the user to recall for: `requestedUserId`, else the caller. */
  const resolveTargetUser = async (requestedUserId: string | undefined): Promise<string> => {
    const { privileges } = await checkPrivileges({ kibana: [readAction, manageMemoryAction] });
    const hasPrivilege = (action: string) =>
      privileges.kibana.some(({ privilege, authorized }) => privilege === action && authorized);
    if (!hasPrivilege(readAction)) {
      throw new MemoryForbiddenError(READ_REQUIRED_MESSAGE);
    }
    if (requestedUserId !== undefined && hasPrivilege(manageMemoryAction)) {
      return requestedUserId;
    }
    const callerUserId = await resolveCallerMemoryId({
      principal: core.security.authc.getPrincipal(request),
      getCurrentProfileId: () => core.userProfile.getCurrentProfileId({ request }),
    });
    const userId = requestedUserId ?? callerUserId;
    if (userId === undefined) {
      throw new MemoryForbiddenError(NO_PROFILE_MESSAGE);
    }
    if (userId !== callerUserId) {
      throw new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE);
    }
    return userId;
  };

  function recall(
    input: Omit<RecallInput, 'format'> & { format?: 'json' }
  ): Promise<RecallJsonResponse>;
  function recall(
    input: Omit<RecallInput, 'format'> & { format: 'yaml' }
  ): Promise<RecallYamlResponse>;
  function recall(input: RecallInput): Promise<RecallResponse>;
  async function recall({
    query,
    userId: requestedUserId,
    include,
    sessionIds,
    tokenBudget,
    format,
  }: RecallInput): Promise<RecallResponse> {
    const startedAt = Date.now();
    const memoryStores = extractRecallSessionStores(include);
    await assertEnabled({ memory: memoryStores.length > 0 });

    const runRecall = async (userId: string): Promise<RecallServiceResult> => {
      const aiIndexDataReadService = getAiIndexDataReadService({
        esClient: core.elasticsearch.client.asScoped(request).asCurrentUser,
        request,
      });
      const spaceId = resolveSpaceId(request);
      const rerank = await getRerankSettings();
      return recallService.recall(
        { aiIndexDataReadService, spaceId, rerank },
        {
          query,
          user_id: userId,
          include: [...include],
          ...(sessionIds !== undefined ? { session_ids: [...sessionIds] } : {}),
          ...(tokenBudget !== undefined ? { token_budget: tokenBudget } : {}),
          ...(format !== undefined ? { format } : {}),
        }
      );
    };

    // AI index reads are already audited as ai_index_query
    const auditStores = hasRecallSessionStores(memoryStores) ? memoryStores : undefined;
    let targetUserId = requestedUserId;
    let result: RecallServiceResult;
    try {
      targetUserId = await resolveTargetUser(requestedUserId);
      result = await runRecall(targetUserId);
    } catch (error) {
      if (auditStores !== undefined) {
        auditLogger.log(
          memoryRecallAuditEvent({
            stores: auditStores,
            targetUserId,
            error: toSafeAuditError(error),
          })
        );
      }
      analyticsService.reportRecall({
        outcome: 'failure',
        totalMs: Math.max(0, Date.now() - startedAt),
        errorType: errorTypeForTelemetry(error),
      });
      throw error;
    }

    if (auditStores !== undefined) {
      auditLogger.log(memoryRecallAuditEvent({ stores: auditStores, targetUserId }));
    }
    analyticsService.reportRecall({
      outcome: 'success',
      totalMs: Math.max(0, Date.now() - startedAt),
      tokensReturned: result.stats.tokensReturned,
      candidatesReranked: result.stats.candidatesReranked,
      resultsReturned: result.stats.resultsReturned,
    });
    return result.response;
  }

  return { recall };
};

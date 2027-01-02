/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchServiceStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import { isToolCallEvent } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgentAvailabilityConfig } from '@kbn/agent-builder-server/agents';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { NIGHTSHIFT_ONBOARDING_SUGGESTIONS_WORKFLOW_ID } from '@kbn/workflows/managed';
import { isLockAcquisitionError, type LockManagerService } from '@kbn/lock-manager';
import pRetry, { AbortError } from 'p-retry';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  MAX_ONBOARDING_PROGRESS_INTENT_LENGTH,
  MAX_ONBOARDING_PROGRESS_STEPS,
} from '../../common/onboarding';
import type {
  EnableOnboardingResponse,
  GetOnboardingResponse,
  OnboardingProgressStep,
  OnboardingSuggestionsExecution,
  OnboardingSuggestionsStatus,
  StartOnboardingSuggestionsResponse,
} from '../../common/onboarding';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { installAssistantAgent } from '../lib/install_assistant_agent';
import { installInvestigationAgent } from '../lib/install_investigation_agent';
import { OnboardingUnavailableError } from './errors';
import {
  ensureLocalElasticsearchConnector,
  findConnector,
  isLocalElasticsearchConnector,
  resolveLocalElasticsearchUrl,
} from './local_elasticsearch_connector';
import { parseSuggestions } from './parse_suggestions';
import {
  getConnectorsUnavailableMessage,
  getDependencyUnavailableMessage,
  getOnboardingWorkflowNotInstalledMessage,
  getWorkflowsUnavailableMessage,
} from '../routes/error_messages';

export { OnboardingUnavailableError };

const CONNECTOR_LOCK_RETRY_OPTIONS = { retries: 20, factor: 1, minTimeout: 500 } as const;

const withConnectorLock = <T>(
  lockManager: LockManagerService,
  spaceId: string,
  callback: () => Promise<T>
): Promise<T> =>
  pRetry(
    () =>
      lockManager
        .withLock(`nightshift-local-elasticsearch-connector-${spaceId}`, callback)
        .catch((error) => {
          throw isLockAcquisitionError(error) ? error : new AbortError(error);
        }),
    CONNECTOR_LOCK_RETRY_OPTIONS
  );

const connectorSnapshotSchema = lazySchema(() =>
  z.object({ nightshiftOnboardingConnectorIds: z.array(z.string()) })
);

export interface OnboardingClientDeps {
  workflowsManagement?: WorkflowsServerPluginSetup;
  agentBuilder?: AgentBuilderPluginStart;
  agentAvailability?: AgentAvailabilityConfig;
  /** The investigator is hidden from the picker while the assistant is enabled. */
  assistantEnabled?: boolean;
  actions?: ActionsPluginStart;
  elasticsearch?: ElasticsearchServiceStart;
  cloud?: CloudSetup;
  esHosts?: string[];
  lockManager?: LockManagerService;
}

/**
 * Per-space onboarding state. The first step, enabling Nightshift, is the investigation agent
 * being installed in the space. The rest lives in the executions of the onboarding suggestions
 * workflow: the latest execution's output holds the suggested first investigations.
 */
export interface OnboardingClient {
  /** `includeProgress`: add the running agent's tool calls (callers with the manage privilege). */
  get: (
    request: KibanaRequest,
    options?: { includeProgress?: boolean }
  ) => Promise<GetOnboardingResponse>;
  /** Enables Nightshift in the space: installs the investigation agent, and the assistant when enabled, there. */
  enable: (request: KibanaRequest) => Promise<EnableOnboardingResponse>;
  /** Starts an exploration run of the investigation agent. */
  start: (request: KibanaRequest) => Promise<StartOnboardingSuggestionsResponse>;
}

const IN_PROGRESS_STATUSES = new Set([
  'pending',
  'waiting',
  'waiting_for_input',
  'waiting_for_child',
  'running',
  'queued',
]);

const toStatus = (status: string): OnboardingSuggestionsStatus => {
  if (IN_PROGRESS_STATUSES.has(status)) return 'running';
  return status === 'completed' ? 'succeeded' : 'failed';
};

const needsRefresh = (execution: WorkflowExecutionDto, assignedIds: Set<string>): boolean => {
  const snapshot = connectorSnapshotSchema.safeParse(execution.context?.metadata);
  if (!snapshot.success) return true;
  const previousIds = new Set(snapshot.data.nightshiftOnboardingConnectorIds);
  return (
    previousIds.size !== assignedIds.size || [...assignedIds].some((id) => !previousIds.has(id))
  );
};

const toExecutionResponse = (
  execution: WorkflowExecutionDto,
  assignedIds: Set<string> | undefined
): OnboardingSuggestionsExecution => {
  const status = toStatus(execution.status);
  const output = (execution.context?.output ?? {}) as { suggestions?: unknown };
  return {
    execution_id: execution.id,
    status,
    started_at: execution.startedAt,
    finished_at: status === 'running' ? undefined : execution.finishedAt,
    error: execution.error?.message,
    ...(assignedIds && { needs_refresh: needsRefresh(execution, assignedIds) }),
    suggestions: status === 'succeeded' ? parseSuggestions(output) : undefined,
  };
};

/** Creates the client for the per-space Nightshift onboarding state. */
export const createOnboardingClient = ({
  getDeps,
  logger,
}: {
  getDeps: () => OnboardingClientDeps;
  logger: Logger;
}): OnboardingClient => {
  const getSpaceId = (request: KibanaRequest): string => request.spaceId;

  const getWorkflowsManagement = (): WorkflowsServerPluginSetup => {
    const { workflowsManagement } = getDeps();
    if (!workflowsManagement) {
      throw new OnboardingUnavailableError(getWorkflowsUnavailableMessage());
    }
    return workflowsManagement;
  };

  const isAgentInstalled = async (request: KibanaRequest): Promise<boolean> => {
    const { agentBuilder } = getDeps();
    if (!agentBuilder) return false;
    try {
      const registry = await agentBuilder.agents.getRegistry({ request });
      return await registry.has(NIGHTSHIFT_INVESTIGATION_AGENT_ID);
    } catch (error) {
      // Onboarding must still render; the step then asks to enable again.
      logger.warn(`Could not check the investigation agent: ${(error as Error).message}`);
      return false;
    }
  };

  /**
   * The newest tool calls of the agent exploring for this workflow execution. The agent execution
   * is found by the `workflow_execution_id` metadata the managed workflow's `suggest` step sets, so
   * that tag has to stay in the workflow definition. Best effort: progress is a nicety, never a
   * reason to fail the onboarding response.
   */
  const getProgress = async (
    request: KibanaRequest,
    workflowExecutionId: string
  ): Promise<OnboardingProgressStep[] | undefined> => {
    const executionService = getDeps().agentBuilder?.execution;
    if (!executionService) return undefined;
    try {
      const [agentExecution] = await executionService.findExecutions(request, {
        filter: { metadata: { workflow_execution_id: workflowExecutionId } },
        sort: { field: '@timestamp', order: 'desc' },
        size: 1,
      });
      if (!agentExecution) return undefined;
      const withEvents = await executionService.getExecution(agentExecution.executionId, {
        includeEvents: true,
      });
      // Only ids and the intent leave the server: params and results can hold queries and secrets.
      const steps = (withEvents?.events ?? [])
        .filter(isToolCallEvent)
        .map(({ data }): OnboardingProgressStep => {
          const intent = data.intent?.trim().slice(0, MAX_ONBOARDING_PROGRESS_INTENT_LENGTH);
          return {
            tool_call_id: data.tool_call_id,
            tool_id: data.tool_id,
            ...(intent ? { intent } : {}),
          };
        });
      return steps.length > 0 ? steps.slice(-MAX_ONBOARDING_PROGRESS_STEPS) : undefined;
    } catch (error) {
      logger.warn(
        `Could not read the onboarding agent's progress for execution "${workflowExecutionId}": ${
          (error as Error).message
        }`
      );
      return undefined;
    }
  };

  const getAssignedConnectorIds = async (
    request: KibanaRequest
  ): Promise<Set<string> | undefined> => {
    const { agentBuilder } = getDeps();
    if (!agentBuilder) return;
    try {
      const registry = await agentBuilder.agents.getRegistry({ request });
      const agent = await registry.get(NIGHTSHIFT_INVESTIGATION_AGENT_ID);
      return new Set(agent.configuration.connector_ids);
    } catch (error) {
      logger.warn(
        `Could not read the investigation agent's connectors: ${(error as Error).message}`
      );
    }
  };

  return {
    get: async (request, { includeProgress = false } = {}) => {
      const agentInstalled = await isAgentInstalled(request);
      const { management } = getWorkflowsManagement();
      const spaceId = getSpaceId(request);
      const { results } = await management.getWorkflowExecutions(
        {
          request,
          workflowId: NIGHTSHIFT_ONBOARDING_SUGGESTIONS_WORKFLOW_ID,
          sortField: 'createdAt',
          sortOrder: 'desc',
          size: 1,
          omitStepRuns: true,
        },
        spaceId
      );
      const [latest] = results;
      if (!latest) return { agent_installed: agentInstalled };
      const execution = await management.getWorkflowExecution(latest.id, spaceId, {
        includeOutput: true,
        omitStepExecutions: true,
        request,
      });
      if (!execution) return { agent_installed: agentInstalled };
      const assignedIds = agentInstalled ? await getAssignedConnectorIds(request) : undefined;
      const response = toExecutionResponse(execution, assignedIds);
      const progress =
        includeProgress && response.status === 'running'
          ? await getProgress(request, execution.id)
          : undefined;
      return {
        agent_installed: agentInstalled,
        execution: progress ? { ...response, progress } : response,
      };
    },

    enable: async (request) => {
      const {
        agentBuilder,
        agentAvailability,
        assistantEnabled,
        actions,
        elasticsearch,
        cloud,
        esHosts,
        lockManager,
      } = getDeps();
      if (!agentBuilder || !agentAvailability) {
        throw new OnboardingUnavailableError(getDependencyUnavailableMessage('Agent Builder'));
      }

      const spaceId = getSpaceId(request);
      await installInvestigationAgent({
        agentBuilder,
        spaceId,
        availability: agentAvailability,
      });
      if (assistantEnabled) {
        await installAssistantAgent({ agentBuilder, spaceId, availability: agentAvailability });
      }
      logger.info(`Enabled nightshift in space "${spaceId}": investigation agent installed`);

      try {
        if (!actions || !elasticsearch || !lockManager) {
          throw new OnboardingUnavailableError(getConnectorsUnavailableMessage());
        }
        // The connector has a fixed id per space and its read-only API key is named after that id,
        // so deleting the connector invalidates the key. Under a lock, a failed attach deletes the
        // connector it created, so none is left with a live key. A connector that no longer
        // exists is skipped, so the local one is created again.
        await withConnectorLock(lockManager, spaceId, async () => {
          const registry = await agentBuilder.agents.getRegistry({ request });
          const agent = await registry.get(NIGHTSHIFT_INVESTIGATION_AGENT_ID);
          const currentConnectorIds = agent.configuration.connector_ids ?? [];
          const actionsClient = await actions.getActionsClientWithRequest(request);
          const attachedConnectors = await Promise.all(
            currentConnectorIds.map((id) => findConnector(actionsClient, id))
          );
          const hasLocalConnector = attachedConnectors.some(
            (connector) => connector && isLocalElasticsearchConnector(connector, spaceId)
          );
          if (hasLocalConnector) return;

          const { connectorId, created } = await ensureLocalElasticsearchConnector({
            esClient: elasticsearch.client.asScoped(request).asCurrentUser,
            actionsClient,
            spaceId,
            url: resolveLocalElasticsearchUrl({ cloud, elasticsearch, esHosts }),
            logger,
          });
          try {
            if (!currentConnectorIds.includes(connectorId)) {
              await registry.update(NIGHTSHIFT_INVESTIGATION_AGENT_ID, {
                configuration: { connector_ids: [...currentConnectorIds, connectorId] },
              });
            }
          } catch (error) {
            if (!created) throw error;
            try {
              await actionsClient.delete({ id: connectorId });
            } catch (deleteError) {
              logger.warn(
                `Could not delete unattached local Elasticsearch connector "${connectorId}": ${
                  (deleteError as Error).message
                }`
              );
            }
            throw error;
          }
          logger.info(
            `Added local Elasticsearch connector "${connectorId}" to the investigation agent in space "${spaceId}"`
          );
        });
      } catch (error) {
        logger.error(
          `Could not add the local Elasticsearch connector to the investigation agent in space "${spaceId}": ` +
            `connector: ${(error as Error).message}`
        );
      }

      return { agent_installed: true };
    },

    start: async (request) => {
      const { management } = getWorkflowsManagement();
      const spaceId = getSpaceId(request);
      const workflow = await management.getWorkflow(
        NIGHTSHIFT_ONBOARDING_SUGGESTIONS_WORKFLOW_ID,
        spaceId,
        request
      );
      if (!workflow?.definition) {
        throw new OnboardingUnavailableError(getOnboardingWorkflowNotInstalledMessage());
      }
      const assignedIds = await getAssignedConnectorIds(request);
      const executionId = await management.runWorkflow(
        { ...workflow, definition: workflow.definition },
        spaceId,
        {},
        request,
        'nightshift-onboarding',
        assignedIds && { nightshiftOnboardingConnectorIds: [...assignedIds] }
      );
      logger.info(`Started onboarding suggestions, execution_id=${executionId}`);
      return { execution_id: executionId };
    },
  };
};

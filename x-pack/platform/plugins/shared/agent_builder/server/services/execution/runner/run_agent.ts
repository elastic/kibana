/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type AgentHandlerContext,
  type ExternalWorkspaceFs,
  type ScopedRunnerRunAgentParams,
  type RunAgentReturn,
} from '@kbn/agent-builder-server';
import { applyAgentApprovals } from '@kbn/agent-builder-common';
import { getConnectorProvider } from '@kbn/inference-common';
import { getCurrentSpaceId } from '../../../utils/spaces';
import { withAgentSpan } from '../../../tracing';
import { createAgentHandler } from '../run_agent/create_handler';
import { resolveTelemetryOrigin } from '../utils/pending_round';
import {
  createAgentEventEmitter,
  forkContextForAgentRun,
  createAttachmentsService,
  createToolProvider,
  createSkillsService,
  createFilesystemServices,
  resolveDeploymentContext,
  createSubAgentExecutor,
} from './utils';
import { createPluginsService } from './utils/plugins';
import { createConnectorSkillsService } from './utils/connector_skills_service';
import { createContextEngineService } from './utils/context_engine_service';
import type { RunnerManager } from './runner';

export const createAgentHandlerContext = async <TParams = Record<string, unknown>>({
  agentExecutionParams,
  manager,
  externalWorkspaceFs,
}: {
  agentExecutionParams: ScopedRunnerRunAgentParams;
  manager: RunnerManager;
  externalWorkspaceFs?: ExternalWorkspaceFs;
}): Promise<AgentHandlerContext> => {
  const { onEvent } = agentExecutionParams;
  const {
    request,
    spaces,
    elasticsearch,
    http,
    savedObjects,
    modelProvider,
    toolsService,
    attachmentsService,
    renderersService,
    conversationEventsService,
    resultStore,
    skillsStore,
    attachmentStateManager,
    logger,
    promptManager,
    stateManager,
    skillServiceStart,
    pluginsServiceStart,
    actions,
    contextEngine,
    toolManager,
    analyticsService,
    trackingService,
    experimentalFeatures,
    projectRouting,
    conversationTemplates,
    deductive,
    deploymentInfo,
    licensing,
  } = manager.deps;

  const spaceId = getCurrentSpaceId({ request, spaces });
  const toolRegistry = await toolsService.getRegistry({ request });
  const agentRegistry = await manager.deps.agentsService.getRegistry({ request });
  // Under a bound service account's credential the conversation still belongs to the caller.
  const { owner, runAs } = manager.deps;
  const conversationClient = owner
    ? await manager.deps.conversationService.getScopedClientAsUser({
        request,
        user: { ...owner, isAdmin: false },
        runAs: runAs?.serviceAccountId,
      })
    : await manager.deps.conversationService.getScopedClient({ request });
  const deployment = await resolveDeploymentContext({
    deploymentInfo,
    request,
    spaces,
    licensing,
    logger,
  });

  const { filesystemService, bashService } = await createFilesystemServices({
    manager,
    experimentalFeatures,
    workspaceId: agentExecutionParams.agentParams?.conversation?.workspace_id,
    persistWorkspace: manager.deps.conversationAccess === 'readWrite',
    spaceId,
    externalWorkspaceFs,
  });

  return {
    request,
    spaceId,
    runAs: runAs?.serviceAccountId,
    deployment,
    defaultModel: manager.deps.defaultModel,
    logger,
    modelProvider,
    esClient: elasticsearch.client.asScoped(
      request,
      projectRouting
        ? { projectRouting: 'expression', value: projectRouting }
        : {
            projectRouting: 'space',
          }
    ),
    selfClient: http.selfClient,
    savedObjectsClient: savedObjects.getScopedClient(request),
    runner: manager.getRunner(),
    toolRegistry,
    toolProvider: createToolProvider({
      registry: toolRegistry,
      runner: manager.getRunner(),
      request,
    }),
    resultStore,
    skillsStore,
    attachmentStateManager,
    stateManager,
    promptManager,
    attachments: createAttachmentsService({
      attachmentsStart: attachmentsService,
      toolsStart: toolsService,
      request,
      spaceId,
      runner: manager.getRunner(),
    }),
    skills: await createSkillsService({
      skillServiceStart,
      toolsServiceStart: toolsService,
      request,
      spaceId,
      runner: manager.getRunner(),
    }),
    renderers: renderersService,
    conversationEvents: conversationEventsService,
    conversationTemplates,
    plugins: createPluginsService({ pluginsServiceStart, request }),
    connectorSkills: createConnectorSkillsService({ actions, request, logger }),
    contextEngine: createContextEngineService({ contextEngine, request, logger }),
    toolManager,
    events: createAgentEventEmitter({ eventHandler: onEvent, context: manager.context }),
    hooks: manager.deps.hooks,
    experimentalFeatures,
    executionMode: manager.deps.executionMode,
    interactivity: manager.deps.interactivity,
    parentExecutionId: manager.deps.parentExecutionId,
    conversationAccess: manager.deps.conversationAccess,
    subAgentExecutor: manager.deps.subAgentExecutor,
    agentRegistry,
    conversationClient,
    ...(deductive ? { deductive } : {}),
    analyticsService,
    trackingService,
    filesystemService,
    bashService,
    aiIndexResolver: manager.deps.agentsService.getAiIndexResolver(),
  };
};

export const runAgent = async ({
  agentExecutionParams,
  parentManager,
}: {
  agentExecutionParams: ScopedRunnerRunAgentParams;
  parentManager: RunnerManager;
}): Promise<RunAgentReturn> => {
  const { agentId, agentParams, executionId } = agentExecutionParams;
  const { agentsService, request, modelProvider, runAs } = parentManager.deps;

  const resolveAgent = async () => {
    const agentRegistry = await agentsService.getRegistry({ request });
    const resolvedAgent = await agentRegistry.get(agentId, {
      access: 'use',
      ...(runAs ? { runAs: runAs.serviceAccountId } : {}),
    });
    // Layer runtime overrides onto the agent's own config first, then merge with the type base.
    const agentWithOverrides = {
      ...resolvedAgent,
      configuration: {
        ...resolvedAgent.configuration,
        ...(agentParams.configurationOverrides || {}),
      },
    };
    const configuration = await agentsService.resolveAgentConfiguration({
      agent: agentWithOverrides,
      request,
    });
    return { agent: resolvedAgent, effectiveConfiguration: configuration };
  };

  const [{ agent, effectiveConfiguration }, { chatModel }] = await Promise.all([
    resolveAgent(),
    modelProvider.getDefaultModel(),
  ]);
  const providerName = getConnectorProvider(chatModel.getConnector());

  const forkedContext = forkContextForAgentRun({
    parentContext: parentManager.context,
    agentId,
    agentName: agent.name,
    executionId,
    conversationId: agentParams.conversation?.id,
    origin: resolveTelemetryOrigin({
      conversation: agentParams.conversation,
      requestOrigin: agentParams.origin?.type,
    }),
  });

  // Stored defaults are read from the agent itself, never from runtime overrides.
  const interactivity = applyAgentApprovals({
    interactivity: parentManager.deps.interactivity,
    approvals: agent.configuration.approvals,
  });
  const manager = parentManager.createChild(forkedContext, {
    agentConfiguration: effectiveConfiguration,
    interactivity,
    subAgentExecutor: createSubAgentExecutor({
      request,
      getExecutionService: parentManager.deps.getExecutionService,
      projectRouting: parentManager.deps.projectRouting,
      interactivity,
      workflowExecutionId: parentManager.deps.workflowExecutionId,
    }),
  });

  const agentResult = await withAgentSpan(
    { agent, conversationId: agentParams.conversation?.id, providerName },
    async () => {
      const agentHandler = createAgentHandler({ agent, effectiveConfiguration });
      const agentTypeDef = parentManager.deps.agentsService.getAgentType?.(agent.type);
      const externalWorkspaceFs = agentTypeDef?.getExternalWorkspaceFs
        ? await agentTypeDef.getExternalWorkspaceFs({
            request,
            spaceId: getCurrentSpaceId({ request, spaces: parentManager.deps.spaces }),
            conversationId: agentParams.conversation?.id,
            agentConfiguration: effectiveConfiguration,
          })
        : undefined;
      const agentHandlerContext = await createAgentHandlerContext({
        agentExecutionParams,
        manager,
        externalWorkspaceFs,
      });
      return await agentHandler(
        {
          runId: manager.context.runId,
          agentParams,
          abortSignal: manager.deps.abortSignal,
        },
        agentHandlerContext
      );
    }
  );

  return {
    result: agentResult.result,
  };
};

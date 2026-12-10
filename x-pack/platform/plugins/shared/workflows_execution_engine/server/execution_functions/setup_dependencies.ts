/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, WorkflowRepository } from '@kbn/workflows';
import { isGraphBuildError, WorkflowGraph } from '@kbn/workflows/graph';
import { setWorkflowEventChainContext } from '@kbn/workflows-extensions/server';
import { finalizeWorkflowStartFailure } from './finalize_workflow_start_failure';
import { WorkflowGraphSetupError } from './workflow_graph_setup_error';
import type { WorkflowsExecutionEngineConfig } from '../config';

import { ConnectorExecutor } from '../connector_executor';
import { defaultWorkflowSettings } from '../default_workflow_settings';
import { emitWorkflowStartFailureEvent } from '../lib/emit_workflow_start_failure_event';
import {
  extractEventChainDepthFromExecution,
  extractEventChainVisitedWorkflowIdsFromExecution,
  mergeEmitterWorkflowIntoEventChainVisited,
} from '../lib/telemetry/utils/extract_execution_metadata';
import { WorkflowExecutionTelemetryClient } from '../lib/telemetry/workflow_execution_telemetry_client';
import { LogsRepository } from '../repositories/logs_repository';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { loadWorkflowSecrets, WorkflowSecretsError } from '../secrets/workflow_secrets';
import { NodesFactory } from '../step/nodes_factory';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import type { WorkflowsExecutionEnginePluginStart } from '../types';
import { StepExecutionRuntimeFactory } from '../workflow_context_manager/step_execution_runtime_factory';
import { StepIoService } from '../workflow_context_manager/step_io_service';
import type { ContextDependencies } from '../workflow_context_manager/types';
import { WorkflowExecutionCursor } from '../workflow_context_manager/workflow_execution_cursor';
import { WorkflowExecutionRuntimeManager } from '../workflow_context_manager/workflow_execution_runtime_manager';
import { WorkflowExecutionState } from '../workflow_context_manager/workflow_execution_state';
import { WorkflowRuntimeGraph } from '../workflow_context_manager/workflow_runtime_graph';

import { WorkflowEventLoggerFactory, WorkflowEventQueue } from '../workflow_event_logger';
import { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

export async function setupDependencies(
  workflowRunId: string,
  spaceId: string,
  logger: Logger,
  config: WorkflowsExecutionEngineConfig,
  dependencies: ContextDependencies,
  workflowExecutionRepository: WorkflowExecutionRepository,
  stepExecutionRepository: StepExecutionRepository,
  fakeRequest?: KibanaRequest,
  workflowsExecutionEngine?: WorkflowsExecutionEnginePluginStart
) {
  const { coreStart, actions, taskManager, workflowsExtensions } = dependencies;

  await workflowsExtensions.isReady();

  // Get ES client from core services (guaranteed to be available at task execution time)
  const internalEsClient = coreStart.elasticsearch.client.asInternalUser;

  const workflowRepository = new WorkflowRepository({
    esClient: internalEsClient,
    logger,
  });

  const workflowExecution = await workflowExecutionRepository.getWorkflowExecutionById(
    workflowRunId,
    spaceId
  );

  if (!workflowExecution) {
    throw new Error(`Workflow execution with ID ${workflowRunId} not found`);
  }

  if (!fakeRequest) {
    logger.error('Cannot execute a workflow without Kibana Request');
    throw new Error(
      `Workflow execution id ${workflowRunId} cannot execute a workflow without Kibana Request`
    );
  }

  const eventChainDepth = extractEventChainDepthFromExecution(workflowExecution) ?? -1;
  const baseVisited = extractEventChainVisitedWorkflowIdsFromExecution(
    workflowExecution,
    config.eventDriven.maxChainDepth
  );
  const visitedWorkflowIds = mergeEmitterWorkflowIntoEventChainVisited(
    baseVisited,
    workflowExecution.workflowId,
    config.eventDriven.maxChainDepth
  );
  setWorkflowEventChainContext(fakeRequest, {
    depth: eventChainDepth,
    sourceExecutionId: workflowExecution.id,
    ...(visitedWorkflowIds.length > 0 ? { visitedWorkflowIds } : {}),
  });

  // Compiling the definition into its execution graph can throw a GraphBuildError
  // for a structurally-unsupported workflow (currently only the parallel-branch
  // constraints: nested flow-control / unsupported step types inside a branch
  // body). This same rule is validated in the editor (see the client-side
  // `validateGraphBuild`, which squiggles the offending step), so authored-in-UI
  // workflows are rejected before they ever run. This block is the defense-in-depth
  // runtime net for the paths that bypass the editor — API/programmatic creation,
  // imports, or workflows authored before the constraint existed. It is a permanent
  // author error, not a transient fault, so we mark the execution FAILED with the
  // actionable message and rethrow a typed, non-retryable error — otherwise the raw
  // throw escapes the task runner and the run is force-recovered into an opaque
  // "Execution abandoned" TaskRecoveryError with no failure reason and no step records.
  let compiledGraph: WorkflowGraph;
  try {
    compiledGraph = WorkflowGraph.fromWorkflowDefinition(
      workflowExecution.workflowDefinition,
      defaultWorkflowSettings
    );
  } catch (error) {
    if (isGraphBuildError(error)) {
      const finishedAt = new Date();
      const executionError = { type: 'GraphBuildError', message: error.message };
      const duration = finishedAt.getTime() - new Date(workflowExecution.startedAt).getTime();
      await workflowExecutionRepository.updateWorkflowExecution({
        id: workflowRunId,
        status: ExecutionStatus.FAILED,
        error: executionError,
        finishedAt: finishedAt.toISOString(),
        duration,
      });
      await publishFinishedWorkflowExecution(workflowExecution, {
        status: ExecutionStatus.FAILED,
        error: executionError,
        finishedAt: finishedAt.toISOString(),
        duration,
      });
      logger.error(
        `Workflow execution ${workflowRunId} failed to build its execution graph: ${error.message}`
      );
      throw new WorkflowGraphSetupError(error.message);
    }
    throw error;
  }

  // If the execution is for a specific step, narrow the graph to that step
  if (workflowExecution.stepId) {
    compiledGraph = compiledGraph.getStepGraph(workflowExecution.stepId);
  }

  const workflowExecutionGraph = new WorkflowRuntimeGraph(
    compiledGraph,
    workflowExecution.scopeStack ?? []
  );

  const scopedActionsClient = await actions.getActionsClientWithRequest(fakeRequest);
  const connectorExecutor = new ConnectorExecutor(scopedActionsClient, {
    id: workflowExecution.id,
    workflowId: workflowExecution.workflowId,
    executedByUser: workflowExecution.executedByUser,
    effectiveIdentity: workflowExecution.effectiveIdentity,
  });

  const logsRepository = new LogsRepository(dependencies.coreStart.dataStreams, logger);
  const eventQueue = new WorkflowEventQueue(logsRepository, logger);
  const workflowEventLoggerFactory = new WorkflowEventLoggerFactory(
    logger,
    eventQueue,
    config.logging.console
  );

  const workflowLogger = workflowEventLoggerFactory.createLogger({
    workflowId: workflowExecution.workflowId,
    workflowName: workflowExecution.workflowDefinition.name,
    executionId: workflowExecution.id,
    spaceId: workflowExecution.spaceId,
  });

  const executionsIoDataClient = workflowsExecutionEngine?.__internalStorage.executionsIoDataClient;
  if (!executionsIoDataClient) {
    throw new Error('Executions IO data client is not available');
  }

  const workflowExecutionState = new WorkflowExecutionState(
    workflowExecution as EsWorkflowExecution,
    workflowExecutionRepository,
    stepExecutionRepository,
    logger
  );

  const stepIoService = new StepIoService({
    ioClient: executionsIoDataClient,
    maxBytes: config.eviction.maxCacheSize.getValueInBytes(),
    maxEntryBytes: config.eviction.minPayloadSize.getValueInBytes(),
    logger,
  });

  // Create telemetry client
  const telemetryClient = new WorkflowExecutionTelemetryClient(coreStart.analytics, logger);

  const workflowExecutionCursor = new WorkflowExecutionCursor({
    workflowExecutionGraph,
    nodeId: workflowExecution.currentNodeId,
    stackFrames: workflowExecution.scopeStack,
  });

  // Create workflow runtime first (simpler, fewer dependencies)
  const workflowRuntime = new WorkflowExecutionRuntimeManager({
    workflowExecution: workflowExecution as EsWorkflowExecution,
    workflowExecutionCursor,
    workflowLogger,
    workflowExecutionState,
    stepIoService,
    coreStart,
    dependencies,
    telemetryClient,
  });

  const esClient: ElasticsearchClient =
    coreStart.elasticsearch.client.asScoped(fakeRequest).asCurrentUser;

  const workflowTaskManager = new WorkflowTaskManager(taskManager);

  const enhancedDependencies: ContextDependencies = {
    ...dependencies,
    workflowRepository,
    workflowExecutionRepository,
    stepExecutionRepository,
    workflowsExecutionEngine,
    spaceId,
    request: fakeRequest,
  };

  // The secrets are read before any step runs, by every task run, including one that resumes,
  // after the caller's task-start checks pass so skipped, denied, or parked runs do not resolve them.
  // Returns false when a `WorkflowSecretsError` has already ended the execution.
  const loadSecrets = async (): Promise<boolean> => {
    try {
      const workflowSecrets = await loadWorkflowSecrets({
        execution: workflowExecution,
        request: fakeRequest,
        secretsStart: dependencies.secretsStart,
        workflowRepository,
      });
      enhancedDependencies.workflowSecrets = workflowSecrets;
      workflowLogger.setSecretScrubber(workflowSecrets?.scrubber);
      workflowExecutionState.setSecretScrubber(workflowSecrets?.scrubber);
      return true;
    } catch (error) {
      if (!(error instanceof WorkflowSecretsError)) {
        throw error;
      }
      // A resumed run can fail here after its first steps, so a requested cancel or a run that has
      // already finished must win, and the steps left open are closed.
      const finishedExecution = await finalizeWorkflowStartFailure({
        workflowRunId,
        spaceId,
        error: { type: error.name, message: error.message },
        workflowExecutionRepository,
        stepExecutionRepository,
      });
      logger.error(
        `Workflow execution ${workflowRunId} could not get its secrets: ${error.message}`
      );
      if (finishedExecution?.status === ExecutionStatus.FAILED && workflowsExecutionEngine) {
        await emitWorkflowStartFailureEvent({
          execution: finishedExecution,
          request: fakeRequest,
          emitEvent: workflowsExecutionEngine.triggerEvents.emitEvent,
          logger,
          maxEventChainDepth: config.eventDriven.maxChainDepth,
        });
      }
      // The caller runs the clean-up of a finished run.
      return false;
    }
  };

  const stepExecutionRuntimeFactory = new StepExecutionRuntimeFactory({
    workflowExecutionGraph,
    workflowExecutionState,
    stepIoService,
    workflowLogger,
    esClient,
    fakeRequest,
    coreStart,
    dependencies: enhancedDependencies,
  });

  const nodesFactory = new NodesFactory(
    connectorExecutor,
    workflowRuntime,
    workflowLogger,
    workflowExecutionGraph,
    stepExecutionRuntimeFactory,
    enhancedDependencies,
    stepIoService,
    workflowExecutionState
  );

  return {
    workflowExecutionGraph,
    workflowRuntime,
    stepExecutionRuntimeFactory,
    workflowExecutionState,
    stepIoService,
    workflowLogger,
    eventQueue,
    workflowTaskManager,
    nodesFactory,
    workflowExecutionRepository,
    esClient,
    telemetryClient,
    workflowExecutionCursor,
    loadSecrets,
  };
}

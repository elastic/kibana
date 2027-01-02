/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ZodObject } from '@kbn/zod/v4';
import type { ToolResult, ToolType } from '@kbn/agent-builder-common';
import { isExcludedFromFilestore } from '@kbn/agent-builder-common/tools';
import { createBadRequestError, HookLifecycle, ToolResultType } from '@kbn/agent-builder-common';
import { withExecuteToolSpan, markToolSpanAsError } from '@kbn/inference-tracing';
import type {
  AfterToolCallHookContext,
  BeforeToolCallHookContext,
  RunToolReturn,
  ToolHandlerContext,
  ToolHandlerReturn,
} from '@kbn/agent-builder-server';
import { getAgentFromRunContext } from '@kbn/agent-builder-server';
import type {
  ScopedRunnerRunToolsParams,
  ScopedRunnerRunInternalToolParams,
} from '@kbn/agent-builder-server/runner';
import { generateFakeToolCallId } from '@kbn/agent-builder-genai-utils/langchain';
import { createErrorResult, createNonInteractiveDeclinedResult } from '@kbn/agent-builder-server';
import type {
  InternalToolDefinition,
  ToolHandlerCallContext,
} from '@kbn/agent-builder-server/tools';
import { isToolHandlerStandardReturn } from '@kbn/agent-builder-server/tools';
import { getToolResultId } from '@kbn/agent-builder-server/tools';
import { ConfirmationStatus } from '@kbn/agent-builder-common/agents';
import { AGENT_BUILDER_TOOL_TIMEOUT_SETTING_ID } from '@kbn/management-settings-ids';
import { getCurrentSpaceId } from '../../../utils/spaces';
import { TOOL_CALL_SOURCE_ATTR, TOOL_TIMEOUT_MS_ATTR } from '../../../tracing/attributes';
import { ToolCallSource } from '../../../telemetry';
import {
  forkContextForToolRun,
  createToolEventEmitter,
  createToolProvider,
  createSkillsService,
  createToolScope,
} from './utils';
import { toolConfirmationId, createToolConfirmationPrompt } from './utils/prompts';
import { enforceResultSizeLimit } from './utils/enforce_result_size_limit';
import { withRequestTimeout } from './utils/with_request_timeout';
import { withToolDeadline, isToolTimeoutError } from './utils/with_tool_deadline';
import type { RunnerManager } from './runner';

export const runTool = async <TParams = Record<string, unknown>>({
  toolExecutionParams,
  parentManager,
}: {
  toolExecutionParams: ScopedRunnerRunToolsParams<TParams>;
  parentManager: RunnerManager;
}): Promise<RunToolReturn> => {
  const { trackingService, toolsService, request } = parentManager.deps;
  const { toolId, ...scopedParams } = toolExecutionParams;

  const toolRegistry = await toolsService.getRegistry({ request });
  const tool = (await toolRegistry.get(toolId)) as InternalToolDefinition<
    ToolType,
    any,
    ZodObject<any>
  >;

  if (trackingService) {
    try {
      trackingService.trackToolCall(toolId, ToolCallSource.API);
    } catch (error) {
      /* empty */
    }
  }

  return runInternalTool({ toolExecutionParams: { ...scopedParams, tool }, parentManager });
};

export const runInternalTool = async <TParams = Record<string, unknown>>({
  toolExecutionParams,
  parentManager,
}: {
  toolExecutionParams: ScopedRunnerRunInternalToolParams<TParams>;
  parentManager: RunnerManager;
}): Promise<RunToolReturn> => {
  const {
    tool,
    toolParams: initialToolParams,
    toolCallId = generateFakeToolCallId(),
    source = 'unknown',
    // the results of a direct call, or of a call made by another tool, go to that caller only
    storeResults = !isDirectCall(source) && parentManager.context.stack.at(-1)?.type !== 'tool',
  } = toolExecutionParams;

  const context = forkContextForToolRun({
    parentContext: parentManager.context,
    toolId: tool.id,
    toolCallId,
    source,
  });
  const manager = parentManager.createChild(context);
  const { resultStore, promptManager } = manager.deps;

  let toolParams = initialToolParams as unknown as Record<string, unknown>;
  const hooks = manager.deps.hooks;

  const hookContext: BeforeToolCallHookContext = {
    toolId: tool.id,
    toolCallId,
    toolParams,
    source,
    request: manager.deps.request,
    abortSignal: manager.deps.abortSignal,
  };
  const beforeToolHooksResult = await hooks.run(HookLifecycle.beforeToolCall, hookContext);
  toolParams = beforeToolHooksResult.toolParams;

  const interactivityDisabled = !manager.deps.interactivity.enabled;

  const defaultTimeoutMs = manager.deps.toolTimeoutMs;
  const timeoutOverride =
    defaultTimeoutMs !== undefined && tool.getTimeoutOverride
      ? await tool.getTimeoutOverride({ defaultTimeoutMs })
      : undefined;
  const timeoutLabel = timeoutOverride?.label ?? AGENT_BUILDER_TOOL_TIMEOUT_SETTING_ID;

  const toolHandlerExecutionParams: ToolHandlerExecutionParams<TParams> = {
    toolId: tool.id,
    toolCallId,
    source,
    toolParams: toolParams as TParams,
    onEvent: toolExecutionParams.onEvent ?? (() => undefined),
  };

  let toolHandlerContext: ToolHandlerContext | undefined;

  // only perform pre-call confirmation prompt when the agent is calling the tool
  if (tool.confirmation && source === 'agent') {
    if (tool.confirmation.askUser === 'once' || tool.confirmation.askUser === 'always') {
      // Non-interactive execution — auto-decline HITL prompts
      if (interactivityDisabled) {
        return {
          results: [
            createNonInteractiveDeclinedResult(
              'Agent running in non-interactive mode, user input not available - execution was declined'
            ),
          ],
        };
      }

      const confirmationId = toolConfirmationId({
        toolId: tool.id,
        toolCallId,
        policyMode: tool.confirmation.askUser,
      });
      const { status: confirmStatus } = promptManager.getConfirmationStatus(confirmationId);

      if (confirmStatus === ConfirmationStatus.rejected) {
        return {
          results: [createErrorResult('The user chose not to proceed with this action.')],
        };
      }

      if (confirmStatus === ConfirmationStatus.unprompted) {
        let definition;
        if (tool.confirmation.getConfirmation) {
          toolHandlerContext = await createToolHandlerContext({
            toolExecutionParams: toolHandlerExecutionParams,
            manager,
            toolTimeoutOverrideMs: timeoutOverride?.timeoutMs,
          });
          definition = await tool.confirmation.getConfirmation({
            toolParams,
            context: toolHandlerContext,
          });
        }
        return {
          prompt: createToolConfirmationPrompt({ confirmationId, tool, definition }),
        };
      }
    }
  }

  const startTime = Date.now();
  toolHandlerContext ??= await createToolHandlerContext({
    toolExecutionParams: toolHandlerExecutionParams,
    manager,
    toolTimeoutOverrideMs: timeoutOverride?.timeoutMs,
  });

  const { toolTimeoutMs } = toolHandlerContext;

  const toolReturn = await withExecuteToolSpan(
    tool.id,
    {
      attributes: {
        [TOOL_CALL_SOURCE_ATTR]: source,
        ...(toolTimeoutMs !== undefined ? { [TOOL_TIMEOUT_MS_ATTR]: toolTimeoutMs } : {}),
      },
      tool: { input: toolParams, toolCallId, description: tool.description },
    },
    async (span): Promise<ToolHandlerReturn> => {
      const schema = await tool.getSchema();
      const validation = schema.safeParse(toolParams);
      if (validation.error) {
        throw createBadRequestError(
          `Tool ${tool.id} was called with invalid parameters: ${validation.error.message}`
        );
      }

      try {
        const toolHandler = await tool.getHandler();
        const result = await withToolDeadline(
          () => toolHandler(validation.data as Record<string, unknown>, toolHandlerContext),
          toolTimeoutMs
        );
        if (isToolHandlerStandardReturn(result) && hasOnlyErrorResults(result.results) && span) {
          markToolSpanAsError(span, { result: result.results });
        }
        return result;
      } catch (err) {
        if (span) {
          markToolSpanAsError(span, { error: err });
        }
        if (isToolTimeoutError(err)) {
          return {
            results: [
              createErrorResult({
                message: `Tool ${tool.id} timed out after ${err.timeoutMs / 1000}s (${timeoutLabel}). Do not re-run the same call unchanged.`,
                metadata: {
                  timeout_ms: err.timeoutMs,
                  timeout_source: timeoutLabel,
                },
              }),
            ],
          };
        }
        return {
          results: [createErrorResult(err.message)],
        };
      }
    }
  );

  const duration = Date.now() - startTime;

  let runToolReturn: RunToolReturn;
  if (isToolHandlerStandardReturn(toolReturn)) {
    const resultsWithIds = toolReturn.results.map<ToolResult>(
      (result) =>
        ({
          ...result,
          tool_result_id: result.tool_result_id ?? getToolResultId(),
        }) as ToolResult
    );
    // Storage guardrail: cap the total persisted size of the results that can be stored
    const limited = storeResults ? enforceResultSizeLimit(resultsWithIds) : undefined;
    const guardedResults = limited?.results ?? resultsWithIds;
    runToolReturn = { results: guardedResults };

    reportToolCallTelemetry({
      parentManager,
      toolId: tool.id,
      toolType: tool.type,
      toolCallId,
      source,
      results: resultsWithIds,
      resultBytes: limited?.originalBytes,
      resultTruncated: limited?.truncated,
      duration,
    });
  } else {
    // On-demand HITL prompt from tool handler
    if (interactivityDisabled) {
      runToolReturn = {
        results: [
          createNonInteractiveDeclinedResult(
            'Agent running in non-interactive mode, user input not available - execution was declined'
          ),
        ],
      };
    } else {
      runToolReturn = { prompt: toolReturn.prompt };
    }
  }

  const postContext: AfterToolCallHookContext = {
    toolId: tool.id,
    toolCallId,
    toolParams,
    source,
    request: manager.deps.request,
    toolReturn: runToolReturn,
    abortSignal: manager.deps.abortSignal,
    toolHandlerContext,
  };
  const afterToolHooksResult = await hooks.run(HookLifecycle.afterToolCall, postContext);
  runToolReturn = afterToolHooksResult.toolReturn;

  if (runToolReturn.results && storeResults && !isExcludedFromFilestore(tool.id)) {
    resultStore.add({
      tool_id: tool.id,
      tool_call_id: toolCallId,
      params: toolParams,
      results: runToolReturn.results,
    });
  }

  return runToolReturn;
};

type ToolHandlerExecutionParams<TParams = Record<string, unknown>> = Pick<
  Required<ScopedRunnerRunToolsParams<TParams>>,
  'onEvent' | 'toolId' | 'toolCallId' | 'toolParams' | 'source'
>;

export const createToolHandlerContext = async <TParams = Record<string, unknown>>({
  manager,
  toolExecutionParams,
  toolTimeoutOverrideMs,
}: {
  toolExecutionParams: ToolHandlerExecutionParams<TParams>;
  manager: RunnerManager;
  /** Tool-specific time limit that replaces the space default for this call. */
  toolTimeoutOverrideMs?: number;
}): Promise<ToolHandlerContext> => {
  const { onEvent, toolId, toolCallId, toolParams, source } = toolExecutionParams;
  const {
    request,
    elasticsearch,
    savedObjects,
    modelProvider,
    toolsService,
    resultStore,
    skillsStore,
    skillLoads,
    attachmentStateManager,
    logger,
    promptManager,
    stateManager,
    skillServiceStart,
    toolManager,
    experimentalFeatures,
    toolTimeoutMs: defaultToolTimeoutMs,
    projectRouting,
  } = manager.deps;
  const toolTimeoutMs = toolTimeoutOverrideMs ?? defaultToolTimeoutMs;
  const spaceId = getCurrentSpaceId({ request });
  const savedObjectsClient = savedObjects.getScopedClient(request);

  const callContext: ToolHandlerCallContext = {
    toolId,
    toolCallId,
    callSource: source,
  };

  return {
    callContext,
    request,
    spaceId,
    logger,
    esClient: withRequestTimeout(
      elasticsearch.client.asScoped(
        request,
        projectRouting
          ? { projectRouting: 'expression', value: projectRouting }
          : {
              projectRouting: 'space',
            }
      ),
      toolTimeoutMs
    ),
    savedObjectsClient,
    modelProvider,
    runner: manager.getRunner(),
    toolProvider: createToolProvider({
      registry: await toolsService.getRegistry({ request }),
      runner: manager.getRunner(),
      request,
    }),
    stateManager: stateManager.getToolStateManager({ toolId, toolCallId }),
    prompts: promptManager.forTool({
      toolId,
      toolCallId,
      toolParams: toolParams as Record<string, unknown>,
    }),
    resultStore: resultStore.asReadonly(),
    skillsStore: skillsStore.asReadonly(),
    skillLoads: skillLoads.forToolCall(toolCallId),
    attachments: attachmentStateManager.forToolCall(toolCallId),
    skills: await createSkillsService({
      skillServiceStart,
      toolsServiceStart: toolsService,
      request,
      spaceId,
      runner: manager.getRunner(),
    }),
    toolManager,
    toolScope: createToolScope({ toolManager }),
    events: createToolEventEmitter({ eventHandler: onEvent, context: manager.context }),
    runContext: manager.context,
    executionMode: manager.deps.executionMode,
    interactivity: manager.deps.interactivity,
    parentExecutionId: manager.deps.parentExecutionId,
    owner: manager.deps.owner,
    runAs: manager.deps.runAs?.serviceAccountId,
    agentConfiguration: manager.deps.agentConfiguration,
    experimentalFeatures,
    ...(toolTimeoutMs !== undefined ? { toolTimeoutMs } : {}),
  };
};

const getAgentExecutionContext = (manager: RunnerManager) => {
  return getAgentFromRunContext(manager.context);
};

const reportToolCallTelemetry = ({
  parentManager,
  toolId,
  toolType,
  toolCallId,
  source,
  results,
  resultBytes,
  resultTruncated,
  duration,
}: {
  parentManager: RunnerManager;
  toolId: string;
  toolType: ToolType;
  toolCallId: string;
  source: string;
  results: ToolResult[];
  /** Size of the results before the storage limit; not measured when the limit does not apply. */
  resultBytes?: number;
  resultTruncated?: boolean;
  duration: number;
}): void => {
  const { analyticsService } = parentManager.deps;
  if (!analyticsService) {
    return;
  }

  try {
    const agentContext = getAgentExecutionContext(parentManager);
    const allErrors = hasOnlyErrorResults(results);

    if (allErrors) {
      const firstError = results[0];
      const errorMessage =
        firstError.type === ToolResultType.error
          ? (firstError.data as { message: string }).message
          : 'Unknown error';
      analyticsService.reportToolCallError({
        agentId: agentContext?.agentId,
        conversationId: agentContext?.conversationId,
        executionId: agentContext?.executionId,
        origin: agentContext?.origin,
        toolId,
        toolType,
        toolCallId,
        source,
        errorType: 'tool_error',
        errorMessage,
        duration,
      });
    } else {
      analyticsService.reportToolCallSuccess({
        agentId: agentContext?.agentId,
        conversationId: agentContext?.conversationId,
        executionId: agentContext?.executionId,
        origin: agentContext?.origin,
        toolId,
        toolType,
        toolCallId,
        source,
        resultTypes: results.map((r) => r.type),
        resultBytes,
        resultTruncated,
        duration,
      });
    }
  } catch (e) {
    parentManager.deps.logger.warn(`Failed to report tool call telemetry: ${e}`);
  }
};

/** Whether the results go straight to an MCP or HTTP API client, instead of into a conversation. */
const isDirectCall = (source: ToolHandlerExecutionParams['source']): boolean =>
  source === 'mcp' || source === 'user';

const hasOnlyErrorResults = (results: Array<{ type: string }>): boolean =>
  results.length > 0 && results.every((r) => r.type === ToolResultType.error);

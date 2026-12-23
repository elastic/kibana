/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  BeforeAgentHookContext,
  HookHandlerResult,
  HookLifecycle,
} from '@kbn/agent-builder-server';
import {
  createWorkflowAbortedError,
  createWorkflowExecutionError,
  MODEL_CONTEXT_MAX_LENGTH,
  WORKFLOW_CONTEXT_MAX_BYTES,
  WORKFLOW_CONTEXT_MAX_DEPTH,
  WORKFLOW_CONTEXT_MAX_NAMESPACES,
  WORKFLOW_CONTEXT_NAMESPACE_MAX_LENGTH,
  type WorkflowContext,
  type WorkflowContextEnvelope,
} from '@kbn/agent-builder-common';
import { AGENT_BUILDER_PRE_PROMPT_WORKFLOW_IDS } from '@kbn/management-settings-ids';
import {
  AGENT_BUILDER_HOOK_TRIGGER_SOURCE,
  ExecutionStatus,
  WORKFLOWS_UI_SETTING_ID,
} from '@kbn/workflows';
import type { Logger } from '@kbn/logging';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { IUiSettingsClient } from '@kbn/core/server';
import { executeWorkflow } from '@kbn/agent-builder-tools-base/workflows';
import { context as otelContext, ROOT_CONTEXT } from '@opentelemetry/api';
import type { InternalStartServices } from '../../services/types';
import { getCurrentSpaceId } from '../../utils/spaces';
import type { BeforeAgentWorkflowOutput } from './types';
import { withDeclaredInputs } from './with_declared_inputs';
import type { AgentsServiceStart } from '../../services/agents';
import {
  mergePreExecutionWorkflowIds,
  toStringArray,
} from '../../../common/pre_execution_workflows';

type WorkflowApi = WorkflowsServerPluginSetup['management'];

export interface RunBeforeAgentWorkflowsParams {
  context: BeforeAgentHookContext;
  workflowApi: WorkflowApi;
  getInternalServices: () => InternalStartServices;
  logger: Logger;
}

/**
 * Normalizes workflow output: when the engine returns a single-element array
 * (e.g. from a step inside an if/foreach), returns that element as an object.
 */
function normalizeWorkflowOutput(output: unknown): unknown {
  if (
    Array.isArray(output) &&
    output.length === 1 &&
    typeof output[0] === 'object' &&
    output[0] !== null
  ) {
    return output[0];
  }
  return output;
}

function isBeforeAgentWorkflowOutput(value: unknown): value is BeforeAgentWorkflowOutput {
  return typeof value === 'object' && value !== null;
}

const normalizeModelContext = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim();
  return normalized ? normalized.slice(0, MODEL_CONTEXT_MAX_LENGTH) : undefined;
};

// Each visited property, array element, and string character consumes from the same budget.
// The final serialized-byte check remains authoritative for UTF-8 and JSON escaping.
const isJsonValueWithinDepth = (
  value: unknown,
  depth: number,
  budget: { remaining: number }
): boolean => {
  if (budget.remaining-- <= 0) {
    return false;
  }
  if (typeof value === 'string') {
    budget.remaining -= value.length;
    return budget.remaining >= 0;
  }
  if (value === null || typeof value === 'boolean') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (depth >= WORKFLOW_CONTEXT_MAX_DEPTH || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    if (value.length > budget.remaining) {
      return false;
    }
    for (const item of value) {
      if (!isJsonValueWithinDepth(item, depth + 1, budget)) {
        return false;
      }
    }
    return true;
  }
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      budget.remaining -= key.length;
      if (!isJsonValueWithinDepth((value as Record<string, unknown>)[key], depth + 1, budget)) {
        return false;
      }
    }
  }
  return budget.remaining >= 0;
};

const normalizeWorkflowContext = (value: unknown): WorkflowContext | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }

  const context: WorkflowContext = Object.create(null);
  const budget = { remaining: WORKFLOW_CONTEXT_MAX_BYTES };
  let namespaceCount = 0;
  for (const namespace in value) {
    if (!Object.prototype.hasOwnProperty.call(value, namespace)) {
      continue;
    }
    if (++namespaceCount > WORKFLOW_CONTEXT_MAX_NAMESPACES) {
      return undefined;
    }
    budget.remaining -= namespace.length;
    const rawEnvelope = (value as Record<string, unknown>)[namespace];
    if (
      namespace.length === 0 ||
      namespace.length > WORKFLOW_CONTEXT_NAMESPACE_MAX_LENGTH ||
      budget.remaining < 0 ||
      typeof rawEnvelope !== 'object' ||
      rawEnvelope === null ||
      Array.isArray(rawEnvelope)
    ) {
      return undefined;
    }
    const envelope = rawEnvelope as Partial<WorkflowContextEnvelope>;
    if (
      !Number.isSafeInteger(envelope.version) ||
      (envelope.version ?? 0) <= 0 ||
      typeof envelope.data !== 'object' ||
      envelope.data === null ||
      Array.isArray(envelope.data) ||
      !isJsonValueWithinDepth(envelope.data, 0, budget)
    ) {
      return undefined;
    }
    context[namespace] = {
      version: envelope.version,
      data: envelope.data,
    } as WorkflowContextEnvelope;
  }

  return Buffer.byteLength(JSON.stringify(context), 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES
    ? context
    : undefined;
};

const mergeWorkflowContexts = (
  previous: WorkflowContext | undefined,
  next: WorkflowContext
): WorkflowContext | undefined => normalizeWorkflowContext({ ...previous, ...next });

/**
 * Runs the agent's configured before-agent workflows in sequence, updating the
 * round input when a workflow returns `new_prompt` and accumulating workflow context. Throws
 * when a workflow does not complete or when it aborts the agent.
 *
 * @returns Updated input and/or accumulated workflow context, otherwise undefined
 */
export async function runBeforeAgentWorkflows({
  context,
  workflowApi,
  getInternalServices,
  logger,
}: RunBeforeAgentWorkflowsParams): Promise<void | HookHandlerResult<HookLifecycle.beforeAgent>> {
  const { agents, uiSettings, savedObjects } = getInternalServices();
  const soClient = savedObjects.getScopedClient(context.request);
  const uiSettingsClient = uiSettings.asScopedToClient(soClient);
  const isEnabled = await isPreExecutionWorkflowEnabled(uiSettingsClient);

  if (!isEnabled) {
    return;
  }

  const workflowIds = await getWorkflowIds(uiSettingsClient, context, agents);
  if (!workflowIds.length) {
    return;
  }

  const spaceId = getCurrentSpaceId({ request: context.request });
  let currentNextInput = context.nextInput;
  let preExecutionWorkflow = context.preExecutionWorkflow;
  let nextInputChanged = false;

  for (const workflowId of workflowIds) {
    const workflowParams = await withDeclaredInputs({
      workflowId,
      inputs: {
        prompt: currentNextInput.message ?? '',
        ...(context.conversationId ? { conversation_id: context.conversationId } : {}),
      },
      optionalInputs: {
        round_execution_index: context.roundExecutionIndex ?? 0,
        agent_id: context.agentId || undefined,
      },
      workflowApi,
      spaceId,
      request: context.request,
      logger,
    });
    const result = await otelContext.with(ROOT_CONTEXT, () =>
      executeWorkflow({
        workflowId,
        workflowParams,
        request: context.request,
        spaceId,
        workflowApi,
        waitForCompletion: true,
        triggeredBy: AGENT_BUILDER_HOOK_TRIGGER_SOURCE,
      })
    );

    if (!result.success) {
      throw createWorkflowExecutionError(result.error, { workflow: workflowId });
    }

    const execution = result.execution;
    // Only a completed run returns output, so any other status would skip the workflow's abort check.
    if (execution.status !== ExecutionStatus.COMPLETED) {
      const workflowName = execution.workflow_name ?? execution.workflow_id;
      const errorMessage =
        execution.error_message ??
        (execution.status === ExecutionStatus.FAILED
          ? `Workflow "${workflowName}" failed`
          : `Workflow "${workflowName}" did not complete (status: ${execution.status})`);

      throw createWorkflowExecutionError(errorMessage, { workflow: workflowName });
    }

    logger.debug(
      `Workflow execution finished: ${execution.workflow_id} (${execution.execution_id})`
    );

    const rawOutput = normalizeWorkflowOutput(execution.output);
    if (!isBeforeAgentWorkflowOutput(rawOutput)) {
      continue;
    }

    const output: BeforeAgentWorkflowOutput = rawOutput;

    if (output.new_prompt) {
      currentNextInput = { ...currentNextInput, message: output.new_prompt };
      nextInputChanged = true;
    }

    const modelContext = normalizeModelContext(output.model_context);
    if (modelContext) {
      const combinedModelContext = [preExecutionWorkflow?.model_context, modelContext]
        .filter((fragment): fragment is string => Boolean(fragment))
        .join('\n\n')
        .slice(0, MODEL_CONTEXT_MAX_LENGTH);
      preExecutionWorkflow = {
        ...preExecutionWorkflow,
        model_context: combinedModelContext,
      };
    }

    const workflowContext = normalizeWorkflowContext(output.workflow_context);
    if (output.workflow_context !== undefined && !workflowContext) {
      logger.warn(`Ignoring malformed workflow context from workflow ${execution.workflow_id}`);
    }
    if (workflowContext) {
      const mergedWorkflowContext = mergeWorkflowContexts(
        preExecutionWorkflow?.workflow_context,
        workflowContext
      );
      if (mergedWorkflowContext) {
        preExecutionWorkflow = {
          ...preExecutionWorkflow,
          workflow_context: mergedWorkflowContext,
        };
      } else {
        logger.warn(
          `Ignoring workflow context from workflow ${execution.workflow_id}: combined context exceeds limits`
        );
      }
    }

    if (output.abort || output.abort_message) {
      const workflow = execution.workflow_name ?? execution.workflow_id;
      throw createWorkflowAbortedError(
        output.abort_message ?? `Workflow "${workflow}" aborted the agent execution.`,
        { workflow }
      );
    }
  }

  if (nextInputChanged || preExecutionWorkflow !== context.preExecutionWorkflow) {
    return {
      ...(nextInputChanged ? { nextInput: currentNextInput } : {}),
      ...(preExecutionWorkflow ? { preExecutionWorkflow } : {}),
    };
  }
}

async function isPreExecutionWorkflowEnabled(uiSettingsClient: IUiSettingsClient) {
  return (await uiSettingsClient.get<boolean>(WORKFLOWS_UI_SETTING_ID)) ?? true;
}

async function getWorkflowIds(
  uiSettingsClient: IUiSettingsClient,
  context: BeforeAgentHookContext,
  agents: AgentsServiceStart
) {
  const globalWorkflowIds = toStringArray(
    await uiSettingsClient.get(AGENT_BUILDER_PRE_PROMPT_WORKFLOW_IDS)
  );

  let agentWorkflowIds: string[] = [];
  if (context.agentId) {
    const registry = await agents.getRegistry({ request: context.request });
    const agent = await registry.get(
      context.agentId,
      context.runAs !== undefined ? { runAs: context.runAs } : undefined
    );
    const configuration = await agents.resolveAgentConfiguration({
      agent,
      request: context.request,
    });
    agentWorkflowIds = configuration.workflow_ids ?? [];
  }

  return mergePreExecutionWorkflowIds(globalWorkflowIds, agentWorkflowIds);
}

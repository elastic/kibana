/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { WaitForApprovalStep } from '@kbn/workflows';
import {
  getStepByNameFromNestedSteps,
  WorkflowsManagementOperationPrivileges,
} from '@kbn/workflows';
import type { KibanaRequest } from '@kbn/core/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { platformCoreTools, ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition, ToolHandlerContext } from '@kbn/agent-builder-server';
import { i18n } from '@kbn/i18n';
import { cleanPrompt } from '@kbn/agent-builder-genai-utils/prompts';
import {
  getExecutionState,
  toWorkflowExecutionState,
  hasWorkflowExecutePrivilege,
  hasWorkflowExecutionReadPrivilege,
} from '@kbn/agent-builder-tools-base/workflows';
import { errorResult, otherResult } from '@kbn/agent-builder-genai-utils/tools/utils/results';
import { confirmToolCall } from './utils/confirm_tool_call';
import { formatCodeBlock } from './utils/code_block';

/** `execute_api` selector for the same operation, so one auto-approval covers both tools. */
const RESUME_EXECUTION_API = 'workflows.post-workflows-executions-executionid-resume';
const MAX_INPUT_PREVIEW_CHARS = 2000;

const buildConfirmationMessage = (input: Record<string, unknown>, waitingMessage?: string) => {
  const lines: string[] = [];
  if (waitingMessage) {
    lines.push(
      i18n.translate('workflows.agentBuilder.resumeExecution.confirmation.waitingMessage', {
        defaultMessage: '**The workflow asks:** {waitingMessage}',
        values: { waitingMessage },
      }),
      ''
    );
  }
  lines.push(
    i18n.translate('workflows.agentBuilder.resumeExecution.confirmation.input', {
      defaultMessage: '**The agent will send:**',
    }),
    formatCodeBlock('json', JSON.stringify(input, null, 2), MAX_INPUT_PREVIEW_CHARS)
  );
  return lines.join('\n');
};

type WaitingInput =
  | (NonNullable<NonNullable<Awaited<ReturnType<typeof getExecutionState>>>['waiting_input']> & {
      messageIsRendered?: true;
    })
  | undefined;

/** Loads the paused step once, so the prompt and the resume name the same step. */
const createWaitingInputLoader = ({
  request,
  spaceId,
  executionId,
  workflowApi,
  getSecurity,
}: {
  request: KibanaRequest;
  spaceId: string;
  executionId: string;
  workflowApi: WorkflowsServerPluginSetup['management'];
  getSecurity: () => SecurityPluginStart | undefined;
}): (() => Promise<WaitingInput>) => {
  let waitingInput: Promise<WaitingInput> | undefined;
  return () => {
    waitingInput ??= (async () => {
      try {
        if (
          !(await hasWorkflowExecutionReadPrivilege({ security: getSecurity(), request, spaceId }))
        ) {
          return undefined;
        }
        const execution = await workflowApi.getWorkflowExecution(executionId, spaceId, {
          includeOutput: true,
          request,
        });
        if (!execution) {
          return undefined;
        }
        const context = toWorkflowExecutionState(execution, executionId).waiting_input;
        if (!context) {
          return undefined;
        }
        const waitingStep = execution.stepExecutions.find(
          (step) => step.id === context.step_execution_id
        );
        const step = waitingStep
          ? getStepByNameFromNestedSteps(execution.workflowDefinition.steps, waitingStep.stepId)
          : null;
        if (
          step?.type !== 'waitForApproval' ||
          (step as WaitForApprovalStep).with?.chatShowRenderedMessage !== true
        ) {
          return context;
        }
        const security = getSecurity();
        if (execution.managed === true && security) {
          const kibana = WorkflowsManagementOperationPrivileges.readManagedExecution.map((action) =>
            security.authz.actions.api.get(action)
          );
          const { hasAllRequested } = await security.authz
            .checkPrivilegesWithRequest(request)
            .atSpace(spaceId, { kibana })
            .catch(() => ({ hasAllRequested: false }));
          if (!hasAllRequested) {
            return context;
          }
        }
        const stepExecution = await workflowApi
          .getStepExecution({ executionId, id: context.step_execution_id }, spaceId, request)
          .catch(() => null);
        const savedInput = stepExecution?.input;
        if (
          savedInput &&
          typeof savedInput === 'object' &&
          !Array.isArray(savedInput) &&
          typeof savedInput.message === 'string' &&
          savedInput.message.length > 0
        ) {
          return { ...context, message: savedInput.message, messageIsRendered: true };
        }
        return context;
      } catch {
        // The dialog still shows the input, and the resume finds the paused step itself.
        return undefined;
      }
    })();
    return waitingInput;
  };
};

/**
 * Asks the user to confirm the input before the workflow resumes. A paused step
 * waits for a human, so an agent must not answer it alone.
 */
const confirmResume = ({
  toolContext,
  input,
  loadWaitingInput,
}: {
  toolContext: ToolHandlerContext;
  input: Record<string, unknown>;
  loadWaitingInput: () => Promise<WaitingInput>;
}) =>
  confirmToolCall({
    context: toolContext,
    toolId: platformCoreTools.resumeWorkflowExecution,
    api: RESUME_EXECUTION_API,
    declinedMessage: 'The user declined to resume this workflow execution. Do not retry it.',
    // An answer confirms one paused step; a new pause asks again.
    getPromptKey: async () => (await loadWaitingInput())?.step_execution_id,
    getPrompt: async () => {
      const waitingInput = await loadWaitingInput();
      const waitingMessage = waitingInput?.messageIsRendered
        ? `\n\n${waitingInput.message}`
        : waitingInput?.message;
      return {
        title: i18n.translate('workflows.agentBuilder.resumeExecution.confirmation.title', {
          defaultMessage: 'Resume the paused workflow?',
        }),
        message: buildConfirmationMessage(input, waitingMessage),
        confirm_text: i18n.translate(
          'workflows.agentBuilder.resumeExecution.confirmation.confirmText',
          { defaultMessage: 'Resume' }
        ),
        cancel_text: i18n.translate(
          'workflows.agentBuilder.resumeExecution.confirmation.cancelText',
          { defaultMessage: 'Cancel' }
        ),
        color: 'warning',
      };
    },
  });

const resumeWorkflowExecutionSchema = z.object({
  executionId: z
    .string()
    .describe(
      'The executionId of the workflow execution that is waiting for input. Use the executionId value returned by the status tool.'
    ),
  input: z
    .record(z.string(), z.unknown())
    .describe(
      'Key-value input to provide to the paused workflow step. Must conform to the schema described in the waiting_input.schema field returned when the workflow paused.'
    ),
});

export const resumeWorkflowExecutionTool = ({
  workflowsManagement,
  getSecurity,
}: {
  workflowsManagement: WorkflowsServerPluginSetup;
  getSecurity: () => SecurityPluginStart | undefined;
}): BuiltinToolDefinition<typeof resumeWorkflowExecutionSchema> => {
  const { management: workflowApi } = workflowsManagement;

  return {
    id: platformCoreTools.resumeWorkflowExecution,
    type: ToolType.builtin,
    description:
      cleanPrompt(`Resume a workflow execution that is paused and waiting for human input.

    Use this tool when a workflow execution returned with status "waiting_for_input".
    The execution's "waiting_input" field describes what input is expected (message and optional schema).
    Provide the executionId and the required input object to resume the workflow.
    In a conversation, the user confirms the input before the workflow resumes; if they decline, do not retry. With no user to confirm (for example in an \`ai.agent\` workflow step), resuming is refused unless the run pre-approved the workflows API.

    **Important - read after resume:** a successful call means resume was **accepted and scheduled** in the engine.
    The execution record can **lag**: you may still briefly see the same "waiting_for_input" and the same form right after this tool returns. **Do not** tell the user there is another HITL step, a loop or a second approval round unless you have **confirmed** a genuinely new pause (clear evidence such as a new step, changed context, or repeated status checks that rule out a stale snapshot).

    **What you should do:** call ${platformCoreTools.getWorkflowExecutionStatus} on the same executionId. Compare **waiting_input.step_execution_id** between polls: if it **changes** while still waiting_for_input, that is evidence of a **new** HITL step; if it is the **same** id immediately after resume, treat it as likely stale until status moves on. Stop once the status clearly updates (e.g. completed, failed, running) or after **up to ~5 status polls** without any change.

    **If status has not changed after those polls:** tell the user their resume was **submitted**, but you **could not confirm** the new execution state from Kibana yet - do **not** invent a second approval workflow.
    `),
    schema: resumeWorkflowExecutionSchema,
    annotations: {
      title: 'Resume Workflow Execution',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    handler: async ({ executionId, input }, toolContext) => {
      const { spaceId, request } = toolContext;
      try {
        if (!(await hasWorkflowExecutePrivilege({ security: getSecurity(), request, spaceId }))) {
          return {
            results: [
              errorResult(
                "Unauthorized to resume workflow execution. The 'workflowsManagement' execute privilege is required."
              ),
            ],
          };
        }

        const loadWaitingInput = createWaitingInputLoader({
          request,
          spaceId,
          executionId,
          workflowApi,
          getSecurity,
        });
        const confirmation = await confirmResume({ toolContext, input, loadWaitingInput });
        if (confirmation) {
          return confirmation;
        }

        await workflowApi.resumeWorkflowExecution(executionId, spaceId, input, request, {
          channel: 'agent_builder',
          stepExecutionId: (await loadWaitingInput())?.step_execution_id,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return {
          results: [errorResult(`Failed to resume workflow execution: ${message}`)],
        };
      }

      // Failure here is non-fatal & the resume already happened so the LLM must not retry it
      let execution: Awaited<ReturnType<typeof getExecutionState>> = null;
      try {
        if (
          await hasWorkflowExecutionReadPrivilege({ security: getSecurity(), request, spaceId })
        ) {
          execution = await getExecutionState({ executionId, spaceId, workflowApi, request });
        }
      } catch {
        execution = null;
      }

      return {
        results: [
          otherResult({
            resumed: true,
            execution: execution ?? { execution_id: executionId, status: 'unknown' },
          }),
        ],
      };
    },
    tags: [],
  };
};

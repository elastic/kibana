/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { KibanaRequest } from '@kbn/core/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { isApiAutoApproved, platformCoreTools, ToolType } from '@kbn/agent-builder-common';
import type {
  BuiltinToolDefinition,
  ToolHandlerContext,
  ToolHandlerReturn,
} from '@kbn/agent-builder-server';
import { i18n } from '@kbn/i18n';
import { cleanPrompt } from '@kbn/agent-builder-genai-utils/prompts';
import {
  getExecutionState,
  toWorkflowExecutionState,
  hasWorkflowExecutePrivilege,
  hasWorkflowExecutionReadPrivilege,
} from '@kbn/agent-builder-tools-base/workflows';
import { errorResult, otherResult } from '@kbn/agent-builder-genai-utils/tools/utils/results';
import {
  getStepByNameFromNestedSteps,
  WorkflowsManagementOperationPrivileges,
  type WaitForApprovalStep,
} from '@kbn/workflows';
import { confirmToolCall, hasLiveUser } from './utils/confirm_tool_call';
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

type ResumeCardContext =
  | {
      waitingInput: WaitingInput;
      cardMode: 'legacy';
    }
  | {
      waitingInput: NonNullable<WaitingInput>;
      cardMode: 'decision';
      approveLabel: string;
      rejectLabel: string;
    };

/** Loads the paused step once, so the prompt and the resume name the same step. */
const createResumeCardLoader = ({
  request,
  spaceId,
  executionId,
  workflowApi,
  getSecurity,
  enrichLabels,
}: {
  request: KibanaRequest;
  spaceId: string;
  executionId: string;
  workflowApi: WorkflowsServerPluginSetup['management'];
  getSecurity: () => SecurityPluginStart | undefined;
  enrichLabels: boolean;
}): (() => Promise<ResumeCardContext>) => {
  let cardContext: Promise<ResumeCardContext> | undefined;
  return () => {
    cardContext ??= (async (): Promise<ResumeCardContext> => {
      let waitingInput: WaitingInput;
      try {
        if (
          !(await hasWorkflowExecutionReadPrivilege({ security: getSecurity(), request, spaceId }))
        ) {
          return { cardMode: 'legacy', waitingInput };
        }
        const execution = await workflowApi.getWorkflowExecution(executionId, spaceId, {
          includeOutput: true,
          request,
        });
        if (!execution) {
          return { cardMode: 'legacy', waitingInput };
        }
        waitingInput = toWorkflowExecutionState(execution, executionId).waiting_input;
        const waitingStep = execution.stepExecutions.find(
          (step) => step.id === waitingInput?.step_execution_id
        );
        const step =
          waitingStep &&
          getStepByNameFromNestedSteps(execution.workflowDefinition.steps, waitingStep.stepId);
        if (!waitingInput || step?.type !== 'waitForApproval') {
          return { cardMode: 'legacy', waitingInput };
        }
        const approval = step as WaitForApprovalStep;
        const showRenderedMessage = approval.with?.chatShowRenderedMessage === true;
        const cancelRejects = enrichLabels && approval.with?.chatCancelRejects === true;
        if (!showRenderedMessage && !cancelRejects) {
          return { cardMode: 'legacy', waitingInput };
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
            return { cardMode: 'legacy', waitingInput };
          }
        }
        const savedStep = await workflowApi.getStepExecution(
          { executionId, id: waitingInput.step_execution_id },
          spaceId,
          request
        );
        const savedInput = savedStep?.input;
        if (savedInput && typeof savedInput === 'object' && !Array.isArray(savedInput)) {
          if (
            showRenderedMessage &&
            typeof savedInput.message === 'string' &&
            savedInput.message.length > 0
          ) {
            waitingInput = {
              ...waitingInput,
              message: savedInput.message,
              messageIsRendered: true,
            };
          }
          const { approveLabel, rejectLabel } = savedInput;
          if (
            cancelRejects &&
            typeof approveLabel === 'string' &&
            typeof rejectLabel === 'string'
          ) {
            return { cardMode: 'decision', waitingInput, approveLabel, rejectLabel };
          }
        }
      } catch {
        // The dialog still shows the input, and the resume finds the paused step itself if its ID is unknown.
        return { cardMode: 'legacy', waitingInput };
      }
      return { cardMode: 'legacy', waitingInput };
    })();
    return cardContext;
  };
};

/**
 * Asks the user to confirm the input or decide on approval before the workflow resumes. A paused step
 * waits for a human, so an agent must not answer it alone.
 */
const confirmResume = async ({
  toolContext,
  input,
  loadCardContext,
  resumeAndReport,
}: {
  toolContext: ToolHandlerContext;
  input: Record<string, unknown>;
  loadCardContext: () => Promise<ResumeCardContext>;
  resumeAndReport: (
    response: Record<string, unknown>,
    stepExecutionId?: string
  ) => Promise<ToolHandlerReturn>;
}) => {
  const card = await loadCardContext();
  return confirmToolCall({
    context: toolContext,
    toolId: platformCoreTools.resumeWorkflowExecution,
    api: RESUME_EXECUTION_API,
    declinedMessage: 'The user declined to resume this workflow execution. Do not retry it.',
    // An answer confirms one paused step; a new pause asks again.
    getPromptKey: async () =>
      [card.waitingInput?.step_execution_id, card.cardMode].filter(Boolean).join('.'),
    ...(card.cardMode === 'decision' && {
      onDecision: (approved: boolean) =>
        resumeAndReport({ approved }, card.waitingInput.step_execution_id),
    }),
    getPrompt: async () => ({
      title: i18n.translate('workflows.agentBuilder.resumeExecution.confirmation.title', {
        defaultMessage: 'Resume the paused workflow?',
      }),
      message:
        card.cardMode === 'decision'
          ? (card.waitingInput.message ?? '')
          : buildConfirmationMessage(
              input,
              card.waitingInput?.messageIsRendered
                ? `\n\n${card.waitingInput.message}`
                : card.waitingInput?.message
            ),
      confirm_text:
        card.cardMode === 'decision'
          ? card.approveLabel
          : i18n.translate('workflows.agentBuilder.resumeExecution.confirmation.confirmText', {
              defaultMessage: 'Resume',
            }),
      cancel_text:
        card.cardMode === 'decision'
          ? card.rejectLabel
          : i18n.translate('workflows.agentBuilder.resumeExecution.confirmation.cancelText', {
              defaultMessage: 'Cancel',
            }),
      color: 'warning',
    }),
  });
};

const resumeWorkflowExecutionSchema = lazySchema(() =>
  z.object({
    executionId: z
      .string()
      .describe(
        'The executionId of the workflow execution that is waiting for input. Use the executionId value returned by the status tool.'
      ),
    input: z
      .record(z.string(), z.unknown())
      .describe(
        "Key-value input for legacy cards and pre-approved or direct calls; it must conform to waiting_input.schema when supplied. A usable opted-in approval card ignores this object and sends only the user's approve or reject decision."
      ),
  })
);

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
    Provide the executionId and input object for the paused workflow step. If the agent or run pre-approves the workflow resume API, even an opted approval skips the card and sends the provided input. Without that pre-approval, in a conversation a usable opted-in approval card shows the step's message and approve/reject buttons: the user's button decides the approval response, and the agent's input object is not sent. A legacy card instead asks the user to confirm the displayed input; its Cancel only declines the tool call and leaves the step waiting. An approval whose private card context cannot be read uses the legacy card. Do not retry after a decision-card rejection or a legacy decline. With no user to confirm, agent calls are refused unless the run pre-approved the workflows API; direct non-agent and pre-approved calls keep their existing bypass behavior.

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

        const loadCardContext = createResumeCardLoader({
          request,
          spaceId,
          executionId,
          workflowApi,
          getSecurity,
          enrichLabels:
            hasLiveUser(toolContext) &&
            !isApiAutoApproved({
              interactivity: toolContext.interactivity,
              target: 'kibana',
              api: RESUME_EXECUTION_API,
            }),
        });
        const resumeAndReport = async (
          response: Record<string, unknown>,
          stepExecutionId?: string
        ): Promise<ToolHandlerReturn> => {
          await workflowApi.resumeWorkflowExecution(executionId, spaceId, response, request, {
            channel: 'agent_builder',
            stepExecutionId,
          });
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
        };
        const confirmation = await confirmResume({
          toolContext,
          input,
          loadCardContext,
          resumeAndReport,
        });
        if (confirmation) {
          return confirmation;
        }
        return await resumeAndReport(
          input,
          (await loadCardContext()).waitingInput?.step_execution_id
        );
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return { results: [errorResult(`Failed to resume workflow execution: ${message}`)] };
      }
    },
    tags: [],
  };
};

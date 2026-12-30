/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_WAIT_FOR_INPUT_TIMEOUT,
  HITL_EXTERNAL_FORM_LINK_CONTEXT_KEY,
  HITL_EXTERNAL_QUERY_LINK_CONTEXT_KEY,
  isHitlExternalResumeEnabled,
} from '@kbn/workflows';
import type { WaitForInputGraphNode } from '@kbn/workflows/graph';
import {
  buildExternalResumeFormUrl,
  buildExternalResumeUrl,
  ExecutionError,
} from '@kbn/workflows/server';
import { resolveInputValues } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import { hasConditionalRules, isRecord } from '@kbn/workflows/spec/lib/conditional_inputs';
import { normalizeFieldsToJsonSchema } from '@kbn/workflows/spec/lib/field_conversion';
import {
  invalidateHitlExternalResumeTokenIfPresent,
  mintHitlExternalResumeToken,
  persistHitlExternalResumeToken,
} from './hitl_external_resume_helpers';
import {
  getResolvedDynamicTimeout,
  hasHitlWaitExpired,
  persistResolvedDynamicTimeout,
} from './hitl_timeout_helpers';
import {
  emitHitlWaitingAudit,
  failHitlWaitOnTimeout,
  resumeHitlWaitStep,
  shouldSkipHitlWaitEntry,
  tryEnterHitlWait,
} from './hitl_wait_helpers';
import { keepValidFormUi } from './keep_valid_form_ui';
import type { ConnectorExecutor } from '../../connector_executor';
import { getKibanaUrl } from '../../utils/get_kibana_url';
import type { StepExecutionRuntime } from '../../workflow_context_manager/step_execution_runtime';
import type { ContextDependencies } from '../../workflow_context_manager/types';
import type { WorkflowExecutionRuntimeManager } from '../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../workflow_event_logger';
import { hasExternalHitlChannels } from '../hitl_notifications/has_external_hitl_channels';
import { sendWaitForInputNotifications } from '../hitl_notifications/send_wait_for_input_notifications';
import type { CancellableNode, NodeImplementation } from '../node_implementation';

// A resume can come from any client. The response gets the values that a run would get for the
// same inputs. A response that is not valid stays as sent. The public resume paths check the
// values with `reject` before they get here, so `native` matches what a run does.
const toActiveResponse = (
  stepInput: unknown,
  input: Record<string, unknown> | undefined
): Record<string, unknown> => {
  const response = input ?? {};
  const schema = normalizeFieldsToJsonSchema(isRecord(stepInput) ? stepInput.schema : undefined);
  if (!hasConditionalRules(schema)) {
    return response;
  }
  const result = resolveInputValues(schema, response, undefined, { unsupportedPattern: 'native' });
  return (result.success && result.values) || response;
};

export class WaitForInputStepImpl implements NodeImplementation, CancellableNode {
  constructor(
    private node: WaitForInputGraphNode,
    private stepExecutionRuntime: StepExecutionRuntime,
    private workflowRuntime: WorkflowExecutionRuntimeManager,
    private workflowLogger: IWorkflowEventLogger,
    private connectorExecutor: ConnectorExecutor,
    private dependencies: ContextDependencies
  ) {}

  async onCancel(): Promise<void> {
    await invalidateHitlExternalResumeTokenIfPresent(this.stepExecutionRuntime);
  }

  async run(): Promise<void> {
    if (shouldSkipHitlWaitEntry(this.stepExecutionRuntime)) {
      this.workflowLogger.logDebug(
        `Step '${this.node.stepId}' run aborted before wait-entry; skipping`,
        { event: { action: 'hitl:aborted' } }
      );
      return;
    }

    if (tryEnterHitlWait(this.stepExecutionRuntime)) {
      await this.enterWait();
      return;
    }

    this.workflowLogger.logDebug(`Step '${this.node.stepId}' resuming with human input`, {
      event: { action: 'hitl:resuming' },
    });
    await this.resume();
  }

  private async enterWait(): Promise<void> {
    const dynamicTimeout = persistResolvedDynamicTimeout(
      this.stepExecutionRuntime,
      this.node.configuration.timeout,
      DEFAULT_WAIT_FOR_INPUT_TIMEOUT
    );
    const withConfig = this.node.configuration?.with;
    const ctx = this.stepExecutionRuntime.contextManager;
    const message =
      withConfig?.message !== undefined
        ? String(ctx.renderValueAccordingToContext(withConfig.message))
        : '';

    if (!withConfig) {
      this.workflowLogger.logDebug(`Step '${this.node.stepId}' is waiting for human input`, {
        event: { action: 'hitl:waiting' },
      });
      emitHitlWaitingAudit({
        executionId: this.workflowRuntime.getWorkflowExecution().id,
        stepExecutionId: this.stepExecutionRuntime.stepExecutionId,
        stepType: this.node.stepType,
      });
      return;
    }

    const { ui, dropped } =
      withConfig.ui !== undefined
        ? keepValidFormUi(ctx.renderValueAccordingToContext(withConfig.ui))
        : { ui: undefined, dropped: [] };
    if (dropped.length > 0) {
      this.workflowLogger.logWarn(
        `Step '${this.node.stepId}' left out form layout hints the form cannot show: ${dropped
          .slice(0, 5)
          .map((key) => key.slice(0, 64))
          .join(', ')}${dropped.length > 5 ? ', …' : ''}`,
        { event: { action: 'hitl:ui-hints-dropped' } }
      );
    }

    const stepInput: Record<string, unknown> = {
      ...(message.length > 0 && { message }),
      ...(withConfig.schema !== undefined && {
        schema: ctx.renderValueAccordingToContext(withConfig.schema),
      }),
      ...(ui !== undefined && { ui }),
    };

    this.stepExecutionRuntime.setInput(stepInput);

    const channels = withConfig.channels;
    if (
      hasExternalHitlChannels(channels) &&
      isHitlExternalResumeEnabled(this.dependencies.config?.hitlExternalResume?.enabled)
    ) {
      const execution = this.workflowRuntime.getWorkflowExecution();
      const spaceId = this.dependencies.spaceId ?? execution.spaceId;
      if (!spaceId) {
        throw new Error('External input notifications require a space');
      }

      const resumeToken = mintHitlExternalResumeToken({
        stepExecutionRuntime: this.stepExecutionRuntime,
        execution,
        timeout: dynamicTimeout,
      });
      persistHitlExternalResumeToken(this.stepExecutionRuntime, resumeToken, stepInput);

      const kibanaUrl = getKibanaUrl(this.dependencies.coreStart, this.dependencies.cloudSetup);
      const formUrl = buildExternalResumeFormUrl({
        kibanaUrl,
        spaceId,
        executionId: execution.id,
        stepId: this.stepExecutionRuntime.stepExecutionId,
        token: resumeToken.token,
      });
      const queryLink = buildExternalResumeUrl({
        kibanaUrl,
        spaceId,
        executionId: execution.id,
        stepId: this.stepExecutionRuntime.stepExecutionId,
        token: resumeToken.token,
      });

      const hitlTemplateContext = {
        context: {
          hitl: {
            [HITL_EXTERNAL_FORM_LINK_CONTEXT_KEY]: formUrl,
            [HITL_EXTERNAL_QUERY_LINK_CONTEXT_KEY]: queryLink,
          },
        },
      };

      await sendWaitForInputNotifications({
        channels,
        stepMessage: message,
        formUrl,
        kibanaUrl,
        inputSchema: stepInput.schema,
        slackInteractiveResume: {
          executionId: execution.id,
          stepId: this.stepExecutionRuntime.stepExecutionId,
          token: resumeToken.token,
          spaceId,
        },
        renderTemplate: (template) =>
          String(ctx.renderValueAccordingToContext(template, hitlTemplateContext)),
        connectorExecutor: this.connectorExecutor,
        abortController: this.stepExecutionRuntime.abortController,
      });
    }

    this.workflowLogger.logDebug(`Step '${this.node.stepId}' is waiting for human input`, {
      event: { action: 'hitl:waiting' },
    });
    emitHitlWaitingAudit({
      executionId: this.workflowRuntime.getWorkflowExecution().id,
      stepExecutionId: this.stepExecutionRuntime.stepExecutionId,
      stepType: this.node.stepType,
    });
  }

  private async resume(): Promise<void> {
    const execution = this.workflowRuntime.getWorkflowExecution();
    const resumeInput = execution.context?.resumeInput as Record<string, unknown> | undefined;

    const timeout = getResolvedDynamicTimeout(
      this.stepExecutionRuntime,
      this.node.configuration.timeout,
      DEFAULT_WAIT_FOR_INPUT_TIMEOUT
    );
    const startedAt = this.stepExecutionRuntime.stepExecution?.startedAt;

    if (resumeInput == null && hasHitlWaitExpired(startedAt, timeout)) {
      await invalidateHitlExternalResumeTokenIfPresent(this.stepExecutionRuntime);
      failHitlWaitOnTimeout({
        stepExecutionRuntime: this.stepExecutionRuntime,
        executionId: execution.id,
        stepType: this.node.stepType,
        error: new ExecutionError({
          type: 'TimeoutError',
          message: `Input wait exceeded the configured timeout of ${timeout}.`,
        }),
      });
      return;
    }

    await invalidateHitlExternalResumeTokenIfPresent(this.stepExecutionRuntime);

    // The stored input holds the rendered schema. It is read only when the schema has branches.
    const stepInput = hasConditionalRules(this.node.configuration?.with?.schema)
      ? await this.stepExecutionRuntime.getCurrentStepInput()
      : undefined;

    resumeHitlWaitStep({
      stepExecutionRuntime: this.stepExecutionRuntime,
      workflowRuntime: this.workflowRuntime,
      workflowLogger: this.workflowLogger,
      stepId: this.node.stepId,
      transformResumeInput: (input, respondedBy) => ({
        response: toActiveResponse(stepInput, input),
        respondedBy,
      }),
    });
  }
}

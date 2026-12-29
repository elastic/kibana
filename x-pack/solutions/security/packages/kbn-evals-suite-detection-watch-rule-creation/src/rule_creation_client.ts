/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import { z, lazySchema } from '@kbn/zod';
import {
  ExecutionStatus,
  TerminalExecutionStatuses,
  type WorkflowExecutionDto,
  type WorkflowStepExecutionDto,
} from '@kbn/workflows';
import type { RuleCreationExample } from '../datasets/golden';
import {
  DRAFT_READY_STEP_ID,
  DRAFT_STEP_ID,
  DRAFT_STEP_TYPE,
  PREVIEW_STEP_ID,
  RULE_CREATION_WORKFLOW_ID,
  SCORING_INVESTIGATION_ID,
  WORKFLOWS_API_VERSION,
} from './constants';
import { ModelMismatchError } from './model_mismatch_error';
import { draftRuleSchema, type DraftRule } from './types';
import { asString, extractUsage, stepOutput, type DraftUsage } from './usage';

export type RuleCreationInput = RuleCreationExample['input'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// WAITING_FOR_INPUT is in NonTerminalExecutionStatuses in @kbn/workflows, so we
// must add it explicitly — otherwise the poll loop spins for maxWaitMs waiting
// for a workflow that is intentionally paused waiting for human approval.
const shouldStopPolling = (status: ExecutionStatus) =>
  TerminalExecutionStatuses.includes(status) || status === ExecutionStatus.WAITING_FOR_INPUT;

const stepOutputSchema = lazySchema(() =>
  z.object({
    rule: draftRuleSchema,
    reason: z.string(),
    rejection_code: z.string(),
  })
);

/** Rejections the step makes on purpose. INVALID_OUTPUT is a model mistake, not a decision. */
const DELIBERATE_REJECTIONS = ['NO_DATA', 'INCOHERENT', 'NOT_SECURITY_RELEVANT'];

export interface DraftOutcome {
  rule: DraftRule | undefined;
  skipped: boolean;
  skipReason: string | undefined;
  failure: string | undefined;
}

// Each step produces two entries in stepExecutions: an "enter" record (output: null)
// and a "result" record (output: data). Find the result record for draft_creation.
export const extractDraftFromSteps = (steps: WorkflowStepExecutionDto[]): DraftOutcome => {
  const output = steps.find((s) => s.stepId === DRAFT_STEP_ID && s.output != null)?.output;
  if (output === undefined) {
    return { rule: undefined, skipped: false, skipReason: undefined, failure: undefined };
  }
  const parsed = stepOutputSchema.safeParse(output);
  if (!parsed.success) {
    throw new Error(
      `draft_creation output does not match the ${DRAFT_STEP_TYPE} step, so the stack runs ` +
        `another version of the rule creation workflow: ${parsed.error.message}`
    );
  }
  const { rule, reason, rejection_code: code } = parsed.data;
  if (rule.name || rule.query) {
    return { rule, skipped: false, skipReason: undefined, failure: undefined };
  }
  if (DELIBERATE_REJECTIONS.includes(code)) {
    return { rule: undefined, skipped: true, skipReason: reason || undefined, failure: undefined };
  }
  return { rule: undefined, skipped: false, skipReason: undefined, failure: reason || code };
};

export interface RuleCreationResult {
  rule: DraftRule | undefined;
  /** The workflow's own test for a draft an analyst could review (`draft_ready.ok`). */
  draftReady?: boolean;
  /** The rejection code, such as `NO_DATA`, when no rule was drafted. */
  rejectionCode?: string;
  /** True when the backtest found no readable index that matches the draft. */
  noMatchingIndices?: boolean;
  /** Inference endpoint `draft_creation` ran on. */
  connectorId?: string;
  usage?: DraftUsage;
  /** True when the step rejected the gap on purpose, such as NO_DATA (distinct from a failed draft). */
  skipped: boolean;
  /** Why the step rejected the gap, when it skipped. */
  skipReason: string | undefined;
  /** Why the step drafted no rule when that was not a decision, such as invalid model output. */
  failure?: string;
  pendingApproval: boolean;
  traceId: string | undefined;
  workflowExecutionId: string;
  stepExecutions: WorkflowStepExecutionDto[];
}

export const toWorkflowInputs = (
  input: RuleCreationInput,
  investigationId: string
): Record<string, unknown> => ({
  ...input,
  investigation_id: investigationId,
});

export class RuleCreationClient {
  private readonly pendingExecutionIds: string[] = [];

  constructor(
    private readonly fetch: HttpHandler,
    private readonly log: ToolingLog,
    /** Inference endpoint the draft must run on. A run on any other model is an error. */
    private readonly expectedConnectorId: string
  ) {}

  private async pollExecution({
    workflowExecutionId,
    isDone,
    maxWaitMs,
    pollIntervalMs,
  }: {
    workflowExecutionId: string;
    isDone: (status: ExecutionStatus) => boolean;
    maxWaitMs: number;
    pollIntervalMs: number;
  }): Promise<WorkflowExecutionDto> {
    const deadline = Date.now() + maxWaitMs;
    let execution: WorkflowExecutionDto | undefined;

    while (Date.now() < deadline) {
      execution = await this.fetch<WorkflowExecutionDto>(
        `/api/workflows/executions/${encodeURIComponent(workflowExecutionId)}`,
        {
          method: 'GET',
          version: WORKFLOWS_API_VERSION,
          headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
          query: { includeOutput: true },
        }
      );

      if (isDone(execution.status)) break;
      await sleep(pollIntervalMs);
    }

    if (!execution) {
      throw new Error(`No execution state returned while polling ${workflowExecutionId}`);
    }
    return execution;
  }

  async run({
    input,
    investigationId = SCORING_INVESTIGATION_ID,
    maxWaitMs = 10 * 60_000,
    pollIntervalMs = 5_000,
  }: {
    input: RuleCreationInput;
    investigationId?: string;
    maxWaitMs?: number;
    pollIntervalMs?: number;
  }): Promise<RuleCreationResult> {
    const { workflowExecutionId } = await this.fetch<{ workflowExecutionId: string }>(
      `/api/workflows/workflow/${RULE_CREATION_WORKFLOW_ID}/run`,
      {
        method: 'POST',
        version: WORKFLOWS_API_VERSION,
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
        body: JSON.stringify({
          inputs: toWorkflowInputs(input, investigationId),
        }),
      }
    );

    this.log.info(`Started rule-creation workflow execution ${workflowExecutionId}`);
    this.pendingExecutionIds.push(workflowExecutionId);

    const execution = await this.pollExecution({
      workflowExecutionId,
      isDone: shouldStopPolling,
      maxWaitMs,
      pollIntervalMs,
    });

    if (!shouldStopPolling(execution.status)) {
      this.log.warning(
        `Workflow ${workflowExecutionId} did not reach a terminal state within ${maxWaitMs}ms (last status: ${execution.status})`
      );
    }

    const steps = execution.stepExecutions ?? [];
    const { rule, skipped, skipReason, failure } = extractDraftFromSteps(steps);
    const draft = stepOutput(steps, DRAFT_STEP_ID);
    const { connectorId, usage } = extractUsage(steps);
    // A run without the draft's output was not measured, so scoring it would only give N/A.
    if (!draft) {
      const stepError = steps.find(({ stepId }) => stepId === DRAFT_STEP_ID)?.error?.message;
      throw new Error(
        `Workflow ${workflowExecutionId} ended ${execution.status} without a draft_creation ` +
          `result, so the run cannot be scored${stepError ? `: ${stepError}` : ''}`
      );
    }
    this.assertModel({ workflowExecutionId, connectorId, reason: failure ?? skipReason });

    if (skipped) {
      this.log.info(
        `Workflow ${workflowExecutionId}: draft_creation declined the gap (${
          skipReason ?? 'no reason given'
        })`
      );
    } else if (!rule) {
      this.log.warning(
        `Workflow ${workflowExecutionId} reached ${execution.status} but draft_creation produced no rule (${
          failure ?? 'the step did not finish'
        })`
      );
    }

    const result: RuleCreationResult = {
      rule,
      skipped,
      skipReason,
      failure,
      draftReady: stepOutput(steps, DRAFT_READY_STEP_ID)?.ok === true,
      rejectionCode: asString(draft?.rejection_code),
      noMatchingIndices: stepOutput(steps, PREVIEW_STEP_ID)?.no_matching_indices === true,
      connectorId,
      usage,
      pendingApproval: execution.status === ExecutionStatus.WAITING_FOR_INPUT,
      traceId: execution.traceId,
      workflowExecutionId,
      stepExecutions: steps,
    };
    return result;
  }

  private assertModel({
    workflowExecutionId,
    connectorId,
    reason,
  }: {
    workflowExecutionId: string;
    connectorId: string | undefined;
    reason: string | undefined;
  }): void {
    if (!connectorId) {
      throw new Error(
        `Workflow ${workflowExecutionId}: draft_creation called no model (${
          reason ?? 'no reason given'
        }), so there is nothing to score`
      );
    }
    if (connectorId !== this.expectedConnectorId) {
      throw new ModelMismatchError(
        `Workflow ${workflowExecutionId}: draft_creation ran on ${connectorId}, not on ${this.expectedConnectorId}`
      );
    }
  }

  async cancelPending(): Promise<void> {
    await Promise.allSettled(
      this.pendingExecutionIds.map((id) =>
        this.fetch(`/api/workflows/executions/${encodeURIComponent(id)}/cancel`, {
          method: 'POST',
          version: WORKFLOWS_API_VERSION,
          headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
        }).then(() => this.log.debug(`Cancelled workflow execution ${id}`))
      )
    );
    this.pendingExecutionIds.length = 0;
  }
}

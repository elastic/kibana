/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { EsClient } from '@kbn/scout';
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
  CONVERSATIONS_INDEX,
  DRAFT_READY_STEP_ID,
  DRAFT_STEP_ID,
  DRAFTING_MODES,
  type DraftingMode,
  PREVIEW_STEP_ID,
  RULE_CREATION_WORKFLOW_ID,
  SCORING_INVESTIGATION_ID,
  WORKFLOWS_API_VERSION,
} from './constants';
import { ModelMismatchError } from './model_mismatch_error';
import { draftRuleSchema, type DraftRule } from './types';
import {
  asRecord,
  asString,
  countRoundCalls,
  extractUsage,
  stepOutput,
  type DraftUsage,
} from './usage';

export type RuleCreationInput = RuleCreationExample['input'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// WAITING_FOR_INPUT is in NonTerminalExecutionStatuses in @kbn/workflows, so we
// must add it explicitly — otherwise the poll loop spins for maxWaitMs waiting
// for a workflow that is intentionally paused waiting for human approval.
const shouldStopPolling = (status: ExecutionStatus) =>
  TerminalExecutionStatuses.includes(status) || status === ExecutionStatus.WAITING_FOR_INPUT;

// The ai.agent step's persisted output is
// `{ message, structured_output: { rule, attachment_id, attachment_version }, metadata }` —
// the rule is NESTED under structured_output.rule (see the managed yaml templates:
// `steps.draft_creation.output.structured_output.rule.query`). Parsing structured_output
// as the rule itself strips the wrapper and yields an empty object — every evaluator
// then sees a rule with no fields (the false-zero failure this fixed).
const stepOutputSchema = lazySchema(() =>
  z
    .object({
      structured_output: z
        .object({
          rule: draftRuleSchema,
          reason: z.string(),
        })
        .partial(),
    })
    .partial()
);

// Each step produces two entries in stepExecutions: an "enter" record (output: null)
// and a "result" record (output: data). Find the result record for draft_creation.
export const extractDraftFromSteps = (
  steps: WorkflowStepExecutionDto[]
): { rule: DraftRule | undefined; skipped: boolean; skipReason: string | undefined } => {
  const draftSteps = steps.filter((s) => s.stepId === DRAFT_STEP_ID);
  const resultRecord = draftSteps.find((s) => s.output != null);
  const parsed = stepOutputSchema.safeParse(resultRecord?.output);
  if (!parsed.success) return { rule: undefined, skipped: false, skipReason: undefined };
  const { rule, reason } = parsed.data.structured_output ?? {};
  if (rule && rule.name === '' && rule.query === '') {
    return { rule: undefined, skipped: true, skipReason: reason || undefined };
  }
  return { rule, skipped: false, skipReason: undefined };
};

export interface RuleCreationResult {
  rule: DraftRule | undefined;
  /** The workflow's own test for a draft an analyst could review (`draft_ready.ok`). */
  draftReady?: boolean;
  /** The tool's rejection code, such as `NO_DATA`, when it built no rule. */
  rejectionCode?: string;
  /** True when the backtest found no readable index that matches the draft. */
  noMatchingIndices?: boolean;
  /** Inference endpoint `draft_creation` ran on. */
  connectorId?: string;
  draftingMode?: DraftingMode;
  usage?: DraftUsage;
  /** True when the v3 quality gate refused to draft (distinct from a failed draft). */
  skipped: boolean;
  /** Which gate the agent reported tripping, when it skipped. */
  skipReason: string | undefined;
  pendingApproval: boolean;
  traceId: string | undefined;
  workflowExecutionId: string;
  stepExecutions: WorkflowStepExecutionDto[];
}

/** The drafting mode to request, from `RULE_DRAFTING_MODE`. Unset keeps the workflow default. */
export const readDraftingMode = (
  value = process.env.RULE_DRAFTING_MODE
): DraftingMode | undefined => {
  if (!value) {
    return undefined;
  }
  const mode = DRAFTING_MODES.find((m) => m === value);
  if (!mode) {
    throw new Error(`RULE_DRAFTING_MODE must be one of ${DRAFTING_MODES.join(', ')}, got ${value}`);
  }
  return mode;
};

export const toWorkflowInputs = (
  input: RuleCreationInput,
  investigationId: string,
  mode: DraftingMode | undefined
): Record<string, unknown> => ({
  ...input,
  investigation_id: investigationId,
  ...(mode && { drafting_mode: mode }),
});

interface ConversationSearchClient {
  search: OmitThisParameter<EsClient['search']>;
}

export class RuleCreationClient {
  private readonly pendingExecutionIds: string[] = [];

  constructor(
    private readonly fetch: HttpHandler,
    private readonly esClient: ConversationSearchClient,
    private readonly log: ToolingLog,
    /** Inference endpoint the draft must run on. A run on any other model is an error. */
    private readonly expectedConnectorId: string,
    private readonly draftingMode: DraftingMode | undefined = readDraftingMode()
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
          inputs: toWorkflowInputs(input, investigationId, this.draftingMode),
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
    const { rule, skipped, skipReason } = extractDraftFromSteps(steps);
    const { connectorId, usage } = extractUsage(steps);
    this.assertModel({
      workflowExecutionId,
      connectorId,
      ran: rule !== undefined || skipped || connectorId !== undefined,
    });

    if (skipped) {
      this.log.info(
        `Workflow ${workflowExecutionId}: draft_creation declined the gap (${
          skipReason ?? 'no reason given'
        }) — the v3 quality gate held`
      );
    } else if (!rule) {
      this.log.warning(
        `Workflow ${workflowExecutionId} reached ${execution.status} but draft_creation produced no rule and did not decline — evaluators will score 0`
      );
    }

    const draft = stepOutput(steps, DRAFT_STEP_ID);
    const result: RuleCreationResult = {
      rule,
      skipped,
      skipReason,
      draftReady: stepOutput(steps, DRAFT_READY_STEP_ID)?.ok === true,
      rejectionCode: asString(asRecord(draft?.structured_output)?.rejection_code),
      noMatchingIndices: stepOutput(steps, PREVIEW_STEP_ID)?.no_matching_indices === true,
      connectorId,
      ...(usage && {
        usage: { ...usage, modelCalls: usage.modelCalls ?? (await this.countModelCalls(draft)) },
      }),
      draftingMode: this.draftingMode ?? 'agent',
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
    ran,
  }: {
    workflowExecutionId: string;
    connectorId: string | undefined;
    ran: boolean;
  }): void {
    if (ran && connectorId !== this.expectedConnectorId) {
      throw new ModelMismatchError(
        `Workflow ${workflowExecutionId}: draft_creation ran on ${
          connectorId ?? 'an unknown connector'
        }, not on ${this.expectedConnectorId}`
      );
    }
  }

  /**
   * The calls Agent Builder recorded on the draft's conversation. The conversation API answers
   * only its owner, and the run's owner is not the eval user, so the count is read from the index.
   */
  private async countModelCalls(
    draft: Record<string, unknown> | undefined
  ): Promise<number | undefined> {
    const conversationId = asString(draft?.conversation_id);
    if (!conversationId) {
      return undefined;
    }
    try {
      const { hits } = await this.esClient.search({
        index: CONVERSATIONS_INDEX,
        size: 1,
        query: { ids: { values: [conversationId] } },
        _source: ['conversation_rounds.model_usage.llm_calls'],
      });
      return countRoundCalls(hits.hits[0]?._source);
    } catch (err) {
      this.log.warning(
        `Could not read the model calls of ${conversationId}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return undefined;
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

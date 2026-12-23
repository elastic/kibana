/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import pRetry, { AbortError } from 'p-retry';
import type { HttpHandler } from '@kbn/core/public';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  TerminalExecutionStatuses,
  type WorkflowExecutionDto,
  type WorkflowStepExecutionDto,
} from '@kbn/workflows';
import {
  AGENT_BUILDER_API_VERSION,
  AGENT_BUILDER_CONVERSATIONS_PATH,
  AI_INDEX_ID,
  AI_INDEX_NAME,
  CONVERSATIONS_INDEX,
  COVERAGE_CHECK_STEP_ID,
  COVERAGE_REVIEW_WORKFLOW_ID,
  EVAL_INDICATOR_TAG,
  EVAL_SPACE_ID,
  INVESTIGATION_STEP_ID,
  REVIEW_MODES,
  type ReviewMode,
  SEARCH_TERMS_STEP_ID,
  WORKFLOWS_API_VERSION,
} from './constants';
import { ModelMismatchError } from './model_mismatch_error';
import type { CoverageCheckResult, CoverageInput } from './types';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const workflowsHeaders = { 'elastic-api-version': WORKFLOWS_API_VERSION };

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const asTokenCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const httpStatus = (error: unknown): number | undefined =>
  typeof error === 'object' && error !== null && 'status' in error
    ? (error as { status?: number }).status
    : undefined;

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Output of the step record that has one. A step also writes a record with no output. */
const stepOutput = (
  steps: WorkflowStepExecutionDto[],
  stepId: string
): Record<string, unknown> | undefined =>
  asRecord(steps.find((record) => record.stepId === stepId && record.output != null)?.output);

const usageOf = (
  steps: WorkflowStepExecutionDto[],
  stepId: string
): Record<string, unknown> | undefined =>
  asRecord(asRecord(stepOutput(steps, stepId)?.metadata)?.usage);

/** The check's model steps. `extract_search_terms` runs only in the `fixed` review mode. */
const CHECK_MODEL_STEP_IDS = [SEARCH_TERMS_STEP_ID, COVERAGE_CHECK_STEP_ID];

const sumUsage = (steps: WorkflowStepExecutionDto[]): CoverageCheckResult['usage'] | undefined => {
  const usages = CHECK_MODEL_STEP_IDS.flatMap((id): Array<Record<string, unknown>> => {
    const usage = usageOf(steps, id);
    return usage ? [usage] : [];
  });
  if (usages.length === 0) {
    return undefined;
  }
  const total = (field: string): number | undefined =>
    usages.reduce<number | undefined>((sum, usage) => {
      const count = asTokenCount(usage[field]);
      return count === undefined ? sum : (sum ?? 0) + count;
    }, undefined);
  return {
    inputTokens: total('inputTokens'),
    outputTokens: total('outputTokens'),
    cachedTokens: total('cachedTokens'),
  };
};

/** Sums the model calls of every round, as Agent Builder records them on the conversation. */
export const countRoundCalls = (source: unknown): number | undefined => {
  const rounds = asRecord(source)?.conversation_rounds;
  if (!Array.isArray(rounds)) {
    return undefined;
  }
  return rounds.reduce<number>(
    (sum, round) => sum + (asTokenCount(asRecord(asRecord(round)?.model_usage)?.llm_calls) ?? 0),
    0
  );
};

/** The review mode to request, from `COVERAGE_REVIEW_MODE`. Unset keeps the workflow default. */
export const readReviewMode = (
  value = process.env.COVERAGE_REVIEW_MODE
): ReviewMode | undefined => {
  if (!value) {
    return undefined;
  }
  const mode = REVIEW_MODES.find((m) => m === value);
  if (!mode) {
    throw new Error(`COVERAGE_REVIEW_MODE must be one of ${REVIEW_MODES.join(', ')}, got ${value}`);
  }
  return mode;
};

/**
 * Reads the verdict from the `coverage_check` step records. A step writes one record when it
 * starts (no output) and one with its result, so the record with an output is the result.
 */
export const extractCoverageCheck = (
  steps: WorkflowStepExecutionDto[]
): Omit<CoverageCheckResult, 'workflowExecutionId' | 'executionStatus'> => {
  const records = steps.filter(({ stepId }) => stepId === COVERAGE_CHECK_STEP_ID);
  const failedRecord = records.find(({ error }) => error != null);
  const output = stepOutput(steps, COVERAGE_CHECK_STEP_ID);
  const structured = asRecord(output?.structured_output);
  const connectorId = asString(usageOf(steps, COVERAGE_CHECK_STEP_ID)?.connectorId);
  const usage = sumUsage(steps);

  const verdict = asString(structured?.verdict);
  if (!structured || !verdict) {
    if (!output && !failedRecord) {
      return {
        checkFailed: true,
        runError: `step ${COVERAGE_CHECK_STEP_ID} did not return an execution result`,
        connectorId,
        usage,
      };
    }
    return {
      checkFailed: true,
      checkError:
        failedRecord?.error?.message ?? `step ${COVERAGE_CHECK_STEP_ID} returned no verdict`,
      connectorId,
      usage,
    };
  }

  const { prebuilt_version: prebuiltVersion } = structured;
  return {
    checkFailed: false,
    connectorId,
    usage,
    verdict,
    ruleId: asString(structured.rule_id),
    ruleName: asString(structured.rule_name),
    prebuiltVersion: typeof prebuiltVersion === 'number' ? prebuiltVersion : undefined,
    rationale: asString(structured.rationale),
    rationaleSummary: asString(structured.rationale_summary),
  };
};

/** Conversations the run wrote: the investigation and the conversation of the check. */
const extractConversationIds = (steps: WorkflowStepExecutionDto[]): string[] =>
  [
    asString(stepOutput(steps, INVESTIGATION_STEP_ID)?.investigationConversationId),
    asString(stepOutput(steps, COVERAGE_CHECK_STEP_ID)?.conversation_id),
  ].flatMap((id) => (id ? [id] : []));

/** True once the check has a result, or the run can no longer produce one. */
const isCheckSettled = ({ status, stepExecutions = [] }: WorkflowExecutionDto): boolean =>
  TerminalExecutionStatuses.includes(status) ||
  stepExecutions.some(
    ({ stepId, output, error }) =>
      stepId === COVERAGE_CHECK_STEP_ID && (output != null || error != null)
  );

/** What one run wrote to the stack, so it can be removed. */
interface OpenRun {
  kiId: string;
  start: Promise<string>;
  conversationIds: string[];
}

interface CoverageIndexClient {
  index: OmitThisParameter<EsClient['index']>;
  delete: OmitThisParameter<EsClient['delete']>;
  get: OmitThisParameter<EsClient['get']>;
}

/**
 * Runs the managed coverage review for one gap and returns what its `coverage_check` step
 * decided. Each run writes its own knowledge indicator with a fresh id, because the review
 * allows one run per indicator at a time and drops a second one.
 *
 * The run stops after the check: the review then waits up to days for an analyst to decide
 * on the proposal. The client cancels it and removes the indicator and the conversations.
 */
export class CoverageReviewClient {
  /** Runs that started and are not removed yet. The worker teardown removes what is left. */
  private readonly openRuns = new Set<OpenRun>();

  constructor(
    private readonly fetch: HttpHandler,
    private readonly esClient: CoverageIndexClient,
    private readonly log: ToolingLog,
    /** Inference endpoint the check must run on. A run on any other model is an error. */
    private readonly expectedConnectorId: string,
    private readonly reviewMode: ReviewMode | undefined = readReviewMode()
  ) {}

  /**
   * Returns infrastructure errors per example so the other examples can still run.
   * Throws if the check ran on the wrong model.
   */
  async run(
    { gapId, indicator }: CoverageInput,
    { maxWaitMs = 15 * 60_000, pollIntervalMs = 5_000 } = {}
  ): Promise<CoverageCheckResult> {
    const kiId = uuidv4();
    const start = this.writeIndicator(kiId, indicator).then(() => this.startReview(kiId));
    const openRun: OpenRun = { kiId, start, conversationIds: [] };
    this.openRuns.add(openRun);
    let workflowExecutionId: string | undefined;
    try {
      workflowExecutionId = await start;
      this.log.info(`[${gapId}] started coverage review ${workflowExecutionId}`);

      const execution = await this.pollUntilCheckSettled(
        workflowExecutionId,
        maxWaitMs,
        pollIntervalMs,
        (steps) => {
          openRun.conversationIds = extractConversationIds(steps);
        }
      );
      const steps = execution.stepExecutions ?? [];
      const check = extractCoverageCheck(steps);
      const modelCalls = check.usage && (await this.countModelCalls(steps));
      const result: CoverageCheckResult = {
        workflowExecutionId,
        executionStatus: execution.status,
        ...check,
        ...(check.usage && { usage: { ...check.usage, modelCalls } }),
      };
      if (!result.checkFailed && result.connectorId !== this.expectedConnectorId) {
        throw new ModelMismatchError(
          `[${gapId}] the check ran on ${result.connectorId ?? 'an unknown connector'}, not on ${
            this.expectedConnectorId
          }`
        );
      }
      this.log.info(
        `[${gapId}] verdict=${result.verdict ?? 'none'} rule="${result.ruleName ?? ''}" (${
          result.ruleId ?? 'no id'
        })${result.checkFailed ? ` check failed: ${result.runError ?? result.checkError}` : ''}`
      );
      return result;
    } catch (err) {
      if (err instanceof ModelMismatchError) {
        throw err;
      }
      this.log.warning(`[${gapId}] the eval could not run the review: ${errorMessage(err)}`);
      return {
        workflowExecutionId: workflowExecutionId ?? 'not started',
        executionStatus: 'unknown',
        checkFailed: true,
        runError: `The eval could not run the review: ${errorMessage(err)}`,
      };
    } finally {
      await this.removeRun(openRun);
    }
  }

  /** Removes what the runs that are still open wrote. For the worker teardown. */
  async removeOpenRuns(): Promise<void> {
    const runs = [...this.openRuns];
    if (runs.length > 0) {
      this.log.info(`Removing ${runs.length} coverage review runs that did not finish`);
    }
    await Promise.allSettled(runs.map((openRun) => this.removeRun(openRun)));
  }

  private async removeRun(openRun: OpenRun): Promise<void> {
    const workflowExecutionId = await openRun.start.catch(() => undefined);
    if (workflowExecutionId) {
      await this.cancel(workflowExecutionId);
    }
    await Promise.allSettled(openRun.conversationIds.map((id) => this.deleteConversation(id)));
    await this.deleteIndicator(openRun.kiId);
    this.openRuns.delete(openRun);
  }

  private async writeIndicator(kiId: string, indicator: CoverageInput['indicator']): Promise<void> {
    const now = new Date().toISOString();
    await this.esClient.index({
      index: AI_INDEX_NAME,
      id: kiId,
      refresh: 'wait_for',
      document: {
        ...indicator,
        id: kiId,
        tags: [...indicator.tags, EVAL_INDICATOR_TAG],
        attributes: {
          ...indicator.attributes,
          status: 'pending',
          space_id: EVAL_SPACE_ID,
        },
        '@timestamp': now,
        updated_at: now,
      },
    });
  }

  private async startReview(kiId: string): Promise<string> {
    const { workflowExecutionId } = await this.fetch<{
      workflowExecutionId: string;
    }>(`/api/workflows/workflow/${COVERAGE_REVIEW_WORKFLOW_ID}/run`, {
      method: 'POST',
      headers: workflowsHeaders,
      body: JSON.stringify({
        inputs: {
          ki_id: kiId,
          ai_index_id: AI_INDEX_ID,
          autonomy_level: 'assisted',
          ...(this.reviewMode && { review_mode: this.reviewMode }),
        },
      }),
    });
    return workflowExecutionId;
  }

  /**
   * One call per `extract_search_terms` run, plus the calls Agent Builder recorded on the check's
   * conversation. The conversation API answers only its owner, and the run's owner is not the
   * eval user, so the count is read from the index. Undefined when it can't be read.
   */
  private async countModelCalls(steps: WorkflowStepExecutionDto[]): Promise<number | undefined> {
    const conversationId = asString(stepOutput(steps, COVERAGE_CHECK_STEP_ID)?.conversation_id);
    if (!conversationId) {
      return undefined;
    }
    try {
      // A GET is real time; a search right after the last round is written can miss it.
      const { _source: source } = await this.esClient.get({
        index: CONVERSATIONS_INDEX,
        id: conversationId,
        _source_includes: ['conversation_rounds.model_usage.llm_calls'],
      });
      const agentCalls = countRoundCalls(source);
      if (agentCalls === undefined) {
        return undefined;
      }
      return agentCalls + (usageOf(steps, SEARCH_TERMS_STEP_ID) ? 1 : 0);
    } catch (err) {
      this.log.warning(`Could not read the model calls of ${conversationId}: ${errorMessage(err)}`);
      return undefined;
    }
  }

  private async deleteIndicator(kiId: string): Promise<void> {
    try {
      await this.esClient.delete({
        index: AI_INDEX_NAME,
        id: kiId,
        refresh: 'wait_for',
      });
    } catch (err) {
      if (httpStatus(err) !== 404 && asRecord(err)?.statusCode !== 404) {
        this.log.warning(`Could not delete indicator ${kiId}: ${errorMessage(err)}`);
      }
    }
  }

  private async deleteConversation(conversationId: string): Promise<void> {
    try {
      await this.fetch(
        `${AGENT_BUILDER_CONVERSATIONS_PATH}/${encodeURIComponent(conversationId)}`,
        {
          method: 'DELETE',
          headers: { 'elastic-api-version': AGENT_BUILDER_API_VERSION },
        }
      );
    } catch (err) {
      // The API answers 404 for a conversation that the caller cannot delete.
      this.log.debug(`Delete of conversation ${conversationId} returned: ${errorMessage(err)}`);
    }
  }

  private async pollUntilCheckSettled(
    workflowExecutionId: string,
    maxWaitMs: number,
    pollIntervalMs: number,
    onPoll: (steps: WorkflowStepExecutionDto[]) => void
  ): Promise<WorkflowExecutionDto> {
    const deadline = Date.now() + maxWaitMs;
    const timeout = `Coverage review ${workflowExecutionId} has no check result after ${maxWaitMs}ms`;
    while (Date.now() < deadline) {
      const execution = await pRetry(
        async () => {
          if (Date.now() >= deadline) {
            throw new AbortError(timeout);
          }
          try {
            return await this.fetch<WorkflowExecutionDto>(
              `/api/workflows/executions/${workflowExecutionId}`,
              {
                method: 'GET',
                headers: workflowsHeaders,
                query: { includeOutput: true },
              }
            );
          } catch (err) {
            const status = httpStatus(err);
            if (status && status < 500 && status !== 408 && status !== 429) {
              throw new AbortError(errorMessage(err));
            }
            throw err;
          }
        },
        { retries: 2, minTimeout: 500 }
      );
      onPoll(execution.stepExecutions ?? []);
      if (isCheckSettled(execution)) {
        return execution;
      }
      await sleep(Math.min(pollIntervalMs, Math.max(0, deadline - Date.now())));
    }
    throw new Error(timeout);
  }

  private async cancel(workflowExecutionId: string): Promise<void> {
    try {
      await this.fetch(
        `/api/workflows/executions/${encodeURIComponent(workflowExecutionId)}/cancel`,
        {
          method: 'POST',
          headers: workflowsHeaders,
        }
      );
    } catch (err) {
      // A run that already ended cannot be cancelled. That is not an error here.
      this.log.debug(`Cancel of ${workflowExecutionId} returned: ${errorMessage(err)}`);
    }
  }
}

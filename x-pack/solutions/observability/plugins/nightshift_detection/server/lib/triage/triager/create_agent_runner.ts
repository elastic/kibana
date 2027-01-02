/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { isEqual, omit } from 'lodash';
import { filter, fromEvent, lastValueFrom, takeUntil } from 'rxjs';
import {
  AgentExecutionMode,
  attachmentTools,
  isRoundCompleteEvent,
  isToolCallStep,
} from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import { mergeAgentConfiguration } from '@kbn/agent-builder-server/agents';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { TriagerToolUsage } from '../../../../common/triager_replay';
import { DETECTION_SUMMARIZE_LOGS_TOOL_ID } from '../../../tools/detection_summarize_logs/tool';
import { NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE } from '../../../../common/detection_case';
import { detectionTriagerAgentType } from '../../../agents/detection_triager';
import { NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID } from '../../../../common/constants';
import {
  getTriagerBatchOutputSchema,
  ROW_REF_PATTERN,
} from '../../../../common/detection_triager_answer';
import { DETECTION_GROUNDING_FAILURE, DETECTION_PLAN_MISMATCH } from '../../error_messages';
import { getErrorMessage } from '../../errors/get_error_message';
import type { DetectionBatchData } from '../../judge_case/detection_case_builder';
import type {
  AgentRunOutput,
  GroundingFailure,
  InstructionsVersion,
  ToolStepSummary,
  TriageCase,
  TriagerAgentRunner,
} from './types';

/** The message of the run; the cases and the answer's shape come from the attachment and the schema. */
const TRIAGE_MESSAGE = 'Triage the attached cases and answer each one.';
const TOOL_REFUSALS = new Set([
  'no_case',
  'unknown_evidence',
  'unknown_field',
  'unknown_source',
  'not_readable',
  'where_required',
  'window_too_wide',
]);

const hashInstructions = (text: string): string => createHash('sha256').update(text).digest('hex');
const shippedInstructionsVersion = hashInstructions(
  detectionTriagerAgentType.baseConfiguration.instructions
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every string in a tool result that is a row ref, wherever it sits. */
const collectRefs = (value: unknown, refs: Set<string> = new Set()): Set<string> => {
  if (typeof value === 'string') {
    if (ROW_REF_PATTERN.test(value)) {
      refs.add(value);
    }
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectRefs(item, refs));
  } else if (isRecord(value)) {
    Object.values(value).forEach((item) => collectRefs(item, refs));
  }
  return refs;
};

// Tool groups identify parallel calls. Only a later group can react to a refusal or error.
const createReadTracker = (tools: TriagerToolUsage) => {
  const groups = new Set<string>();
  const seen: Array<{ toolId: string; args: object }> = [];
  const failed: Array<{ target: object; group: string }> = [];
  return ({
    toolId,
    params,
    group,
    isUnsuccessful,
  }: {
    toolId: string;
    params: unknown;
    group: string | undefined;
    isUnsuccessful: boolean;
  }) => {
    if (toolId === attachmentTools.read) return;
    if (group) groups.add(group);
    tools.explorationRounds =
      group && tools.explorationRounds !== undefined ? groups.size : undefined;
    if (!isRecord(params) || !isRecord(params.scope)) return;

    const args = omit(params, '_intent');
    const read = { toolId, args };
    const scope = params.scope;
    const target = { toolId, scope: omit(scope, 'from', 'to', 'history_days') };
    const previous = group
      ? failed.findIndex((entry) => entry.group !== group && isEqual(entry.target, target))
      : -1;
    if (seen.some((entry) => isEqual(entry, read))) {
      tools.repeatedReads += 1;
    } else if (previous >= 0) {
      tools.possibleRetries += 1;
    }
    if (previous >= 0) failed.splice(previous, 1);
    if (isUnsuccessful && group) failed.push({ target, group });
    seen.push(read);
  };
};

/** The case a grounding call named in `params.scope.detection_id`, when it named one. */
const getScopedCaseId = (params: unknown): string | undefined => {
  const scope = isRecord(params) ? params.scope : undefined;
  const detectionId = isRecord(scope) ? scope.detection_id : undefined;
  return typeof detectionId === 'string' ? detectionId : undefined;
};

const getAttachmentText = (result: unknown): string | undefined => {
  const data = isRecord(result) ? result.data : undefined;
  return isRecord(data) &&
    data.type === NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE &&
    typeof data.data === 'string'
    ? data.data
    : undefined;
};

const getAttachmentEvidence = (text: string): ToolStepSummary[] => {
  try {
    const batch: unknown = JSON.parse(text);
    if (!isRecord(batch) || !Array.isArray(batch.cases)) {
      return [];
    }
    return batch.cases.flatMap((entry: unknown) => {
      if (!isRecord(entry) || typeof entry.detection_id !== 'string' || !isRecord(entry.case)) {
        return [];
      }
      const evidence = Array.isArray(entry.case.evidence) ? entry.case.evidence : [];
      const refs = evidence.flatMap((item: unknown) =>
        isRecord(item) ? [...collectRefs(item.summary)] : []
      );
      return [{ toolId: attachmentTools.read, caseId: entry.detection_id, refs }];
    });
  } catch {
    return [];
  }
};

export interface CreateTriagerAgentRunnerParams {
  agentBuilder: Pick<AgentBuilderPluginStart, 'agents' | 'execution'>;
  /** The caller authorizes the run. Agent Builder executes it as the bound detection account. */
  request: KibanaRequest;
  expectedServiceAccountId: string;
  abortSignal?: AbortSignal;
  resolveConnectorId: () => Promise<string>;
  getBatchData: (cases: TriageCase[]) => DetectionBatchData;
  logger: Logger;
}

/**
 * The one place that calls Agent Builder for the triager. A run is a standalone execution of the
 * bound agent with the built cases as the case attachment and the batch answer schema as
 * its output. It never throws: a refused start, an errored stream, an interrupted round and a round
 * with no answer are `error`, and a run that outlasts `timeoutMs` is aborted and is `timeout`.
 *
 * A custom workflow step may replace this adapter.
 */
export const createTriagerAgentRunner = ({
  agentBuilder,
  request,
  expectedServiceAccountId,
  abortSignal,
  resolveConnectorId,
  getBatchData,
  logger,
}: CreateTriagerAgentRunnerParams): TriagerAgentRunner => ({
  run: async ({ cases, timeoutMs }) => {
    const controller = new AbortController();
    const { signal } = controller;
    let timedOut = false;
    const stoppedResult = (): AgentRunOutput => {
      if (timedOut) return { status: 'timeout' };
      return { status: 'error', message: 'the caller cancelled the triager run' };
    };
    if (abortSignal?.aborted) return stoppedResult();
    const onCallerAbort = () => controller.abort(abortSignal?.reason);
    abortSignal?.addEventListener('abort', onCallerAbort, { once: true });
    let instructionsVersion: InstructionsVersion | undefined;
    const execute = async (): Promise<AgentRunOutput> => {
      const registry = await agentBuilder.agents.getRegistry({ request });
      const agent = await registry.get(NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID);
      if (signal.aborted) return stoppedResult();
      if (agent.service_account_id !== expectedServiceAccountId) {
        return {
          status: 'error',
          message: 'the triager binding does not match the detection account',
        };
      }
      const effective = mergeAgentConfiguration(
        detectionTriagerAgentType.baseConfiguration,
        agent.configuration
      );
      instructionsVersion = {
        effective: hashInstructions(effective.instructions ?? ''),
        shipped: shippedInstructionsVersion,
      };
      const connectorId = await resolveConnectorId();
      if (signal.aborted) return stoppedResult();
      const { events$ } = await agentBuilder.execution.executeAgent({
        mode: AgentExecutionMode.standalone,
        request,
        abortSignal: signal,
        params: {
          agentId: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
          connectorId,
          structuredOutput: true,
          outputSchema: getTriagerBatchOutputSchema(),
          nextInput: {
            message: TRIAGE_MESSAGE,
            attachments: [
              {
                type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE,
                data: getBatchData(cases),
              },
            ],
          },
        },
      });
      if (signal.aborted) {
        return stoppedResult();
      }
      const event = await lastValueFrom(
        events$.pipe(filter(isRoundCompleteEvent), takeUntil(fromEvent(signal, 'abort'))),
        { defaultValue: undefined }
      );
      if (!event) {
        return { status: 'error', message: 'the run ended without a completed round' };
      }
      const { round } = event.data;
      const { interruption, model_usage: modelUsage } = round;
      const calls = round.steps.filter(isToolCallStep);
      const tools: TriagerToolUsage = {
        attempts: calls.length,
        refusals: 0,
        failures: 0,
        resultChars: 0,
        historyAttempts: 0,
        explorationRounds: 0,
        repeatedReads: 0,
        possibleRetries: 0,
      };
      const trackRead = createReadTracker(tools);
      const toolSteps: ToolStepSummary[] = [];
      let groundingFailure: GroundingFailure | undefined;
      for (const { tool_id: toolId, tool_call_group_id: group, params, results } of calls) {
        // Attachment reads wrap a withheld batch in an ordinary text result.
        let withheld = false;
        if (toolId === attachmentTools.read) {
          for (const result of results) {
            const text = getAttachmentText(result);
            if (text === DETECTION_GROUNDING_FAILURE) {
              groundingFailure = 'unavailable';
              withheld = true;
            } else if (text === DETECTION_PLAN_MISMATCH) {
              groundingFailure ??= 'plan_mismatch';
              withheld = true;
            } else if (text) {
              toolSteps.push(...getAttachmentEvidence(text));
            }
          }
        } else {
          toolSteps.push({
            toolId,
            caseId: getScopedCaseId(params),
            refs: [...collectRefs(results)],
          });
        }
        const statuses = results.map(({ data }) => (isRecord(data) ? data.status : undefined));
        const failed =
          withheld || results.some(({ type }) => type === 'error') || statuses.includes('error');
        const refused = statuses.some(
          (status) => typeof status === 'string' && TOOL_REFUSALS.has(status)
        );
        if (failed) {
          tools.failures += 1;
        } else if (refused) {
          tools.refusals += 1;
        }
        const historyTimedOut = results.some(
          ({ data }) =>
            isRecord(data) && isRecord(data.history) && data.history.reason === 'timed_out'
        );
        trackRead({
          toolId,
          params,
          group,
          isUnsuccessful: failed || refused || historyTimedOut,
        });
        if (
          toolId === DETECTION_SUMMARIZE_LOGS_TOOL_ID &&
          isRecord(params) &&
          params.history_days !== undefined
        ) {
          tools.historyAttempts += 1;
        }
        for (const { data } of results) {
          tools.resultChars += JSON.stringify(data)?.length ?? 0;
        }
      }
      const usage = modelUsage && {
        model: modelUsage.model,
        promptTokens: modelUsage.input_tokens,
        cachedTokens: modelUsage.cached_input_tokens ?? 0,
        completionTokens: modelUsage.output_tokens,
        modelCalls: modelUsage.llm_calls,
        lastCallInputTokens: modelUsage.last_call_input_tokens,
      };
      // A later successful read can recover the same batch.
      if (groundingFailure && !toolSteps.some(({ toolId }) => toolId === attachmentTools.read)) {
        return {
          status: 'error',
          message: DETECTION_GROUNDING_FAILURE,
          groundingFailure,
          usage,
          tools,
        };
      }
      if (interruption) {
        const message =
          interruption.type === 'failed' ? interruption.error.message : 'the run was aborted';
        return { status: 'error', message, usage, tools };
      }
      const { structured_output: answers } = round.response;
      if (answers === undefined) {
        return { status: 'error', message: 'the round has no structured answer', usage, tools };
      }
      return {
        status: 'completed',
        answers,
        toolSteps,
        usage,
        tools,
      } satisfies AgentRunOutput;
    };

    // Cancellation races startup too, since the execution stream may not exist when it fires.
    let onAbort: (() => void) | undefined;
    const stopped = new Promise<AgentRunOutput>((resolve) => {
      onAbort = () => resolve(stoppedResult());
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs);
    try {
      const result = await Promise.race([execute(), stopped]);
      return instructionsVersion ? { ...result, instructionsVersion } : result;
    } catch (error) {
      logger.warn(`The triager run failed: ${getErrorMessage(error)}`);
      return { status: 'error', message: getErrorMessage(error), instructionsVersion };
    } finally {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
      abortSignal?.removeEventListener('abort', onCallerAbort);
    }
  },
});

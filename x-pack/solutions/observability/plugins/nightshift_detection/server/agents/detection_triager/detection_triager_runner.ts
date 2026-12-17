/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import {
  AgentExecutionMode,
  isMessageCompleteEvent,
  isRoundCompleteEvent,
  type RoundModelUsageStats,
} from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { KibanaRequest } from '@kbn/core/server';
import { timeoutSignal } from '@kbn/std';
import { NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE } from '../../../common/detection_case';
import {
  getTriagerOutputSchema,
  triagerAnswerSchema,
} from '../../../common/detection_triager_answer';
import type {
  TriagerAnswer,
  TriagerModelUsage,
  ValidationCorrection,
} from '../../../common/detection_triager_answer';
import { SIGNAL_EVIDENCE_ID } from '../../lib/judge_case/constants';
import type { DetectionCaseData } from '../../lib/judge_case/detection_case_builder';
import { createToolReadCollector } from './collect_tool_reads';
import {
  DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
  DETECTION_TRIAGER_MESSAGE,
  NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
} from '.';
import { validateAnswer } from './validate_answer';

/**
 * How long one case may run before it is `failed`. Join cases late in a cascade took over 60 seconds
 * in the bank-of-anthos replay, so 60 seconds split incidents; 120 seconds leaves room above that.
 */
export const DETECTION_TRIAGER_TIMEOUT_MS = 120_000;

/**
 * What one run of the triager on one case ends in. There is no re-prompt and never a guess:
 * - `answered`: the output parsed and validated; `corrections` lists what validation changed.
 * - `refuted`: the same, and the answer refutes the signal's own evidence (`E1`): no event, no join.
 * - `invalid`: the output did not parse, or cited what the case or the tools never held.
 * - `failed`: the run timed out, errored or hit its cap.
 * Every answer carries the instructions version it was produced with, and any outcome carries the
 * model usage of the run when Agent Builder reported it. What the engine does with `invalid` and
 * `failed` (the template path) belongs to #2079.
 */
export type TriagerOutcome = (
  | {
      status: 'answered' | 'refuted';
      answer: TriagerAnswer;
      corrections: ValidationCorrection[];
      instructions_version: string;
    }
  | { status: 'invalid'; reason: string; instructions_version: string }
  | { status: 'failed'; reason: string }
) & { usage?: TriagerModelUsage };

/** Runs the triager on one case, given as the conversation's detection-case attachment. */
export type DetectionTriagerRunner = (params: {
  detectionCase: DetectionCaseData;
  signal?: AbortSignal;
}) => Promise<TriagerOutcome>;

export interface DetectionTriagerRunnerDeps {
  execution: AgentBuilderPluginStart['execution'];
  request: KibanaRequest;
  connectorId?: string;
  timeoutMs?: number;
}

const refutesSignal = (answer: TriagerAnswer): boolean =>
  answer.verdicts.some(
    ({ evidence_id: id, verdict }) => id === SIGNAL_EVIDENCE_ID && verdict === 'refutes'
  );

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'The run failed.';

const rejectOnAbort = (signal: AbortSignal): { promise: Promise<never>; dispose: () => void } => {
  let onAbort = () => {};
  const promise = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error('The run was cancelled or timed out.'));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  return { promise, dispose: () => signal.removeEventListener('abort', onAbort) };
};

/** Adds one round's usage to the run's; a standalone run has one round, but a sum stays right. */
const addUsage = (
  total: TriagerModelUsage | undefined,
  round: RoundModelUsageStats
): TriagerModelUsage => ({
  llm_calls: (total?.llm_calls ?? 0) + round.llm_calls,
  input_tokens: (total?.input_tokens ?? 0) + round.input_tokens,
  output_tokens: (total?.output_tokens ?? 0) + round.output_tokens,
  cached_input_tokens: (total?.cached_input_tokens ?? 0) + (round.cached_input_tokens ?? 0),
});

/**
 * Creates the runner of one engine run. Each case runs as a conversation that is not stored, with
 * the case as its attachment: the same input a `/converse` caller gives the agent.
 */
export const createDetectionTriagerRunner =
  ({
    execution,
    request,
    connectorId,
    timeoutMs = DETECTION_TRIAGER_TIMEOUT_MS,
  }: DetectionTriagerRunnerDeps): DetectionTriagerRunner =>
  async ({ detectionCase, signal }) => {
    const executionId = uuidv4();
    const toolReads = createToolReadCollector();
    // One controller that the caller's signal or the timeout aborts, not `AbortSignal.any`, which
    // keeps its sources' listeners until they are garbage collected and is missing from jsdom.
    const controller = new AbortController();
    const abortRun = () => controller.abort();
    const timeout = timeoutSignal(timeoutMs);
    // Every outcome, a failed one included, reports what the run cost before it ended.
    let usage: TriagerModelUsage | undefined;
    const withUsage = (outcome: TriagerOutcome): TriagerOutcome =>
      usage ? { ...outcome, usage } : outcome;
    try {
      timeout.addEventListener('abort', abortRun, { once: true });
      // An already-aborted signal fires no event: stop before the agent costs anything.
      if (signal?.aborted) throw new Error('The run was cancelled before it started.');
      signal?.addEventListener('abort', abortRun, { once: true });
      // Starting the run can stall too: race it against the abort so the timeout or a cancel still
      // ends the run and releases the case.
      const startAbort = rejectOnAbort(controller.signal);
      const { events$ } = await Promise.race([
        execution.executeAgent({
          mode: AgentExecutionMode.conversation,
          request,
          executionId,
          abortSignal: controller.signal,
          params: {
            agentId: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
            ...(connectorId ? { connectorId } : {}),
            storeConversation: false,
            nextInput: {
              message: DETECTION_TRIAGER_MESSAGE,
              attachments: [
                { type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE, data: detectionCase },
              ],
            },
            structuredOutput: true,
            outputSchema: getTriagerOutputSchema(),
          },
        }),
        startAbort.promise,
      ]).finally(startAbort.dispose);

      const output = await new Promise<object | undefined>((resolve, reject) => {
        let structured: object | undefined;
        const subscription = events$.subscribe({
          next: (event) => {
            toolReads.onEvent(event);
            if (isMessageCompleteEvent(event) && event.data.structured_output) {
              structured = event.data.structured_output;
            }
            if (isRoundCompleteEvent(event) && event.data.round.model_usage) {
              usage = addUsage(usage, event.data.round.model_usage);
            }
          },
          error: reject,
          complete: () => resolve(structured),
        });
        // A run that is aborted or times out may never end its stream, and one aborted while it
        // was starting has no abort event left to hear.
        const onAbort = () => {
          subscription.unsubscribe();
          reject(new Error('The run was cancelled or timed out.'));
        };
        if (controller.signal.aborted) onAbort();
        else controller.signal.addEventListener('abort', onAbort, { once: true });
      });

      const parsed = triagerAnswerSchema.safeParse(output);
      if (!parsed.success) {
        return withUsage({
          status: 'invalid',
          reason: output
            ? `The output does not match the answer schema (${parsed.error.issues[0]?.path.join('.') ?? 'root'}).`
            : 'There was no output.',
          instructions_version: DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
        });
      }

      const validated = validateAnswer({
        answer: parsed.data,
        judgeCase: detectionCase.case,
        ...toolReads.reads(),
      });
      if (validated.status === 'invalid') {
        return withUsage({
          status: 'invalid',
          reason: validated.reason,
          instructions_version: DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
        });
      }
      return withUsage({
        status: refutesSignal(validated.answer) ? 'refuted' : 'answered',
        answer: validated.answer,
        corrections: validated.corrections,
        instructions_version: DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
      });
    } catch (error) {
      return withUsage({ status: 'failed', reason: reasonOf(error) });
    } finally {
      timeout.dispose();
      signal?.removeEventListener('abort', abortRun);
    }
  };

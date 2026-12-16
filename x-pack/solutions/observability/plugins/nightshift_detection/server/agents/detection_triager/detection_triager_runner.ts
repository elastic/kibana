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
  isToolResultEvent,
  type RoundModelUsageStats,
} from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { KibanaRequest } from '@kbn/core/server';
import { timeoutSignal } from '@kbn/std';
import type { IDependencyMap } from '../../../common/dependency_map';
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
import type { EvidenceReader } from '../../lib/judge_case/evidence_reader';
import type { JudgeCase } from '../../lib/judge_case/judge_case_types';
import type { CaseRunRegistry, CaseRunState } from './case_run_registry';
import {
  DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
  DETECTION_TRIAGER_MAX_TOOL_CALLS_PER_CASE,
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

/** Runs the triager on one case. The eval replay depends on this, not on the agent. */
export type DetectionTriagerRunner = (params: {
  judgeCase: JudgeCase;
  /** The Nightshift source the signal came from; the dependency map is read for it. */
  sourceId: string;
  signal?: AbortSignal;
}) => Promise<TriagerOutcome>;

export interface DetectionTriagerRunnerDeps {
  execution: AgentBuilderPluginStart['execution'];
  request: KibanaRequest;
  registry: CaseRunRegistry;
  /** The run's evidence reader: its 40-query cap is shared by every case of the run. */
  reader: EvidenceReader;
  dependencyMap?: IDependencyMap;
  connectorId?: string;
  timeoutMs?: number;
}

const refutesSignal = (answer: TriagerAnswer): boolean =>
  answer.verdicts.some(
    ({ evidence_id: id, verdict }) => id === SIGNAL_EVIDENCE_ID && verdict === 'refutes'
  );

const hasMissingRunState = (data: unknown): boolean =>
  typeof data === 'object' &&
  data !== null &&
  'status' in data &&
  data.status === 'missing_run_state';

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

/** Creates the runner of one engine run. */
export const createDetectionTriagerRunner = ({
  execution,
  request,
  registry,
  reader,
  dependencyMap,
  connectorId,
  timeoutMs = DETECTION_TRIAGER_TIMEOUT_MS,
}: DetectionTriagerRunnerDeps): DetectionTriagerRunner => {
  const runCase: DetectionTriagerRunner = async ({ judgeCase, sourceId, signal }) => {
    const executionId = uuidv4();
    const state: CaseRunState = {
      judgeCase,
      reader,
      sourceId,
      dependencyMap,
      toolCallsLeft: DETECTION_TRIAGER_MAX_TOOL_CALLS_PER_CASE,
      returnedRows: {},
      // Keyed by names the model chose, so it has no prototype for `__proto__` to reach.
      dependencyLookups: Object.create(null) as Record<string, boolean | null>,
    };
    // One controller that the caller's signal or the timeout aborts, not `AbortSignal.any`, which
    // keeps its sources' listeners until they are garbage collected and is missing from jsdom.
    const controller = new AbortController();
    const abortRun = () => controller.abort();
    // Created before the case is registered, so a delay it refuses leaves nothing registered.
    const timeout = timeoutSignal(timeoutMs);
    const release = registry.register(executionId, state);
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
          mode: AgentExecutionMode.standalone,
          request,
          executionId,
          // The tools read the case from this node's memory.
          useTaskManager: false,
          abortSignal: controller.signal,
          params: {
            agentId: NIGHTSHIFT_DETECTION_TRIAGER_AGENT_ID,
            ...(connectorId ? { connectorId } : {}),
            nextInput: { message: JSON.stringify(judgeCase) },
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
            if (isMessageCompleteEvent(event) && event.data.structured_output) {
              structured = event.data.structured_output;
            }
            // A tool that cannot find this run's state ran on another node: the case is not
            // there, so the answer would rest on nothing the tools returned.
            if (
              isToolResultEvent(event) &&
              event.data.results.some(({ data }) => hasMissingRunState(data))
            ) {
              reject(new Error('A triager tool ran where the case is not held.'));
              // Stop the run: the abort listener below unsubscribes from the stream.
              controller.abort();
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
        judgeCase,
        returnedRows: state.returnedRows,
        dependencyLookups: state.dependencyLookups,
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
      release();
    }
  };

  // The run's own errors end as `failed` inside `runCase`; this catches what happens before it.
  return async (params) => {
    try {
      return await runCase(params);
    } catch (error) {
      return { status: 'failed', reason: reasonOf(error) };
    }
  };
};

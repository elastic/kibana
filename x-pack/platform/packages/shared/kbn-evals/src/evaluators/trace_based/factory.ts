/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { isValidTraceId } from '@opentelemetry/api';
import pRetry from 'p-retry';
import type { Direction, EvaluatorScope } from '@kbn/evals-common';
import { mapWithConcurrency } from '@kbn/evals-runner';
import type { EvaluationResult, Evaluator } from '../../types';

export interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: any[][];
  /** Set when a shard failed, so the values may leave out spans. */
  is_partial?: boolean;
}

// Returned by `fetchStats` when the metric is not measurable for this trace, to keep the
// "no value" case distinct from a legitimate score.
const NOT_REPORTED = Symbol('notReported');

export interface TraceBasedEvaluatorConfig {
  name: string;
  // Runs on every attempt, so a query that depends on the cluster mapping sees fields indexed since.
  // `traceIds` holds every trace the task reported (`output.traceIds`, plus `output.traceId`), for
  // metrics that sum over a multi-round task; `traceId` is the task's main trace.
  buildQuery: (traceId: string, traceIds: readonly string[]) => string | Promise<string>;
  extractResult: (response: EsqlResponse) => number | null;
  // Optional validation for the extracted result. Return false to signal the trace data looks
  // incomplete, which triggers a retry. `traceIds` are the traces the query asked for.
  isResultValid?: (
    result: number | null,
    context: { response: EsqlResponse; traceIds: readonly string[] }
  ) => boolean;
  // Trace is present but never emitted this metric, so retrying cannot help. Scored as unreported
  // rather than zero, which the provider never measured.
  isNotReported?: (response: EsqlResponse) => boolean;
  // An unmapped column makes ES|QL reject the query, leaving no row for `isNotReported`. Re-asks
  // without it: a complete trace means unreported rather than not yet indexed.
  notReportedProbe?: {
    matchesQueryError: (error: unknown) => boolean;
    buildQuery: (traceId: string) => string;
    isTraceComplete: (response: EsqlResponse) => boolean;
  };
  // For queries grouped with BY, no rows means no matching spans yet rather than a failed query,
  // so it ends like an ungrouped query's null row: retried, then potentially incomplete.
  emptyResponseIsIncomplete?: boolean;
  // For metrics summed over every reported trace: a reported trace id that is not a valid id
  // cannot be queried, so the score is marked potentially incomplete rather than complete.
  requiresEveryTrace?: boolean;
  // For sums that would understate when data is missing (cost): a potentially incomplete result
  // gets no score, so averages and comparisons leave it out, and keeps the partial value in
  // metadata (`partialScore`) for diagnosis.
  nullWhenIncomplete?: boolean;
  // Context attached to a scored or unreported result, e.g. why it could not be scored.
  describeResult?: (response: EsqlResponse) => Pick<EvaluationResult, 'explanation' | 'metadata'>;
  /**
   * Whether a higher score is an improvement (`maximize`), a lower score is
   * an improvement (`minimize`), or the score cannot be compared across arms
   * at all (`neutral`).
   */
  direction: Direction;
  /** What the metric grades in multi-turn examples. Defaults to `summed`, for metrics that add up. */
  defaultScope?: EvaluatorScope;
  /**
   * How the traces of one multi-turn output combine: added up (`sum`, the default), or `any` for a
   * 0/1 check that passes when one of them passes.
   */
  combineTraces?: 'sum' | 'any';
}

/** Traces of one multi-turn output read in parallel. */
const TRACE_CONCURRENCY = 8;

/**
 * The task's main trace and every trace it reported, the main one last, plus what `traceIds`
 * cannot show: how many rounds reported no trace (`output.missingTraceRounds`), and whether the
 * task stopped before its last round was saved (`output.tracesIncomplete`).
 */
const resolveTraceIds = (
  output: unknown
): {
  traceId: unknown;
  traceIds: unknown[];
  missingTraceRounds: number;
  tracesIncomplete: boolean;
} => {
  const { traceId, traceIds, missingTraceRounds, tracesIncomplete } = (output ?? {}) as {
    traceId?: unknown;
    traceIds?: unknown;
    missingTraceRounds?: unknown;
    tracesIncomplete?: unknown;
  };
  const reported = Array.isArray(traceIds) ? traceIds : [];
  const main = traceId ?? reported.at(-1);
  return {
    traceId: main,
    traceIds: main === undefined ? reported : [...new Set([...reported, main])],
    missingTraceRounds:
      typeof missingTraceRounds === 'number' && missingTraceRounds > 0 ? missingTraceRounds : 0,
    tracesIncomplete: tracesIncomplete === true,
  };
};

function createSingleOutputEvaluator({
  traceEsClient,
  log,
  config,
}: {
  traceEsClient: EsClient;
  log: ToolingLog;
  config: TraceBasedEvaluatorConfig;
}): Evaluator {
  const {
    name,
    buildQuery,
    extractResult,
    isResultValid,
    isNotReported,
    notReportedProbe,
    describeResult,
    direction,
    emptyResponseIsIncomplete,
    requiresEveryTrace,
    nullWhenIncomplete,
  } = config;

  const incompleteScore = (score: number | null) =>
    nullWhenIncomplete ? { score: null, partialScore: score } : { score };

  return {
    direction,
    evaluate: async ({ output }) => {
      const {
        traceId: reportedTraceId,
        traceIds,
        missingTraceRounds,
        tracesIncomplete,
      } = resolveTraceIds(output);

      if (!reportedTraceId) {
        return {
          score: null,
          label: 'unavailable',
          explanation: `No traceId available for ${name} evaluation`,
          metadata: undefined,
        };
      }

      if (typeof reportedTraceId !== 'string' || !isValidTraceId(reportedTraceId)) {
        log.error(`Invalid traceId for ${name}: ${String(reportedTraceId)}`);
        return {
          score: null,
          label: 'error',
          explanation: 'Invalid traceId',
          metadata: undefined,
        };
      }
      const traceId: string = reportedTraceId;
      // Only the main trace is required; a bad extra id is left out rather than failing the metric.
      const validTraceIds = traceIds.filter(
        (id): id is string => typeof id === 'string' && isValidTraceId(id)
      );
      const invalidTraceIds = traceIds
        .filter((id) => !validTraceIds.includes(id as string))
        .map(String);
      if (invalidTraceIds.length > 0) {
        log.warning(`Ignoring invalid extra trace ids for ${name}: ${invalidTraceIds.join(', ')}`);
      }

      let lastResult: number | null | undefined;
      let lastResponse: EsqlResponse | undefined;
      // The response `lastResult` came from, so an incomplete result is described consistently.
      let lastResultResponse: EsqlResponse | undefined;

      async function runQuery(query: string): Promise<EsqlResponse> {
        return (await traceEsClient.esql.query({ query })) as unknown as EsqlResponse;
      }

      // Anything the probe cannot vouch for stays a failure, so real query errors still surface.
      async function probeNotReported(error: unknown): Promise<typeof NOT_REPORTED> {
        if (!notReportedProbe?.matchesQueryError(error)) {
          throw error;
        }

        let probeResponse: EsqlResponse;
        try {
          probeResponse = await runQuery(notReportedProbe.buildQuery(traceId));
        } catch {
          // Probe failed too, so nothing can be concluded about the trace.
          throw error;
        }

        if (!probeResponse.values?.length || !notReportedProbe.isTraceComplete(probeResponse)) {
          throw error;
        }

        log.debug(
          `${name} is not reported by this provider (column missing from the mapping), trace ${traceId} is otherwise complete`
        );
        return NOT_REPORTED;
      }

      async function fetchStats(): Promise<number | typeof NOT_REPORTED> {
        lastResponse = undefined;

        let response: EsqlResponse;
        try {
          response = await runQuery(await buildQuery(traceId, validTraceIds));
        } catch (error) {
          return probeNotReported(error);
        }
        lastResponse = response;

        const { values } = response;

        if (!values || values.length === 0) {
          if (emptyResponseIsIncomplete && lastResult === undefined) {
            lastResult = null;
            lastResultResponse = response;
          }
          throw new Error(`No data found for trace`);
        }

        // A failed shard can drop spans while every trace still shows up, so a partial response
        // is retried; if it never completes, its value ends as potentially incomplete.
        if (response.is_partial) {
          if (!isNotReported?.(response)) {
            lastResult = extractResult(response);
            lastResultResponse = response;
          }
          throw new Error(`${name} query returned partial results, retrying`);
        }

        if (isNotReported?.(response)) {
          return NOT_REPORTED;
        }

        const result = extractResult(response);
        lastResult = result;
        lastResultResponse = response;

        const valid = isResultValid
          ? isResultValid(result, { response, traceIds: validTraceIds })
          : result !== null;
        if (!valid) {
          throw new Error(`${name} result looks incomplete (value: ${result}), retrying`);
        }

        return result as number;
      }

      try {
        const score = await pRetry(fetchStats, {
          retries: 5,
          factor: 2,
          minTimeout: 2000,
          maxTimeout: 60000,
          onFailedAttempt: (error) => {
            log.debug(
              `${name} query failed on attempt ${error.attemptNumber}, ${error.retriesLeft} retries left (traceId: ${traceId}): ${error.message}`
            );
          },
        });

        const description = lastResponse && describeResult?.(lastResponse);

        if (score === NOT_REPORTED) {
          return {
            score: null,
            label: 'unavailable',
            explanation: `${name} was not reported for trace ${traceId}`,
            ...description,
          };
        }

        if (
          requiresEveryTrace &&
          (invalidTraceIds.length > 0 || missingTraceRounds > 0 || tracesIncomplete)
        ) {
          const gaps = [
            ...(invalidTraceIds.length > 0
              ? [
                  `${invalidTraceIds.length} reported trace ${
                    invalidTraceIds.length === 1 ? 'id that is' : 'ids that are'
                  } not valid`,
                ]
              : []),
            ...(missingTraceRounds > 0
              ? [
                  `${missingTraceRounds} ${
                    missingTraceRounds === 1 ? 'round that reported' : 'rounds that reported'
                  } no trace`,
                ]
              : []),
            ...(tracesIncomplete ? ['rounds the task had not saved when it stopped'] : []),
          ];
          const incompleteExplanation = `${name} leaves out ${gaps.join(' and ')}`;
          const { score: incomplete, ...partial } = incompleteScore(score);
          return {
            score: incomplete,
            label: 'potentially_incomplete',
            explanation: description?.explanation
              ? `${incompleteExplanation}. ${description.explanation}`
              : incompleteExplanation,
            metadata: {
              ...description?.metadata,
              ...partial,
              incomplete: true,
              ...(invalidTraceIds.length > 0 && { invalidTraceIds }),
              ...(missingTraceRounds > 0 && { missingTraceRounds }),
              ...(tracesIncomplete && { tracesIncomplete }),
            },
          };
        }

        return {
          score,
          ...description,
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);

        // Exhausting the retry budget is not a suite failure while a usable value is still
        // available, so this stays below `error` to keep genuine failures visible in CI output.
        if (lastResult !== undefined) {
          log.warning(
            `${name} returning potentially incomplete result for trace ${traceId}: ${lastResult} (${errorMessage})`
          );
          const description = lastResultResponse && describeResult?.(lastResultResponse);
          const incompleteExplanation = `${name} may be based on incomplete trace data`;
          const { score: incomplete, ...partial } = incompleteScore(lastResult);
          return {
            score: incomplete,
            label: 'potentially_incomplete',
            explanation: description?.explanation
              ? `${incompleteExplanation}. ${description.explanation}`
              : incompleteExplanation,
            metadata: { ...description?.metadata, ...partial, incomplete: true },
          };
        }

        log.error(`Failed to evaluate ${name} for trace ${traceId}: ${errorMessage}`);
        return {
          label: 'error',
          explanation: `Failed to retrieve ${name}: ${errorMessage}`,
        };
      }
    },
    kind: 'CODE',
    name,
  };
}

/** A partial value would make a turn, and the sum over turns, look cheaper or faster than it was. */
const withoutPartialScore = (result: EvaluationResult): EvaluationResult =>
  result.metadata?.incomplete === true && typeof result.score === 'number'
    ? {
        ...result,
        score: null,
        metadata: { ...result.metadata, partialScore: result.score },
      }
    : result;

/**
 * Creates an evaluator that scores a metric read from the task's trace.
 *
 * For multi-turn examples the executor sets `output.multiTurn`, and the metric is read from each of
 * the output's traces, since a turn resumed after a prompt spans several, and combined with
 * `combineTraces`. Single-turn tasks that report `traceIds` keep reading their main trace, except
 * for metrics that query every trace themselves (`requiresEveryTrace`).
 */
export function createTraceBasedEvaluator(params: {
  traceEsClient: EsClient;
  log: ToolingLog;
  config: TraceBasedEvaluatorConfig;
}): Evaluator {
  const { requiresEveryTrace, defaultScope = 'summed', combineTraces = 'sum' } = params.config;
  const evaluator = createSingleOutputEvaluator(params);
  return {
    ...evaluator,
    defaultScope,
    evaluate: async (evaluatorParams) => {
      const { multiTurn, traceIds } = (evaluatorParams.output ?? {}) as {
        multiTurn?: unknown;
        traceIds?: unknown;
      };
      const { missingTraceRounds } = resolveTraceIds(evaluatorParams.output);
      // What a round without a trace did is unknown, so only a check that already passed counts.
      const withMissingRounds = (result: EvaluationResult): EvaluationResult =>
        missingTraceRounds === 0 ||
        typeof result.score !== 'number' ||
        (combineTraces === 'any' && result.score === 1)
          ? result
          : withoutPartialScore({
              ...result,
              label: 'potentially_incomplete',
              explanation: `${evaluator.name} leaves out ${missingTraceRounds} ${
                missingTraceRounds === 1 ? 'round that' : 'rounds that'
              } reported no trace`,
              metadata: { ...result.metadata, incomplete: true, missingTraceRounds },
            });
      if (multiTurn !== true) {
        return evaluator.evaluate(evaluatorParams);
      }
      if (requiresEveryTrace || !Array.isArray(traceIds) || traceIds.length <= 1) {
        return withMissingRounds(withoutPartialScore(await evaluator.evaluate(evaluatorParams)));
      }

      const results = await mapWithConcurrency(
        traceIds,
        async (traceId) =>
          withoutPartialScore(
            await evaluator.evaluate({ ...evaluatorParams, output: { traceId } })
          ),
        { concurrency: TRACE_CONCURRENCY }
      );
      const metadata = {
        traces: results.map(({ score }, index) => ({
          trace_id: traceIds[index],
          score: score ?? null,
        })),
      };
      // One trace that passed settles the check, even when another could not be read.
      if (combineTraces === 'any' && results.some(({ score }) => score === 1)) {
        return { score: 1, metadata };
      }
      const unscored = results.find(({ score }) => typeof score !== 'number');
      if (unscored) {
        return { ...unscored, score: null };
      }
      return withMissingRounds({
        score:
          combineTraces === 'any'
            ? 0
            : results.reduce((total, { score }) => total + (score ?? 0), 0),
        metadata,
      });
    },
  };
}

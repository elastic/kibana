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
import type { Direction } from '@kbn/evals-common';
import type { EvaluationResult, Evaluator } from '../../types';

export interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: any[][];
}

// Returned by `fetchStats` when the metric is not measurable for this trace, to keep the
// "no value" case distinct from a legitimate score.
const NOT_REPORTED = Symbol('notReported');

/**
 * ES|QL condition matching one trace, or any of several: a task that spans multiple agent rounds
 * produces one trace per round, and a metric over only the last would undercount the run.
 */
export const traceIdFilter = (traceIds: string[]): string =>
  traceIds.length === 1
    ? `trace.id == "${traceIds[0]}"`
    : `trace.id IN (${traceIds.map((id) => `"${id}"`).join(', ')})`;

export interface TraceBasedEvaluatorConfig {
  name: string;
  // `traceId` is the task's last trace; `traceIds` holds every trace of the run (at least it).
  // When both are present, `traceIds` wins for evaluators with `coversEveryTrace`. A caller that
  // scores only part of a run must pass that part as `traceIds` (not override `traceId` alone).
  // Runs on every attempt, so a query that depends on the cluster mapping sees fields indexed since.
  buildQuery: (traceId: string, traceIds: string[]) => string | Promise<string>;
  extractResult: (response: EsqlResponse) => number | null;
  // Optional validation for the extracted result. Return false to signal the trace data looks incomplete, which triggers a retry
  isResultValid?: (result: number | null) => boolean;
  // Trace is present but never emitted this metric, so retrying cannot help. Scored as unreported
  // rather than zero, which the provider never measured.
  isNotReported?: (response: EsqlResponse) => boolean;
  // An unmapped column makes ES|QL reject the query, leaving no row for `isNotReported`. Re-asks
  // without it: a complete trace means unreported rather than not yet indexed.
  notReportedProbe?: {
    matchesQueryError: (error: unknown) => boolean;
    buildQuery: (traceId: string, traceIds: string[]) => string;
    isTraceComplete: (response: EsqlResponse) => boolean;
  };
  // The query reads every trace in `traceIds`, so a multi-trace run is only measured once all of
  // them are indexed. Leave unset for a query that reads `traceId` alone.
  coversEveryTrace?: boolean;
  // For queries grouped with BY, no rows means no matching spans yet rather than a failed query,
  // so it ends like an ungrouped query's null row: retried, then potentially incomplete.
  emptyResponseIsIncomplete?: boolean;
  // Context attached to a scored or unreported result, e.g. why it could not be scored.
  describeResult?: (response: EsqlResponse) => Pick<EvaluationResult, 'explanation' | 'metadata'>;
  /**
   * Whether a higher score is an improvement (`maximize`), a lower score is
   * an improvement (`minimize`), or the score cannot be compared across arms
   * at all (`neutral`).
   */
  direction: Direction;
}

export function createTraceBasedEvaluator({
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
    coversEveryTrace,
  } = config;

  return {
    direction,
    evaluate: async ({ output }) => {
      const { traceId: lastTraceId, traceIds: allTraceIds } = (output ?? {}) as {
        traceId?: unknown;
        traceIds?: unknown;
      };
      // `traceIds` lists every round's trace; `traceId` alone is a single-trace task.
      const traceIds = Array.isArray(allTraceIds) && allTraceIds.length > 0 ? allTraceIds : [];
      const traceId = lastTraceId || traceIds.at(-1);

      if (!traceId) {
        return {
          score: null,
          label: 'unavailable',
          explanation: `No traceId available for ${name} evaluation`,
          metadata: undefined,
        };
      }

      const evaluatedTraceIds: unknown[] = traceIds.length > 0 ? traceIds : [traceId];
      // Single-trace queries still interpolate `traceId`, so it is validated along with the list.
      const isTraceIdValid = [traceId, ...evaluatedTraceIds].every(
        (id) => typeof id === 'string' && isValidTraceId(id)
      );
      if (!isTraceIdValid) {
        log.error(
          `Invalid traceId for ${name} (traceId: ${[traceId, ...evaluatedTraceIds].map(String).join(', ')})`
        );
        return {
          score: null,
          label: 'error',
          explanation: 'Invalid traceId',
          metadata: undefined,
        };
      }

      // Two rounds can share a trace, and the trace count below is of distinct ids.
      const ids = [...new Set(evaluatedTraceIds as string[])];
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
          probeResponse = await runQuery(notReportedProbe.buildQuery(traceId, ids));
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

      // Rounds export independently, so a multi-round sum is only complete once every trace is in.
      async function countIndexedTraces(): Promise<number> {
        const { values } = await runQuery(
          `FROM traces-* | WHERE ${traceIdFilter(ids)} | STATS indexed = COUNT_DISTINCT(trace.id)`
        );
        return Number(values?.[0]?.[0] ?? 0);
      }

      async function fetchStats(): Promise<number | typeof NOT_REPORTED> {
        lastResponse = undefined;

        // Counted before the metric, so a round indexed in between can only make the metric more
        // complete. A partial metric is still read, so an exhausted retry can report it as such.
        const indexed =
          coversEveryTrace && ids.length > 1 ? await countIndexedTraces() : ids.length;
        const tracesMissing = () =>
          new Error(`${name} found ${indexed} of ${ids.length} traces indexed, retrying`);

        let response: EsqlResponse;
        try {
          response = await runQuery(await buildQuery(traceId, ids));
        } catch (error) {
          await probeNotReported(error);
          // Another round may still report the metric.
          if (indexed < ids.length) throw tracesMissing();
          return NOT_REPORTED;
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

        if (isNotReported?.(response)) {
          if (indexed < ids.length) throw tracesMissing();
          return NOT_REPORTED;
        }

        const result = extractResult(response);
        lastResult = result;
        lastResultResponse = response;

        const valid = isResultValid ? isResultValid(result) : result !== null;
        if (!valid) {
          throw new Error(`${name} result looks incomplete (value: ${result}), retrying`);
        }

        if (indexed < ids.length) {
          throw tracesMissing();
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
          return {
            score: lastResult,
            label: 'potentially_incomplete',
            explanation: description?.explanation
              ? `${incompleteExplanation}. ${description.explanation}`
              : incompleteExplanation,
            metadata: { ...description?.metadata, incomplete: true },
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

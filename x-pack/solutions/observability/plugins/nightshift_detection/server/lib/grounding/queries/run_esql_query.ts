/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { timeoutSignal } from '@kbn/std';
import { createTracedEsClient } from '@kbn/traced-es-client';
import { cutText } from '../../../utils/string_utils';
import { getErrorMessage } from '../../errors/get_error_message';
import { hasTimeRange } from '../../strategies/esql_command_semantics';
import { GROUNDING_BOUNDS } from '../grounding_limits';
import type { GroundingRefusal, ResolvedScope } from '../types';
import { composeColumns } from './compose_queries';
import type { ScopeQuery } from './compose_queries';

/** How long one query may run, in milliseconds, before it is reported as timed out. */
const ESQL_QUERY_TIMEOUT_MS = 20_000;
/**
 * A grounding query's result. `partial` says a remote cluster or linked project was skipped, so
 * the table is not complete. `query` is the text that ran.
 */
export type GroundingRun =
  | { result: 'read'; table: EsqlTable; partial: boolean; query: string }
  | Extract<EsqlQueryOutcome, { result: 'error' }>;

export type GroundingFailure = Extract<GroundingRun, { result: 'error' }>;

/**
 * A cell as the response may carry it. The client types a cell as a scalar, but ES|QL also returns
 * arrays for multi-value fields and objects for some types.
 */
export type EsqlCell =
  | string
  | number
  | boolean
  | null
  | readonly EsqlCell[]
  | { readonly [key: string]: EsqlCell };

/** The parts of an ES|QL response a caller reads, optional because a response is not trusted to have them. */
export interface EsqlTable {
  /** The columns that hold a value in some row: the traced client drops the all-null ones. */
  columns?: Array<{ name: string; type?: string }>;
  /** Every column the query returns, the null ones included, as Elasticsearch lists them. */
  all_columns?: Array<{ name: string; type?: string }>;
  values?: EsqlCell[][];
}

export type EsqlQueryOutcome =
  | {
      result: 'read';
      table: EsqlTable;
      /** A remote cluster or linked project was skipped, so the table is not complete. */
      partial: boolean;
    }
  | {
      result: 'error';
      reason: 'aborted' | 'timeout' | 'query_failed';
      message: string;
      /** Elasticsearch's error type, such as `verification_exception`, when it answered with one. */
      errorType?: string;
    };

export interface RunEsqlQueryParams {
  /** For discovery, only transfer the names of populated columns and the partial flag. */
  columnsOnly?: boolean;
  esClient: ElasticsearchClient;
  logger: Logger;
  /** Builds the query text; a throw (the composer on a syntax error) is a failed query. */
  toQuery: () => string;
  /** Names the query in messages and in its trace, such as `evidence query`. */
  label: string;
  /** Stops the query when the run is out of time or cancelled. */
  abortSignal?: AbortSignal;
}

/** The rows of a table as records by column name; a table without columns or values has none. */
export const toRecords = ({
  columns = [],
  values = [],
}: EsqlTable): Array<Record<string, EsqlCell>> =>
  values.map((row) =>
    Object.fromEntries(columns.map(({ name }, index) => [name, row[index] ?? null]))
  );

const getErrorType = (error: unknown): string | undefined => {
  if (!(error instanceof errors.ResponseError)) return undefined;
  const type: unknown = error.body?.error?.type;
  return typeof type === 'string' ? type : undefined;
};

/**
 * Runs one ES|QL query and never throws: a failure, a timeout and an abort are results. A shard
 * failure fails the query (`allow_partial_results: false`). A skipped remote cluster or linked
 * project does not: its response is marked partial, and the table comes back with `partial: true`,
 * so a caller can tell the data is not complete. A query without a start and an end on `@timestamp`
 * is not sent, so no tool can scan a whole source.
 */
export const runEsqlQuery = async ({
  columnsOnly,
  esClient,
  logger,
  toQuery,
  label,
  abortSignal,
}: RunEsqlQueryParams): Promise<EsqlQueryOutcome> => {
  const aborted: EsqlQueryOutcome = {
    result: 'error',
    reason: 'aborted',
    message: `${label} aborted`,
  };
  if (abortSignal?.aborted) {
    return aborted;
  }

  // The timeout is its own signal, so a timeout and a cancelled run tell apart by which one fired.
  // The query gets one controller that either of them aborts, not `AbortSignal.any`, which keeps
  // its sources' listeners until they are garbage collected and is missing from jsdom.
  const timeout = timeoutSignal(ESQL_QUERY_TIMEOUT_MS);
  const controller = new AbortController();
  const abortQuery = () => controller.abort();

  try {
    const query = toQuery();
    if (!hasTimeRange(query)) {
      throw new Error(`${label} not sent: it has no start and end on @timestamp`);
    }
    abortSignal?.addEventListener('abort', abortQuery, { once: true });
    timeout.addEventListener('abort', abortQuery, { once: true });
    // The client binds its signal when it is made, so each query has its own.
    const traced = createTracedEsClient({
      client: esClient,
      logger,
      plugin: 'nightshiftDetection',
      abortSignal: controller.signal,
    });
    const { is_partial: isPartial, ...table }: EsqlTable & { is_partial?: boolean } =
      await traced.esql(label, {
        query,
        allow_partial_results: false,
        ...(columnsOnly ? { filter_path: ['columns.name', 'is_partial'] } : {}),
      });
    // A skipped remote cluster or linked project does not fail the query, even with
    // `allow_partial_results: false`: the response is marked partial instead.
    return { result: 'read', table, partial: isPartial === true };
  } catch (error) {
    // By which signal fired, not by the error: an abort and a response too large are both
    // `RequestAbortedError`. A cancelled run wins over a timeout.
    if (abortSignal?.aborted) {
      return aborted;
    }
    if (timeout.aborted) {
      return {
        result: 'error',
        reason: 'timeout',
        message: `${label} exceeded ${ESQL_QUERY_TIMEOUT_MS} ms`,
      };
    }
    const message = cutText(getErrorMessage(error), GROUNDING_BOUNDS.max_message_chars).text;
    // The client's own request timeout can fire first, when it is set shorter than this one.
    if (error instanceof errors.TimeoutError) {
      return { result: 'error', reason: 'timeout', message };
    }
    const errorType = getErrorType(error);
    return {
      result: 'error',
      reason: 'query_failed',
      message,
      ...(errorType ? { errorType } : {}),
    };
  } finally {
    // So a query that settles early does not leave the deadline timer, or a listener, behind.
    abortSignal?.removeEventListener('abort', abortQuery);
    timeout.dispose();
  }
};

/**
 * Runs a composed query as the current user with the grounding deadline. It never throws: the
 * composer throws on a name it cannot print, so the query is built inside the run, and that throw
 * is a failed query.
 */
export const runGrounding = async ({
  toQuery,
  ...params
}: Omit<RunEsqlQueryParams, 'toQuery'> & {
  toQuery: () => ScopeQuery;
}): Promise<GroundingRun> => {
  let text = '';
  const outcome = await runEsqlQuery({
    ...params,
    toQuery: () => {
      text = toQuery().print('basic');
      return text;
    },
  });
  return outcome.result === 'read' ? { ...outcome, query: text } : outcome;
};

/**
 * Settles why a query that named a field failed to verify: the scope's mapped columns, after the
 * indicator's projection, say whether the name is one. A column that no recent line has a value
 * for is still a column, so this is a read of the mapping, not of the newest line. `partial` says a
 * remote cluster or linked project was skipped, so its columns may be missing.
 */
export const readColumnNames = async ({
  scope,
  esClient,
  logger,
  abortSignal,
}: {
  scope: ResolvedScope;
  esClient: ElasticsearchClient;
  logger: Logger;
  abortSignal?: AbortSignal;
}): Promise<
  { names: string[]; types: Map<string, string | undefined>; partial: boolean } | GroundingFailure
> => {
  const run = await runGrounding({
    esClient,
    logger,
    toQuery: () => composeColumns(scope),
    label: 'column names',
    abortSignal,
  });
  if (run.result === 'error') {
    return run;
  }
  // A query with no row has no column that holds a value, so the traced client lists them apart.
  const columns = run.table.all_columns ?? run.table.columns ?? [];
  return {
    names: columns.map(({ name }) => name),
    types: new Map(columns.map(({ name, type }) => [name, type])),
    partial: run.partial,
  };
};

/** The refusal for a name that is not a column: the names to pick from, up to the listing bound. */
export const toUnknownField = (field: string, names: string[]): GroundingRefusal => ({
  status: 'unknown_field',
  field,
  columns: names.slice(0, GROUNDING_BOUNDS.max_listed_columns),
});

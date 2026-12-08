/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { esql } from '@elastic/esql';
import { esqlTimeRange, getEsqlColumnSchema, type EsqlColumnSchema } from '@kbn/ai-tools';
import { SOURCE_TIMESTAMP_FIELD, getTimestampColumnProblem } from '@kbn/nightshift-shared';
import { parseError } from '../../streams/parse_error';
import { isIndexNotFoundError } from '../latest_source_query';
import { StatusError } from '../../errors/status_error';

/** Reports a failure of the column probe or the random arm, which hard-fail sampling, with its sampling context. */
export const withSamplingErrorContext = async <T>(
  promise: Promise<T>,
  { index, query }: { index: string; query: 'Column probe' | 'Random sampling query' }
): Promise<T> => {
  try {
    return await promise;
  } catch (err) {
    // Missing data is the caller's input, not a sampling failure.
    if (isIndexNotFoundError(err)) {
      throw new StatusError(
        `There are no documents to sample: an index behind [${index}] does not exist yet.`,
        400
      );
    }
    throw new Error(`${query} failed: ${parseError(err).message}`);
  }
};

export type SampleColumnsProbe =
  | { kind: 'supported'; columns: EsqlColumnSchema[] | undefined }
  | { kind: 'empty' }
  | { kind: 'unsupported'; code: 'invalid_query' | 'invalid_timestamp'; problem: string };

interface ProbeSampleColumnsParams {
  esClient: ElasticsearchClient;
  index: string;
  fields?: string[];
  logger: Logger;
  signal: AbortSignal;
}

/** Decides from a source's columns whether it can be sampled; throws only when it cannot tell. */
export const probeSampleColumns = async (
  params: ProbeSampleColumnsParams
): Promise<SampleColumnsProbe> => {
  try {
    return await probeColumns(params);
  } catch (error) {
    throw new Error(`Column probe failed: ${parseError(error).message}`);
  }
};

const probeColumns = async ({
  esClient,
  index,
  fields = [],
  logger,
  signal,
}: ProbeSampleColumnsParams): Promise<SampleColumnsProbe> => {
  let columns: EsqlColumnSchema[];
  try {
    // Only the columns the caller reads: the full schema of a wide source can time out. No time
    // range here: a request-level range narrows the lookup to indices with data in the window,
    // while the sampling query's WHERE does not, so the two could disagree on a column's type.
    columns = await getEsqlColumnSchema({
      esClient,
      index,
      fields: [SOURCE_TIMESTAMP_FIELD, ...new Set(fields)],
      signal,
    });
  } catch (error) {
    // A concrete index that does not exist yet is missing data, not a query to fix.
    if (isIndexNotFoundError(error)) {
      return { kind: 'empty' };
    }
    const { type, message } = parseError(error);
    if (type === 'verification_exception') {
      return {
        kind: 'unsupported',
        code: 'invalid_query',
        problem: `Elasticsearch rejects the query behind [${index}]: ${message}`,
      };
    }
    // A probe that cannot answer must not take sampling down with it: the arms run as they did
    // before the probe existed, the entity arm without its filters.
    logger.warn(`Column probe failed, sampling without it: ${message}`);
    return { kind: 'supported', columns: undefined };
  }

  if (columns.some(({ name }) => name === SOURCE_TIMESTAMP_FIELD)) {
    return checkTimestampColumn(index, columns);
  }

  // The narrowed probe drops unmapped columns, so a missing @timestamp looks the same for a
  // source that never returns one (saved before the source API required it) and for a wildcard
  // with no index yet. The full schema tells them apart: nothing resolves behind a wildcard with
  // no index, while an index without @timestamp still reports its columns, whatever the
  // source's WHERE matches. It is wide, but only runs on a source that is already wrong.
  const fullColumns = await getEsqlColumnSchema({ esClient, index, signal });
  // An empty schema alone is not enough: an index that holds documents but maps no field
  // reports it too, and that one is an invalid source.
  if (fullColumns.length === 0 && !(await hasDocuments({ esClient, index, signal }))) {
    return { kind: 'empty' };
  }
  // Normally a refusal: the source has data but no usable @timestamp. It passes only when an
  // index was created between the two probes, and then these columns carry the entity fields
  // the first answer lacked.
  return checkTimestampColumn(index, fullColumns);
};

const checkTimestampColumn = (index: string, columns: EsqlColumnSchema[]): SampleColumnsProbe => {
  const problem = getTimestampColumnProblem(columns);
  return problem
    ? {
        kind: 'unsupported',
        code: 'invalid_timestamp',
        problem: `Cannot sample [${index}]: ${problem}`,
      }
    : { kind: 'supported', columns };
};

export const hasDocuments = async ({
  esClient,
  index,
  timeRange,
  signal,
}: {
  esClient: ElasticsearchClient;
  index: string;
  timeRange?: { start: number; end: number };
  signal: AbortSignal;
}): Promise<boolean> => {
  const source = esql.from([index]);
  const scoped = timeRange
    ? source.where`${esqlTimeRange(timeRange.start, timeRange.end)}`
    : source;
  // A partial answer cannot prove absence: a shard or remote that did not respond may hold the data.
  const response = (await esClient.esql.query(
    {
      query: scoped.limit(1).pipe`STATS total = COUNT(*)`.print('basic'),
      allow_partial_results: false,
    },
    { signal }
  )) as unknown as { values: unknown[][] };
  const total = response.values[0]?.[0];
  if (typeof total !== 'number') {
    throw new Error(`Unexpected document count for [${index}]: ${JSON.stringify(total)}`);
  }
  return total > 0;
};

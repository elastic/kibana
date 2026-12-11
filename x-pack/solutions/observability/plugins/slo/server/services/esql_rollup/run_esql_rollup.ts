/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { EsqlEsqlResult, FieldValue } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { ALL_VALUE } from '@kbn/slo-schema';
import { getSLOPipelineId, SLI_DESTINATION_INDEX_NAME } from '../../../common/constants';
import {
  buildEsqlRollupQuery,
  ESQL_ROLLUP_ROW_LIMIT,
  getEsqlRollupBucketSizeInSeconds,
  isTimeSeriesQuery,
} from './build_esql_rollup_query';
import type { EsqlRollupState, EsqlRollupStateRepository } from './esql_rollup_state_repository';
import type { EsqlSLODefinition } from './is_esql_slo';

export const ESQL_ROLLUP_CHUNK_BUCKETS = 120;
const ESQL_QUERY_TIMEOUT_MS = 30_000;

export interface EsqlRollupWindow {
  bucketMs: number;
  holdbackMs: number;
  from: number;
  queryTo: number;
  persistTo: number;
}

export interface EsqlRollupDoc {
  '@timestamp': string;
  slo: {
    numerator: number;
    denominator: number;
    groupings: Record<string, FieldValue>;
    isGoodSlice?: 0 | 1;
  };
}

export interface EsqlRollupResult {
  chunks: number;
  queries: number;
  docs: number;
  checkpoint?: string;
}

const floorTo = (value: number, step: number): number => Math.floor(value / step) * step;

const getGroupByFields = (slo: EsqlSLODefinition): string[] =>
  [slo.groupBy].flat().filter((field) => !!field && field !== ALL_VALUE);

/** Computes the time range to roll up: from the checkpoint (or the start of the backfill) to the last final bucket. */
export const computeEsqlRollupWindow = (
  slo: EsqlSLODefinition,
  checkpoint: string | undefined,
  now: Date
): EsqlRollupWindow => {
  const bucketMs = getEsqlRollupBucketSizeInSeconds(slo) * 1000;
  // INCREASE / RATE under-estimate the last bucket of a queried window, so it is written by the next run
  const holdbackMs = isTimeSeriesQuery(slo.indicator.params.query) ? bucketMs : 0;
  const queryTo = floorTo(now.getTime() - slo.settings.syncDelay.asSeconds() * 1000, bucketMs);
  const persistTo = queryTo - holdbackMs;

  if (checkpoint) {
    return { bucketMs, holdbackMs, from: Date.parse(checkpoint), queryTo, persistTo };
  }

  const from = slo.settings.preventInitialBackfill
    ? persistTo - bucketMs
    : floorTo(now.getTime() - slo.timeWindow.duration.asSeconds() * 1000, bucketMs);

  return { bucketMs, holdbackMs, from, queryTo, persistTo };
};

const isGoodSlice = (numerator: number, denominator: number, timesliceTarget: number): 0 | 1 => {
  if (denominator === 0) {
    return 1;
  }
  const ratio = numerator / denominator;
  // same comparator as the timeslices rollup transforms (getTimesliceTargetComparator)
  const isGood = timesliceTarget === 0 ? ratio > timesliceTarget : ratio >= timesliceTarget;
  return isGood ? 1 : 0;
};

export const getEsqlRollupDocId = (timestamp: string, instanceId: string): string =>
  createHash('sha256').update(`${timestamp}|${instanceId}`).digest('hex');

/** Converts ES|QL rows into rollup documents keyed by a deterministic id, dropping buckets at or after persistBefore. */
export const toEsqlRollupDocs = (
  slo: EsqlSLODefinition,
  result: Pick<EsqlEsqlResult, 'columns' | 'values'>,
  persistBefore: number
): Array<{ id: string; doc: EsqlRollupDoc }> => {
  const columnIndex = new Map(result.columns.map(({ name }, index) => [name, index]));
  const groupFields = getGroupByFields(slo);
  const timesliceTarget =
    slo.budgetingMethod === 'timeslices' ? slo.objective.timesliceTarget : undefined;

  return result.values.flatMap((row) => {
    const get = (column: string): FieldValue | undefined => {
      const index = columnIndex.get(column);
      return index === undefined ? undefined : row[index];
    };
    const timestamp = get('@timestamp');
    const numerator = get('slo.numerator');
    const denominator = get('slo.denominator');

    if (
      typeof timestamp !== 'string' ||
      typeof numerator !== 'number' ||
      typeof denominator !== 'number' ||
      Date.parse(timestamp) >= persistBefore
    ) {
      return [];
    }

    // dotted keys such as `host.name` are expanded by the SLI pipeline's dot_expander
    const groupings: Record<string, FieldValue> = Object.fromEntries(
      groupFields.map((field) => [field, get(`slo.groupings.${field}`) ?? null])
    );
    const instanceId =
      groupFields.length === 0 ? ALL_VALUE : groupFields.map((f) => String(groupings[f])).join(',');

    const doc: EsqlRollupDoc = {
      '@timestamp': timestamp,
      slo: {
        numerator: Math.round(numerator),
        denominator: Math.round(denominator),
        groupings,
        ...(timesliceTarget !== undefined && {
          isGoodSlice: isGoodSlice(numerator, denominator, timesliceTarget),
        }),
      },
    };

    return [{ id: getEsqlRollupDocId(timestamp, instanceId), doc }];
  });
};

interface RunEsqlRollupParams {
  slo: EsqlSLODefinition;
  spaceId: string;
  state?: EsqlRollupState;
  now: Date;
  /** runs the ES|QL query, with the privileges of the SLO's API key */
  queryClient: ElasticsearchClient;
  /** writes the rollup documents into the SLI index */
  internalClient: ElasticsearchClient;
  stateRepository: EsqlRollupStateRepository;
  logger: Logger;
  signal: AbortSignal;
}

/** Rolls up one ES|QL SLO from its checkpoint to the last final bucket, saving the checkpoint after each chunk. */
export const runEsqlRollup = async ({
  slo,
  spaceId,
  state,
  now,
  queryClient,
  internalClient,
  stateRepository,
  logger,
  signal,
}: RunEsqlRollupParams): Promise<EsqlRollupResult> => {
  const { bucketMs, holdbackMs, from, queryTo, persistTo } = computeEsqlRollupWindow(
    slo,
    state?.checkpoint,
    now
  );
  const result: EsqlRollupResult = {
    chunks: 0,
    queries: 0,
    docs: 0,
    checkpoint: state?.checkpoint,
  };
  const { timestampField } = slo.indicator.params;
  const query = buildEsqlRollupQuery(slo);

  for (let cur = from; cur < persistTo;) {
    const chunkPersistTo = Math.min(cur + ESQL_ROLLUP_CHUNK_BUCKETS * bucketMs, persistTo);
    const chunkQueryTo = Math.min(chunkPersistTo + holdbackMs, queryTo);

    const response = await queryClient.esql.query(
      {
        query,
        filter: {
          range: {
            [timestampField]: {
              gte: new Date(cur).toISOString(),
              lt: new Date(chunkQueryTo).toISOString(),
            },
          },
        },
      },
      { requestTimeout: ESQL_QUERY_TIMEOUT_MS, signal }
    );
    result.queries++;

    if (response.values.length >= ESQL_ROLLUP_ROW_LIMIT) {
      throw new Error(
        `The ES|QL rollup query returned more than ${ESQL_ROLLUP_ROW_LIMIT} rows for [${new Date(
          cur
        ).toISOString()}, ${new Date(chunkQueryTo).toISOString()}): this is not supported`
      );
    }

    const docs = toEsqlRollupDocs(slo, response, chunkPersistTo);
    if (docs.length > 0) {
      const bulkResponse = await internalClient.bulk(
        {
          index: SLI_DESTINATION_INDEX_NAME,
          pipeline: getSLOPipelineId(slo.id, slo.revision),
          operations: docs.flatMap(({ id, doc }) => [{ index: { _id: id } }, doc]),
        },
        { signal }
      );
      if (bulkResponse.errors) {
        const firstError = bulkResponse.items.find((item) => item.index?.error)?.index?.error;
        throw new Error(`Failed to index ES|QL rollup documents: ${firstError?.reason}`);
      }
      result.docs += docs.length;
    }

    cur = chunkPersistTo;
    result.chunks++;
    result.checkpoint = new Date(cur).toISOString();
    // a revision reset or deleted during the run gets its state document recreated here (POC limitation)
    await stateRepository.upsert({
      ...state,
      sloId: slo.id,
      revision: slo.revision,
      spaceId,
      checkpoint: result.checkpoint,
    });
  }

  logger.debug(
    `ES|QL rollup of SLO [${slo.id}] revision [${slo.revision}]: ${result.chunks} chunks, ${result.docs} docs, checkpoint [${result.checkpoint}]`
  );

  return result;
};

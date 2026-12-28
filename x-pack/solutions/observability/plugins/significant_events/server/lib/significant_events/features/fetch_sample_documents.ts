/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { Builder, esql } from '@elastic/esql';
import type { ESQLSingleAstItem } from '@elastic/esql/types';
import type { FeatureWithFilter } from '@kbn/significant-events-schema';
import { getSampleDocumentsEsql, type EsqlColumnSchema } from '@kbn/ai-tools';
import { getDiverseSampleDocuments } from '@kbn/nightshift-ai';
import { conditionToESQLFilterAst } from '@kbn/nightshift-shared';
import { getConditionFields } from '@kbn/streamlang';
import { partition } from 'lodash';
import { withSpan } from '@kbn/apm-utils';
import { timeoutSignal } from '@kbn/std';
import {
  type EntityField,
  type EntityFilter,
  getEntityFilters,
  isEntityValuesFilter,
} from './get_entity_filters';
import { parseError } from '../../streams/parse_error';
import { createSignificantEventsTracedEsClient } from '../create_significant_events_traced_es_client';
import { StatusError } from '../../errors/status_error';
import { probeSampleColumns, withSamplingErrorContext } from './probe_sample_columns';

type SampleHit = SearchHit<Record<string, unknown>> & { patternId?: string };
const EMPTY_SAMPLE: { hits: SampleHit[] } = { hits: [] };

type SamplingStrategy = 'entity-filtered' | 'diverse' | 'random';

export async function fetchSampleDocuments({
  esClient,
  index,
  start,
  end,
  features,
  logger,
  size,
  entityFilteredRatio,
  diverseRatio,
  maxEntityFilters,
  entityFields = [],
  seenDocIds,
  seenPatternIds,
  iteration,
  samplingTimeoutMs,
}: {
  esClient: ElasticsearchClient;
  index: string;
  start: number;
  end: number;
  features: FeatureWithFilter[];
  logger: Logger;
  size: number;
  entityFilteredRatio: number;
  diverseRatio: number;
  iteration: number;
  maxEntityFilters: number;
  entityFields?: EntityField[];
  seenDocIds?: readonly string[];
  seenPatternIds?: ReadonlySet<string>;
  samplingTimeoutMs: number;
}) {
  if (entityFilteredRatio < 0 || diverseRatio < 0) {
    throw new Error(
      `entityFilteredRatio (${entityFilteredRatio}) and diverseRatio (${diverseRatio}) must be >= 0`
    );
  }
  if (entityFilteredRatio + diverseRatio > 1) {
    throw new Error(
      `entityFilteredRatio (${entityFilteredRatio}) + diverseRatio (${diverseRatio}) must be <= 1`
    );
  }

  const { filters: entityFilters, omitted } = getEntityFilters(features, maxEntityFilters);
  const samplingSignal = timeoutSignal(samplingTimeoutMs);
  try {
    const probe = await probeSampleColumns({
      esClient,
      index,
      fields: entityFilters.flatMap((filter) => getFilterFields(filter)),
      logger,
      signal: samplingSignal,
    });
    if (probe.kind === 'unsupported') {
      throw new StatusError(probe.problem, 400);
    }
    if (probe.kind === 'empty') {
      // An empty sample lets the workflow end on its "no documents" skip instead of failing the run.
      logger.debug(() => `No documents behind [${index}] yet; nothing to sample.`);
      return {
        documents: [],
        totalFilters: features.length,
        filtersCapped: omitted > 0,
        hasFilteredDocuments: false,
      };
    }
    const { columns: sampleColumns } = probe;

    const tracedEsClient = createSignificantEventsTracedEsClient({
      client: esClient,
      logger,
      abortSignal: samplingSignal,
    });

    if (entityFilters.length === 0) {
      const diverseSize = Math.round(size * diverseRatio);

      const [{ hits: diverseHits }, { hits: randomHits }] = await Promise.all([
        diverseSize > 0
          ? withSpan(
              {
                name: 'sample_documents_diverse',
                labels: { stream: index, strategy: 'diverse', sampleSize: String(diverseSize) },
              },
              () =>
                getDiverseSampleDocuments({
                  esClient: tracedEsClient,
                  index,
                  start,
                  end,
                  size: diverseSize,
                  entityFields,
                  seenPatternIds,
                  iteration,
                  logger,
                  signal: samplingSignal,
                })
            ).catch((err) => {
              logger.warn(`Diverse sampling query failed: ${parseError(err).message}`);
              return EMPTY_SAMPLE;
            })
          : Promise.resolve(EMPTY_SAMPLE),
        withSamplingErrorContext(
          withSpan(
            {
              name: 'sample_documents_random',
              labels: { stream: index, strategy: 'random', sampleSize: String(size) },
            },
            () =>
              getSampleDocumentsEsql({
                esClient,
                index,
                start,
                end,
                sampleSize: size,
                abortSignal: samplingSignal,
              })
          ),
          { index, query: 'Random sampling query' }
        ),
      ]);

      const { documents, bucketCounts } = mergeDocuments(
        [
          { hits: diverseHits, cap: diverseSize, label: 'diverse' },
          { hits: randomHits, cap: size, label: 'random' },
        ],
        size,
        seenDocIds
      );

      logger.debug(
        () =>
          `Sampled ${documents.length} documents (${bucketCounts.diverse} diverse, ${
            bucketCounts.random
          } random). ${
            features.length === 0
              ? 'No entities available to filter by.'
              : `No entity filters could be applied (${omitted} features omitted).`
          }`
      );

      return {
        documents,
        totalFilters: features.length,
        filtersCapped: omitted > 0,
        hasFilteredDocuments: false,
      };
    }

    const entityFilteredSize = Math.round(size * entityFilteredRatio);
    const diverseSize = Math.round(size * diverseRatio);

    const [{ hits: entityFilteredHits }, { hits: diverseHits }, { hits: randomHits }] =
      await Promise.all([
        withSpan(
          {
            name: 'sample_documents_entity_filtered',
            labels: {
              stream: index,
              strategy: 'entity-filtered',
              sampleSize: String(entityFilteredSize),
            },
          },
          () =>
            fetchEntityFilteredDocuments({
              esClient,
              index,
              start,
              end,
              sampleSize: entityFilteredSize,
              entityFilters,
              columns: sampleColumns,
              logger,
              abortSignal: samplingSignal,
            })
        ).catch((err) => {
          logger.warn(`Entity-filtered sampling query failed: ${parseError(err).message}`);
          return EMPTY_SAMPLE;
        }),
        diverseSize > 0
          ? withSpan(
              {
                name: 'sample_documents_diverse',
                labels: {
                  stream: index,
                  strategy: 'diverse',
                  sampleSize: String(diverseSize + entityFilteredSize),
                },
              },
              () =>
                getDiverseSampleDocuments({
                  esClient: tracedEsClient,
                  index,
                  start,
                  end,
                  size: diverseSize,
                  backfillSize: entityFilteredSize,
                  entityFields,
                  seenPatternIds,
                  iteration,
                  logger,
                  signal: samplingSignal,
                })
            ).catch((err) => {
              logger.warn(`Diverse sampling query failed: ${parseError(err).message}`);
              return EMPTY_SAMPLE;
            })
          : Promise.resolve(EMPTY_SAMPLE),
        withSamplingErrorContext(
          withSpan(
            {
              name: 'sample_documents_random',
              labels: { stream: index, strategy: 'random', sampleSize: String(size) },
            },
            () =>
              getSampleDocumentsEsql({
                esClient,
                index,
                start,
                end,
                sampleSize: size,
                abortSignal: samplingSignal,
              })
          ),
          { index, query: 'Random sampling query' }
        ),
      ]);

    const { documents, bucketCounts } = mergeDocuments(
      [
        { hits: entityFilteredHits, cap: entityFilteredSize, label: 'entity-filtered' },
        { hits: diverseHits, cap: diverseSize, label: 'diverse' },
        { hits: randomHits, cap: size, label: 'random' },
      ],
      size,
      seenDocIds
    );

    logger.debug(
      () =>
        `Sampled ${documents.length} documents (${
          bucketCounts['entity-filtered']
        } entity-filtered, ${bucketCounts.diverse} diverse of which ${Math.max(
          0,
          bucketCounts.diverse - diverseSize
        )} backfilled unused entity-filtered slots, ${bucketCounts.random} random). ${
          entityFilters.length
        } entity filters applied (${omitted} features omitted):\n${JSON.stringify(entityFilters)}`
    );

    return {
      documents,
      totalFilters: features.length,
      filtersCapped: omitted > 0,
      hasFilteredDocuments: entityFilteredHits.length > 0,
    };
  } finally {
    samplingSignal.dispose();
  }
}

/**
 * Runs the entity-filtered arm on the filters the source can evaluate from its mappings.
 *
 * Deliberately no `SET unmapped_fields="LOAD"`: when a filter field is unmapped in some
 * backing indices, LOAD parses `_source` for every document there, and the arm's count
 * query does it over the whole window. On wildcard logs sources that turned a 3 s query
 * into a timeout that only surfaced as a warning (elastic/nightshift-program#2273).
 * Filters on fields with no mapping at all are skipped; the diverse and random arms backfill.
 */
async function fetchEntityFilteredDocuments({
  esClient,
  index,
  start,
  end,
  sampleSize,
  entityFilters,
  columns,
  logger,
  abortSignal,
}: {
  esClient: ElasticsearchClient;
  index: string;
  start: number;
  end: number;
  sampleSize: number;
  entityFilters: EntityFilter[];
  /** Absent when the column probe failed: no filter can be checked, so the arm has nothing to run. */
  columns: EsqlColumnSchema[] | undefined;
  logger: Logger;
  abortSignal: AbortSignal;
}): Promise<{ hits: Array<SearchHit<Record<string, unknown>>> }> {
  if (!columns) {
    return EMPTY_SAMPLE;
  }
  // A type conflict across backing indices surfaces as `unsupported`, which no comparison accepts.
  const queryableFields = new Set(
    columns.filter(({ type }) => type !== 'unsupported').map(({ name }) => name)
  );
  const [queryableFilters, skippedFilters] = partition(entityFilters, (filter) =>
    getFilterFields(filter).every((name) => queryableFields.has(name))
  );

  if (skippedFilters.length > 0) {
    logger.debug(
      () =>
        `Skipped ${
          skippedFilters.length
        } entity filters on fields that are unmapped or have conflicting types in [${index}]:\n${JSON.stringify(
          skippedFilters
        )}`
    );
  }
  if (queryableFilters.length === 0) {
    return EMPTY_SAMPLE;
  }

  return getSampleDocumentsEsql({
    esClient,
    index,
    start,
    end,
    sampleSize,
    whereCondition: queryableFilters
      .map(toExclusionAst)
      .reduce((left, right) => Builder.expression.func.binary('and', [left, right])),
    abortSignal,
  });
}

const getFilterFields = (filter: EntityFilter): string[] =>
  isEntityValuesFilter(filter)
    ? [filter.field]
    : getConditionFields(filter).map(({ name }) => name);

const toLiteral = (value: string | number | boolean) => {
  if (typeof value === 'string') {
    return esql.str(value);
  }
  return typeof value === 'number' ? esql.num(value) : esql.bool(value);
};

const toExclusionAst = (filter: EntityFilter): ESQLSingleAstItem => {
  if (!isEntityValuesFilter(filter)) {
    return conditionToESQLFilterAst({ not: filter });
  }

  const notIn = esql.exp`${esql.col(filter.field)} NOT IN (${filter.values.map(toLiteral)})`;
  const isNull = Builder.expression.func.postfix(
    'IS NULL',
    Builder.expression.column(filter.field)
  );
  // The composer re-parses spliced ASTs as text, so a bare OR would bind looser than the surrounding AND.
  return Builder.expression.parens(Builder.expression.func.binary('or', [notIn, isNull]));
};

function mergeDocuments(
  prioritizedHits: Array<{
    hits: SampleHit[];
    cap: number;
    label: SamplingStrategy;
  }>,
  totalSize: number,
  seenDocIds?: readonly string[]
): {
  documents: SampleHit[];
  bucketCounts: Record<SamplingStrategy, number>;
} {
  const seen = new Set(seenDocIds);
  const result: SampleHit[] = [];
  const bucketCounts = { 'entity-filtered': 0, diverse: 0, random: 0 };

  // Cumulative: a bucket's unused slots carry to the next.
  let limit = 0;
  for (const { hits, cap, label } of prioritizedHits) {
    limit = Math.min(limit + cap, totalSize);
    const countBefore = result.length;
    for (const hit of hits) {
      if (result.length >= limit) break;
      if (hit._id && seen.has(hit._id)) continue;
      if (hit._id) seen.add(hit._id);
      result.push(hit);
    }
    bucketCounts[label] = result.length - countBefore;
  }

  return { documents: result, bucketCounts };
}

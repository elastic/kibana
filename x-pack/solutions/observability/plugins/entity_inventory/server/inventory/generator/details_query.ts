/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import type { OutputColumn } from './columns';
import { buildColumns, planColumnNames } from './columns';
import { quoteIdentifier } from './esql_syntax';
import type { IdentityPlan } from './identity';
import { ENTITY_ID_COLUMN, resolveIdentityPlan } from './identity';
import type { EntityIdentity } from './details_entity_identity_filter';
import { buildDetailsEntityIdentityFilter } from './details_entity_identity_filter';
import { metricScaleOffsetEvalsForPlan, metricStatsAggsForPlan } from './list_query';
import { buildMetricPresenceWherePredicate } from './metrics/metrics';
import { assertParses } from './parse_guard';
import { CONTINUATION, INDEX_MODE, TIMESTAMP } from './constants';
import { hasComputableMetrics, sourceCommandOf } from './utils';
import type { GeneratedQuery, QueryPlan, TimeWindow } from './types';

/** The details query column holding each time bucket's start. */
export const BUCKET_COLUMN = 'tbucket';

/** The row cap of every details query. */
export const DETAILS_ROW_LIMIT = 10000;

/** What {@link buildDetailsQuery} assembles one plan's details query from. */
export interface DetailsQueryInput {
  plan: QueryPlan;
  identity: IdentityPlan;
  columns: OutputColumn[];
  window: TimeWindow;
  entities: readonly EntityIdentity[];
  bucketCount: number;
}

const assertValidBucketCount = (bucketCount: number): void => {
  if (!Number.isInteger(bucketCount) || bucketCount <= 0) {
    throw new RangeError(
      `details query bucket count must be a positive integer, got ${bucketCount}`
    );
  }
};

/**
 * Returns the plan's details query (metrics per entity and time bucket for `entities`); throws when
 * the plan has no computable metric.
 */
export const buildDetailsQuery = ({
  plan,
  identity,
  columns,
  window,
  entities,
  bucketCount,
}: DetailsQueryInput): GeneratedQuery => {
  assertValidBucketCount(bucketCount);
  if (!hasComputableMetrics(plan)) {
    throw new Error(`plan ${plan.index} has no metric its ${plan.engine} engine can compute`);
  }
  const { engine, filter: planFilter, metrics } = plan;
  const { groupingFields, presenceFilter, idEvaluation, rawIdentityColumns } = identity;
  const { filter: entityIdentityFilter, params: entityIdentityParams } =
    buildDetailsEntityIdentityFilter(groupingFields, entities);
  const metricPresenceCondition = buildMetricPresenceWherePredicate(metrics);
  const whereConditions = [
    ...(engine === 'FROM' ? [`${INDEX_MODE} != "time_series"`] : []),
    `${TIMESTAMP} >= ?from AND ${TIMESTAMP} < ?to`,
    ...(planFilter !== undefined ? [`(${planFilter})`] : []),
    presenceFilter,
    ...(metricPresenceCondition !== undefined ? [metricPresenceCondition] : []),
    // On the raw grouping fields, not `entity.id`, so the filter pushes down to the index.
    entityIdentityFilter,
  ];
  // Copies each identity field the id evaluation overwrites, so the column's `null` type survives.
  const rawIdentityAssignments = [...rawIdentityColumns].map(
    ([field, column]) => `${quoteIdentifier(column)} = ${quoteIdentifier(field)}`
  );
  const quotedBucketColumn = quoteIdentifier(BUCKET_COLUMN);
  const metricAggregations = metricStatsAggsForPlan(plan);
  const groupByExpressions = [
    `${quotedBucketColumn} = TBUCKET(${bucketCount}, ?from, ?to)`,
    ...groupingFields.map(quoteIdentifier),
  ];
  const evalAssignments = [
    ...metricScaleOffsetEvalsForPlan(plan),
    ...rawIdentityAssignments,
    idEvaluation,
  ];
  const outputColumnNames = planColumnNames(
    columns.filter(({ kind }) => kind === 'id' || kind === 'identity' || kind === 'metric'),
    plan
  );

  const esql = [
    'SET unmapped_fields="nullify";',
    sourceCommandOf(plan),
    `| WHERE ${whereConditions.join(`${CONTINUATION}AND `)}`,
    `| STATS ${metricAggregations.join(`,${CONTINUATION}`)}${CONTINUATION}BY ${groupByExpressions.join(', ')}`,
    `| EVAL ${evalAssignments.join(', ')}`,
    `| KEEP ${[...outputColumnNames, ...rawIdentityColumns.values(), BUCKET_COLUMN]
      .map(quoteIdentifier)
      .join(', ')}`,
    `| SORT ${quoteIdentifier(ENTITY_ID_COLUMN)} ASC, ${quotedBucketColumn} ASC`,
    `| LIMIT ${DETAILS_ROW_LIMIT}`,
  ].join('\n');

  assertParses(esql);
  return { esql, params: [{ from: window.from }, { to: window.to }, ...entityIdentityParams] };
};

/** Returns one details query per plan that passes `hasComputableMetrics`, in plan order. */
export const generateDetailsQueries = (
  definition: EntityDefinitionWithoutId,
  plans: QueryPlan[],
  window: TimeWindow,
  entities: readonly EntityIdentity[],
  bucketCount: number
): GeneratedQuery[] => {
  assertValidBucketCount(bucketCount);
  const identity = resolveIdentityPlan(definition);
  const columns = buildColumns(definition, plans, identity);
  return plans
    .filter(hasComputableMetrics)
    .map((plan) => buildDetailsQuery({ plan, identity, columns, window, entities, bucketCount }));
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import type { OutputColumn } from './columns';
import { LAST_SEEN_COLUMN } from './columns';
import { CONTINUATION, TIMESTAMP } from './constants';
import { quoteIdentifier } from './esql_syntax';
import type { IdentityPlan } from './identity';
import { ENTITY_ID_COLUMN } from './identity';
import { assertParses } from './parse_guard';
import type { GeneratedQuery, QueryPlan, TimeWindow } from './types';
import { assertValidLimit } from './utils';

/** Where OpenTelemetry logs, and so entity events, are stored. */
export const ENTITY_EVENTS_INDEX_PATTERN = 'logs-*.otel-*,logs.otel*';

const STATE_EVENT = 'entity.state';
const DELETE_EVENT = 'entity.delete';
const CLUSTER_NAME_KEY = 'k8s.cluster.name';

// Kubernetes definitions name most columns after OpenTelemetry semantic conventions already; only
// the ECS names they borrow for identity need translating.
const toSemanticConventionKey = (column: string): string => {
  if (column === 'orchestrator.cluster.name') {
    return CLUSTER_NAME_KEY;
  }
  if (column === 'kubernetes.namespace') {
    return 'k8s.namespace.name';
  }
  return column.replace(/^kubernetes\./, 'k8s.');
};

const extract = (map: 'entity.id' | 'entity.description', key: string): string =>
  `FIELD_EXTRACT(${map}, ${JSON.stringify(key)})`;

const valueExpression = (type: string, key: string): string => {
  if (key === CLUSTER_NAME_KEY) {
    return `COALESCE(resource.attributes.${CLUSTER_NAME_KEY}, ${extract(
      'entity.description',
      key
    )})`;
  }
  const candidates = [extract('entity.description', key), extract('entity.id', key)];
  // Some workloads, ReplicaSets and DaemonSets among them, report their own name only as the
  // workload name.
  if (key === `${type}.name`) {
    const kind = JSON.stringify(type.replace(/^k8s\./, ''));
    candidates.push(
      `CASE(TO_LOWER(${extract('entity.description', 'k8s.workload.kind')}) == ${kind}, ${extract(
        'entity.description',
        'k8s.workload.name'
      )})`
    );
  }
  return `COALESCE(${candidates.join(', ')})`;
};

/** The plan under which the entity events query is run and reported. */
export const buildEntityEventsPlan = (index: number): QueryPlan => ({
  index,
  sourceIndex: index,
  indexPattern: ENTITY_EVENTS_INDEX_PATTERN,
  engine: 'FROM',
  attributes: [],
  metrics: [],
  entityEvents: true,
});

/**
 * Builds the query reading the current entities of a type from OpenTelemetry entity events, into
 * the same columns as the source queries so the rows merge by `entity.id`. Every Kubernetes
 * definition reads them without declaring anything, since the event's `entity.type` is the
 * definition type. Returns undefined for any other definition.
 */
export const buildEntityEventsQuery = (
  definition: EntityDefinitionWithoutId,
  {
    identity,
    columns,
    window,
    limit,
  }: {
    identity: IdentityPlan;
    columns: OutputColumn[];
    window: TimeWindow;
    limit: number;
  }
): GeneratedQuery | undefined => {
  assertValidLimit(limit, 'entity events query');
  const { type, dynamic } = definition;
  const { groupingFields, presenceFilter, idEvaluation, rawIdentityColumns } = identity;
  if (dynamic?.category !== 'kubernetes' || rawIdentityColumns.size > 0) {
    return undefined;
  }

  // A source with value labels shows lower case states, such as `running` for a pod phase.
  const labelled = new Set(
    dynamic.sources.flatMap(({ attributes = [] }) =>
      attributes.flatMap(({ name, valueLabels }) => (valueLabels ? [name] : []))
    )
  );
  const names = [
    ...new Set([
      ...groupingFields,
      ...columns.flatMap(({ name, kind }) => (kind === 'attribute' ? [name] : [])),
    ]),
  ];
  const fields = names.map((name) => {
    const value = valueExpression(type, toSemanticConventionKey(name));
    return {
      column: quoteIdentifier(name),
      raw: quoteIdentifier(`event:${name}`),
      value: labelled.has(name) ? `TO_LOWER(${value})` : value,
    };
  });

  const eventId = quoteIdentifier('event:id');
  const lastEvent = quoteIdentifier('event:name');
  const lastSeen = quoteIdentifier(LAST_SEEN_COLUMN);
  const entityId = quoteIdentifier(ENTITY_ID_COLUMN);
  const assignments = [
    `${eventId} = TO_STRING(entity.id)`,
    ...fields.map(({ raw, value }) => `${raw} = ${value}`),
  ];
  const aggregations = [
    ...fields.map(
      ({ column, raw }) => `${column} = LAST(${raw}, ${TIMESTAMP}) WHERE ${raw} IS NOT NULL`
    ),
    `${lastEvent} = LAST(event_name, ${TIMESTAMP})`,
    `${lastSeen} = MAX(${TIMESTAMP})`,
  ];

  const esql = [
    'SET unmapped_fields="nullify";',
    `FROM ${ENTITY_EVENTS_INDEX_PATTERN}`,
    `| WHERE ${[
      `${TIMESTAMP} >= ?from AND ${TIMESTAMP} < ?to`,
      `event_name IN ("${STATE_EVENT}", "${DELETE_EVENT}")`,
      'entity.type == ?type',
    ].join(`${CONTINUATION}AND `)}`,
    `| EVAL ${assignments.join(`,${CONTINUATION}`)}`,
    `| STATS ${aggregations.join(`,${CONTINUATION}`)}${CONTINUATION}BY ${eventId}`,
    `| WHERE ${lastEvent} != "${DELETE_EVENT}" AND ${presenceFilter}`,
    `| EVAL ${idEvaluation}`,
    `| KEEP ${[entityId, ...fields.map(({ column }) => column), lastSeen].join(', ')}`,
    `| SORT ${lastSeen} DESC NULLS LAST, ${entityId} ASC`,
    `| LIMIT ${limit}`,
  ].join('\n');

  assertParses(esql);
  return { esql, params: [{ from: window.from }, { to: window.to }, { type }] };
};

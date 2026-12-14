/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  convertFiltersToESQLExpression,
  convertQueryToESQLExpression,
  escapeStringValue,
  sanitazeESQLInput,
} from '@kbn/esql-utils';
import type { Indicator, KQLCustomIndicator } from '@kbn/slo-schema';
import { ALL_VALUE, is, kqlWithFiltersSchema } from '@kbn/slo-schema';

type KqlQuery = KQLCustomIndicator['params']['good'];

export interface BadEventsEsql {
  sample: string;
  overTime: string;
  byGroup?: string;
}

export interface GetBadEventsEsqlParams {
  indicator: Indicator;
  from: Date;
  to: Date;
  groupings?: Record<string, string | number>;
  groupBy?: string[];
}

const toField = (field: string): string => sanitazeESQLInput(field) ?? field;

const toKqlExpression = (query: string): string =>
  convertQueryToESQLExpression({ language: 'kuery', query: query.replace(/\s+/g, ' ') });

interface ExpressionParts {
  kql: string;
  filters: string;
}

const toExpressionParts = (query: KqlQuery | undefined): ExpressionParts => {
  if (query === undefined) return { kql: '', filters: '' };
  if (!is(kqlWithFiltersSchema, query)) {
    return { kql: toKqlExpression(query), filters: '' };
  }
  const { esqlExpression } = convertFiltersToESQLExpression(query.filters);
  return { kql: toKqlExpression(query.kqlQuery), filters: esqlExpression };
};

const toExpression = (query: KqlQuery | undefined): string => {
  const { kql, filters } = toExpressionParts(query);
  return [kql, filters].filter((expression) => expression.length > 0).join(' AND ');
};

// A comparison on a missing field is null in ES|QL, and so is the negation of null: NOT would
// drop the events that lack the field of a good condition, although they are not good. `IS NULL`
// brings them back, and unlike COALESCE it is accepted around KQL() and the match operator.
const toNotGoodExpression = (query: KqlQuery | undefined): string => {
  const { filters } = toExpressionParts(query);
  const good = toExpression(query) || 'true';
  return filters.length > 0 ? `(NOT (${good}) OR (${filters}) IS NULL)` : `NOT (${good})`;
};

// Untranslatable filters (custom DSL, scripted) cannot be dropped without changing which events are bad.
const isTranslatable = (query: KqlQuery | undefined): boolean =>
  !is(kqlWithFiltersSchema, query) ||
  convertFiltersToESQLExpression(query.filters).untranslatableFilters.length === 0;

// The match operator, unlike `==`, also matches a value of a multivalued field, as terms grouping does.
const toGroupingExpression = ([field, value]: [string, string | number]): string =>
  `${toField(field)} : ${typeof value === 'number' ? value : escapeStringValue(value)}`;

export const getBadEventsEsql = ({
  indicator,
  from,
  to,
  groupings = {},
  groupBy = [],
}: GetBadEventsEsqlParams): BadEventsEsql | undefined => {
  if (indicator.type !== 'sli.kql.custom') return undefined;

  const { index, timestampField, filter, total, good } = indicator.params;
  if (![filter, total, good].every(isTranslatable)) return undefined;

  const timestamp = toField(timestampField);
  const conditions = [
    toExpression(filter),
    toExpression(total),
    toNotGoodExpression(good),
    ...Object.entries(groupings).map(toGroupingExpression),
  ].filter((condition) => condition.length > 0);

  const badEvents = [
    `FROM ${index}`,
    `| WHERE ${timestamp} >= TO_DATETIME("${from.toISOString()}") AND ${timestamp} <= TO_DATETIME("${to.toISOString()}")`,
    `| WHERE ${conditions.join(' AND ')}`,
  ];
  const groupByFields = groupBy.filter((field) => field !== ALL_VALUE);

  return {
    sample: [...badEvents, `| SORT ${timestamp} DESC`, '| LIMIT 50'].join('\n'),
    overTime: [
      ...badEvents,
      `| STATS bad_events = COUNT(*) BY bucket = BUCKET(${timestamp}, 5 minutes)`,
      '| SORT bucket',
    ].join('\n'),
    ...(groupByFields.length > 0
      ? {
          byGroup: [
            ...badEvents,
            `| STATS bad_events = COUNT(*) BY ${groupByFields.map(toField).join(', ')}`,
            '| SORT bad_events DESC',
            '| LIMIT 25',
          ].join('\n'),
        }
      : {}),
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { Ast, Query } from '@elastic/eui';
import type {
  Clause,
  FieldClause,
  GroupClause,
  OperatorType,
} from '@elastic/eui/src/components/search_bar/query/ast';
import type { DateValue } from '@elastic/eui/src/components/search_bar/query/date_value';
import moment from 'moment';

type SearchBarQueryContainer = ReturnType<typeof Query.toESQuery>;

const CREATION_FIELD = 'creation';

const isCreationClause = (clause: Clause): clause is FieldClause =>
  Query.isField(clause) && clause.field === CREATION_FIELD;

const isGroupWithCreationClause = (clause: Clause): clause is GroupClause =>
  clause.type === 'group' && clause.value.some(isCreationClause);

const toEsQuery = (clauses: Clause[]) => Query.toESQuery(new Query(Ast.create(clauses)));

/**
 * Elasticsearch maps the creation date as `epoch_millis`, so the bounds have to be sent in milliseconds.
 * A calendar period (day, week, month or year) spans from its start to the exclusive start of the next one.
 */
export const getCreationDateRange = (
  { granularity, resolve }: Pick<DateValue, 'granularity' | 'resolve'>,
  operator: OperatorType
): estypes.QueryDslNumberRangeQuery => {
  const date = moment.utc(resolve());

  if (!granularity) {
    const timestamp = date.valueOf();
    return operator === 'eq' || operator === 'exact'
      ? { gte: timestamp, lte: timestamp }
      : { [operator]: timestamp };
  }

  const start = granularity.start(date.clone()).valueOf();
  const startOfNext = granularity.startOfNext(date.clone()).valueOf();

  switch (operator) {
    case 'gt':
      return { gte: startOfNext };
    case 'gte':
      return { gte: start };
    case 'lt':
      return { lt: start };
    case 'lte':
      return { lt: startOfNext };
    default:
      return { gte: start, lt: startOfNext };
  }
};

const creationClauseToEsQuery = ({ operator, value }: FieldClause): SearchBarQueryContainer => {
  // The search bar schema only accepts dates for this field.
  const dates = (Array.isArray(value) ? value : [value]) as DateValue[];
  const ranges = dates.map((date) => ({
    range: { [CREATION_FIELD]: getCreationDateRange(date, operator) },
  }));

  return ranges.length === 1 ? ranges[0] : { bool: { should: ranges } };
};

const groupClauseToEsQuery = ({ value }: GroupClause): SearchBarQueryContainer => ({
  bool: { should: value.map((clause) => apiKeysSearchToEsQuery([clause])) },
});

const apiKeysSearchToEsQuery = (clauses: Clause[]): SearchBarQueryContainer => {
  const must: SearchBarQueryContainer[] = [];
  const mustNot: SearchBarQueryContainer[] = [];
  const otherClauses: Clause[] = [];

  clauses.forEach((clause) => {
    if (isCreationClause(clause)) {
      (Query.isMust(clause) ? must : mustNot).push(creationClauseToEsQuery(clause));
    } else if (isGroupWithCreationClause(clause)) {
      (Query.isMust(clause) ? must : mustNot).push(groupClauseToEsQuery(clause));
    } else {
      otherClauses.push(clause);
    }
  });

  if (must.length === 0 && mustNot.length === 0) {
    return toEsQuery(otherClauses);
  }

  if (otherClauses.length > 0) {
    const { bool } = toEsQuery(otherClauses);
    must.unshift(...(bool?.must ?? []));
    mustNot.unshift(...(bool?.must_not ?? []));
  }

  return {
    bool: {
      ...(must.length > 0 && { must }),
      ...(mustNot.length > 0 && { must_not: mustNot }),
    },
  };
};

/**
 * Converts the search bar query to Elasticsearch query DSL.
 *
 * EUI handles everything except the creation date. For dates it emits date math strings, which Elasticsearch
 * rejects for `epoch_millis` fields, drops the milliseconds, and doesn't support the `=` operator. Its
 * `fieldValuesToQuery` option can't fix that because it isn't applied to clauses inside `(... or ...)` groups.
 */
export const getApiKeysEsQuery = (query: Query): SearchBarQueryContainer =>
  apiKeysSearchToEsQuery(query.ast.clauses);

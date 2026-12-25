/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue, formatEsqlIdentifier, formatEsqlSources } from '@kbn/esql-utils';

interface EqualityCondition {
  type: 'equals';
  fields: readonly string[];
  value: string;
}

interface InCondition {
  type: 'in';
  field: string;
  values: readonly string[];
}

interface MissingCondition {
  type: 'missing';
  fields: readonly string[];
}

interface KqlCondition {
  type: 'kql';
  value: string;
}

export type MetricsEsqlCondition =
  | EqualityCondition
  | InCondition
  | MissingCondition
  | KqlCondition
  | {
      type: 'or';
      conditions: readonly MetricsEsqlCondition[];
    };

const joinExpressions = (expressions: string[], operator: 'AND' | 'OR') =>
  expressions.length === 1 ? expressions[0] : `(${expressions.join(` ${operator} `)})`;

const buildCondition = (condition: MetricsEsqlCondition): string => {
  switch (condition.type) {
    case 'equals':
      return joinExpressions(
        condition.fields.map(
          (field) => `${formatEsqlIdentifier(field)} == ${escapeStringValue(condition.value)}`
        ),
        'OR'
      );
    case 'in':
      if (condition.values.length === 0) {
        return 'false';
      }
      return `${formatEsqlIdentifier(condition.field)} IN (${condition.values
        .map(escapeStringValue)
        .join(', ')})`;
    case 'missing':
      return joinExpressions(
        condition.fields.map((field) => `${formatEsqlIdentifier(field)} IS NULL`),
        'AND'
      );
    case 'kql':
      return `KQL(${escapeStringValue(condition.value)})`;
    case 'or':
      return joinExpressions(condition.conditions.map(buildCondition), 'OR');
  }
};

export const buildMetricsEsqlQuery = ({
  indexPattern,
  conditions = [],
  kql,
}: {
  indexPattern: string;
  conditions?: readonly MetricsEsqlCondition[];
  kql?: string;
}): string => {
  const clauses = conditions.map(buildCondition).filter(Boolean);
  if (kql?.trim()) {
    clauses.push(`KQL(${escapeStringValue(kql)})`);
  }

  return [
    `TS ${formatEsqlSources(indexPattern)}`,
    clauses.length > 0 ? `| WHERE ${clauses.join(' AND ')}` : undefined,
  ]
    .filter(Boolean)
    .join('\n');
};

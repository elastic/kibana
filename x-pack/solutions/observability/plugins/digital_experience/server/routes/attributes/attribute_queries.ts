/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { applicationConditions } from '../../../common/application_esql';
import type { DigitalExperienceIndices } from '../../../common/indices';
import { SOURCE_SESSION_ID_FIELD } from '../../../common/otel_source_fields';
import type { OverviewFilters } from '../../../common/overview_filters';
import { esqlDocumentConditions, esqlFilterEvals } from '../../../common/overview_filters_esql';

export interface AttributeQueryParams {
  serviceName: string;
  environment?: string;
  filters?: OverviewFilters;
  indices: DigitalExperienceIndices;
}

/** The columns of a row of `attributeValuesQuery`: a value of the attribute and its sessions. */
export interface AttributeValueRow {
  value: string;
  sessions: number;
}

/**
 * A stored field as ES|QL reads it. Attribute keys are the application's, so they can hold
 * characters that end a bare name, such as a dash.
 */
export const esqlFieldName = (field: string): string => `\`${field.replaceAll('`', '``')}\``;

/** The name of the column that holds the sessions of the `index`th field of `attributeSessionsQuery`. */
export const attributeSessionsColumn = (index: number): string => `sessions_${index}`;

/** The documents of the application's sessions the Overview's filters keep, up to `FROM` and `WHERE`. */
const sessionDocuments = (
  { serviceName, environment, filters = {}, indices }: AttributeQueryParams,
  extraConditions: string[] = []
): string[] => {
  const filterEvals = esqlFilterEvals(filters);
  const documentConditions = esqlDocumentConditions(filters);
  return [
    `FROM ${indices.telemetryLogs}`,
    `| WHERE ${[
      ...applicationConditions({ serviceName, environment }),
      `${SOURCE_SESSION_ID_FIELD} IS NOT NULL`,
      ...extraConditions,
    ].join(' AND ')}`,
    ...(filterEvals.length > 0 ? [`| EVAL ${filterEvals.join(', ')}`] : []),
    ...(documentConditions.length > 0 ? [`| WHERE ${documentConditions.join(' AND ')}`] : []),
  ];
};

/**
 * The sessions that have each of `fields`, in one row whose columns are `attributeSessionsColumn`
 * of the fields' positions.
 */
export const attributeSessionsQuery = (
  params: AttributeQueryParams & { fields: readonly string[] }
): ComposerQuery =>
  esql(
    [
      ...sessionDocuments(params),
      `| STATS ${params.fields
        .map(
          (field, index) =>
            `${attributeSessionsColumn(index)} = COUNT_DISTINCT(${SOURCE_SESSION_ID_FIELD}) WHERE ${esqlFieldName(field)} IS NOT NULL`
        )
        .join(', ')}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

/** The `limit` most frequent values of `field`, by the sessions that have each. */
export const attributeValuesQuery = ({
  field,
  limit,
  ...params
}: AttributeQueryParams & { field: string; limit: number }): ComposerQuery =>
  esql(
    [
      ...sessionDocuments(params, [`${esqlFieldName(field)} IS NOT NULL`]),
      `| STATS sessions = COUNT_DISTINCT(${SOURCE_SESSION_ID_FIELD}) BY value = TO_STRING(${esqlFieldName(field)})`,
      `| SORT sessions DESC, value ASC`,
      `| LIMIT ${limit}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');

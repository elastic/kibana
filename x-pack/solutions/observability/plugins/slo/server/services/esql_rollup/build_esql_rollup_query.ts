/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSourceCommandFromESQLQuery } from '@kbn/esql-utils';
import { ALL_VALUE } from '@kbn/slo-schema';
import type { SLODefinition } from '../../domain/models';
import type { EsqlSLODefinition } from './is_esql_slo';

export const ESQL_ROLLUP_ROW_LIMIT = 10000;

const OCCURRENCES_BUCKET_SECONDS = 60;

export const getEsqlRollupBucketSizeInSeconds = (slo: SLODefinition): number =>
  slo.budgetingMethod === 'timeslices' && slo.objective.timesliceWindow
    ? slo.objective.timesliceWindow.asSeconds()
    : OCCURRENCES_BUCKET_SECONDS;

export const isTimeSeriesQuery = (query: string): boolean =>
  getSourceCommandFromESQLQuery(query) === 'TS';

// field names such as `labels.app-name` are not valid unquoted ES|QL identifiers
const quoteIdentifier = (name: string): string => `\`${name.replaceAll('`', '``')}\``;

export const getGroupByFields = (groupBy: SLODefinition['groupBy']): string[] =>
  [groupBy].flat().filter((field) => !!field && field !== ALL_VALUE);

/** Builds the ES|QL query producing one row per (bucket, instance) with the SLI numerator and denominator. */
export const buildEsqlRollupQuery = (
  slo: EsqlSLODefinition,
  { limit = ESQL_ROLLUP_ROW_LIMIT }: { limit?: number } = {}
): string => {
  const { query, good, total, timestampField } = slo.indicator.params;
  const bucketSeconds = getEsqlRollupBucketSizeInSeconds(slo);
  const groupFields = getGroupByFields(slo.groupBy);

  const bucket = isTimeSeriesQuery(query)
    ? `TBUCKET(${bucketSeconds} seconds)`
    : `BUCKET(${quoteIdentifier(timestampField)}, ${bucketSeconds} seconds)`;

  const by = [
    `\`@timestamp\` = ${bucket}`,
    ...groupFields.map(
      (field) => `${quoteIdentifier(`slo.groupings.${field}`)} = ${quoteIdentifier(field)}`
    ),
  ].join(', ');

  const commands = [
    query.trim(),
    `STATS \`slo.numerator\` = ${good}, \`slo.denominator\` = ${total} BY ${by}`,
    ...groupFields.map((field) => `WHERE ${quoteIdentifier(`slo.groupings.${field}`)} IS NOT NULL`),
    `LIMIT ${limit}`,
  ];

  return commands.join(' | ');
};

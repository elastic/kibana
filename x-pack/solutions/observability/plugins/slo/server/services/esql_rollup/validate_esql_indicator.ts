/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { errors } from '@elastic/elasticsearch';
import { IllegalArgumentError } from '../../errors';
import { buildEsqlRollupQuery } from './build_esql_rollup_query';
import type { EsqlSLODefinition } from './is_esql_slo';

const NUMERIC_COLUMN_TYPES = new Set([
  'integer',
  'long',
  'unsigned_long',
  'double',
  'counter_integer',
  'counter_long',
  'counter_double',
]);

const VALUE_COLUMNS = ['slo.numerator', 'slo.denominator'];

/** Runs the generated rollup query with LIMIT 0 as the caller and rejects invalid or non-numeric queries. */
export const validateEsqlIndicator = async (
  slo: EsqlSLODefinition,
  esClient: ElasticsearchClient,
  { signal }: { signal?: AbortSignal } = {}
): Promise<void> => {
  const query = buildEsqlRollupQuery(slo, { limit: 0 });

  let columns: Array<{ name: string; type: string }>;
  try {
    ({ columns } = await esClient.esql.query({ query }, { signal }));
  } catch (err) {
    if (err instanceof errors.ResponseError && err.statusCode === 400) {
      const reason = err.body?.error?.reason ?? err.message;
      throw new IllegalArgumentError(`Invalid ES|QL indicator: ${reason}`);
    }
    throw err;
  }

  for (const name of VALUE_COLUMNS) {
    const column = columns.find((col) => col.name === name);
    if (!column || !NUMERIC_COLUMN_TYPES.has(column.type)) {
      throw new IllegalArgumentError(
        `Invalid ES|QL indicator: [${name}] must be numeric, got [${column?.type ?? 'missing'}]`
      );
    }
  }
};

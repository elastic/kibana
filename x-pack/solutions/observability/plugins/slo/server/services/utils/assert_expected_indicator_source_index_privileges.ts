/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import type { SLODefinition } from '../../domain/models';
import { IllegalArgumentError, SecurityException } from '../../errors';
import { buildEsqlRollupQuery } from '../esql_rollup/build_esql_rollup_query';

const getSourceIndexPatterns = (slo: SLODefinition): string[] => {
  const { indicator } = slo;
  if (indicator.type !== 'sli.esql.custom') {
    return [indicator.params.index];
  }

  // parse the generated query, not only its prefix: the sources checked must be the ones the rollup task reads
  const rollupQuery = buildEsqlRollupQuery({ ...slo, indicator });
  const patterns = getIndexPatternFromESQLQuery(rollupQuery)
    .split(',')
    .map((pattern) => pattern.trim())
    .filter(Boolean);
  if (patterns.length === 0) {
    throw new IllegalArgumentError(
      'Invalid ES|QL indicator: the query must start with a FROM or TS command naming the source indices'
    );
  }
  return patterns;
};

export async function assertExpectedIndicatorSourceIndexPrivileges(
  slo: SLODefinition,
  esClient: ElasticsearchClient,
  { signal }: { signal?: AbortSignal } = {}
) {
  const indexPatterns = getSourceIndexPatterns(slo);
  const privileges = await esClient.security.hasPrivileges(
    {
      index: [{ names: indexPatterns, privileges: ['read', 'view_index_metadata'] }],
    },
    { signal }
  );
  if (!privileges.has_all_requested) {
    throw new SecurityException(
      `Missing ['read', 'view_index_metadata'] privileges on the source index [${indexPatterns}]`
    );
  }
}

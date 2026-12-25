/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsAggregationContainer,
  AggregationsStringTermsAggregate,
} from '@elastic/elasticsearch/lib/api/types';
import { RiskSeverity } from '../../../../../common/search_strategy';
import { SEVERITY_UI_SORT_ORDER } from '../../../common/utils';
import { RESOLUTION_RISK_LEVEL_FIELD } from '../entities_grid/common';
import type { RowsMode } from '../entities_grid/common';

export const toBucketMap = (
  raw: Partial<AggregationsStringTermsAggregate> | undefined
): Record<string, number> => {
  const buckets = Array.isArray(raw?.buckets) ? raw.buckets : [];
  return Object.fromEntries(buckets.map(({ key, doc_count }) => [key, doc_count]));
};

const RISK_LEVEL_TERMS = {
  field: 'entity.risk.calculated_level',
  size: SEVERITY_UI_SORT_ORDER.length,
  missing: RiskSeverity.Unknown,
};

/** A resolved entity's risk level is its group's, else its own: both are stored on its doc. */
export const buildRiskLevelAggs = (
  rowsMode: RowsMode
): Record<string, AggregationsAggregationContainer> =>
  rowsMode === 'resolved'
    ? {
        risk_levels: {
          filter: { bool: { must_not: { exists: { field: RESOLUTION_RISK_LEVEL_FIELD } } } },
          aggs: { levels: { terms: RISK_LEVEL_TERMS } },
        },
        group_risk_levels: {
          filter: { exists: { field: RESOLUTION_RISK_LEVEL_FIELD } },
          aggs: {
            levels: {
              terms: { field: RESOLUTION_RISK_LEVEL_FIELD, size: SEVERITY_UI_SORT_ORDER.length },
            },
          },
        },
      }
    : { risk_levels: { terms: RISK_LEVEL_TERMS } };

export const getResolvedRowsFilter = (rowsMode: RowsMode) =>
  rowsMode === 'resolved'
    ? [
        {
          bool: {
            must_not: {
              exists: { field: 'entity.relationships.resolution.resolved_to' },
            },
          },
        },
      ]
    : [];

export const addCounts = (
  a: Record<string, number>,
  b: Record<string, number>
): Record<string, number> =>
  Object.entries(b).reduce((sum, [key, count]) => ({ ...sum, [key]: (sum[key] ?? 0) + count }), a);

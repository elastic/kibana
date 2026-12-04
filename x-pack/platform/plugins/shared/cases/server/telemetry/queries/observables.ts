/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { SavedObjectsRawDocSource } from '@kbn/core-saved-objects-api-server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  MAX_OBSERVABLES_PER_CASE,
  OWNERS,
} from '../../../common/constants';
import {
  AUTO_EXTRACT_OBSERVABLE_DESCRIPTION,
  OBSERVABLE_TYPES_BUILTIN_KEYS,
} from '../../../common/constants/observables';
import type { Owner } from '../../../common/constants/types';
import type { TelemetrySavedObjectsClient } from '../telemetry_saved_objects_client';
import type { SolutionTelemetry } from '../types';

type Scope = Owner | 'all';
type ScopeTelemetry = Pick<SolutionTelemetry, 'observables' | 'totalWithMaxObservables'>;
type TypeGroup = 'default' | 'custom';

interface ByType<AutoCount> {
  byType: {
    buckets: Record<TypeGroup, { doc_count: number; auto: AutoCount }>;
  };
}

interface ScopeAggregations {
  embedded: ByType<{ doc_count: number }>;
  standalone: ByType<{ value: number }>;
  atLimit: { doc_count: number };
}

const embeddedPath = `${CASE_SAVED_OBJECT}.observables`;
const standaloneAutoFlag = 'is_auto_extracted_observable';

const byType = (field: string, auto: estypes.AggregationsAggregationContainer) => ({
  byType: {
    filters: {
      filters: { default: { terms: { [field]: OBSERVABLE_TYPES_BUILTIN_KEYS } } },
      other_bucket_key: 'custom',
    },
    aggs: { auto },
  },
});

const buildScope = (scope?: ScopeAggregations): ScopeTelemetry => {
  const counts = (type: TypeGroup) => {
    const embedded = scope?.embedded.byType.buckets[type];
    const standalone = scope?.standalone.byType.buckets[type];
    const total = (embedded?.doc_count ?? 0) + (standalone?.doc_count ?? 0);
    const auto = (embedded?.auto.doc_count ?? 0) + (standalone?.auto.value ?? 0);
    return { total, auto, manual: total - auto };
  };
  const builtin = counts('default');
  const custom = counts('custom');
  return {
    observables: {
      auto: { default: builtin.auto, custom: custom.auto },
      manual: { default: builtin.manual, custom: custom.manual },
      total: builtin.total + custom.total,
    },
    totalWithMaxObservables: scope?.atLimit.doc_count ?? 0,
  };
};

/** Counts both stores without returning observable values, descriptions, or custom type keys. */
export const getObservablesTelemetry = async (
  savedObjectsClient: TelemetrySavedObjectsClient
): Promise<Record<Scope, ScopeTelemetry>> => {
  const response = await savedObjectsClient.search<
    SavedObjectsRawDocSource,
    { scopes: { buckets: Record<Scope, ScopeAggregations> } }
  >({
    type: [CASE_SAVED_OBJECT, CASE_OBSERVABLE_SAVED_OBJECT],
    namespaces: ['*'],
    size: 0,
    allow_partial_search_results: false,
    runtime_mappings: {
      // The standalone description is stored but not indexed. Read it only in the standalone
      // aggregation and emit a numeric flag, including zero for a null or missing description.
      [standaloneAutoFlag]: {
        type: 'long',
        script: {
          source: `emit(params.marker.equals(params._source[params.soType]?.description) ? 1L : 0L)`,
          params: {
            marker: AUTO_EXTRACT_OBSERVABLE_DESCRIPTION,
            soType: CASE_OBSERVABLE_SAVED_OBJECT,
          },
        },
      },
    },
    aggs: {
      scopes: {
        filters: {
          filters: {
            all: { match_all: {} },
            ...Object.fromEntries(
              OWNERS.map((owner) => [
                owner,
                {
                  bool: {
                    should: [
                      { term: { [`${CASE_SAVED_OBJECT}.owner`]: owner } },
                      { term: { [`${CASE_OBSERVABLE_SAVED_OBJECT}.owner`]: owner } },
                    ],
                  },
                },
              ])
            ),
          },
        },
        aggs: {
          embedded: {
            nested: { path: embeddedPath },
            aggs: byType(`${embeddedPath}.typeKey`, {
              filter: {
                term: { [`${embeddedPath}.description`]: AUTO_EXTRACT_OBSERVABLE_DESCRIPTION },
              },
            }),
          },
          standalone: {
            filter: { term: { type: CASE_OBSERVABLE_SAVED_OBJECT } },
            aggs: byType(`${CASE_OBSERVABLE_SAVED_OBJECT}.type_key`, {
              sum: { field: standaloneAutoFlag },
            }),
          },
          atLimit: {
            filter: {
              range: {
                [`${CASE_SAVED_OBJECT}.total_observables`]: { gte: MAX_OBSERVABLES_PER_CASE },
              },
            },
          },
        },
      },
    },
  });
  if (response.timed_out || response._shards.failed > 0) {
    throw new Error('Incomplete case observable telemetry search');
  }
  const scopes = response.aggregations?.scopes?.buckets;
  return {
    all: buildScope(scopes?.all),
    securitySolution: buildScope(scopes?.securitySolution),
    observability: buildScope(scopes?.observability),
    cases: buildScope(scopes?.cases),
  };
};

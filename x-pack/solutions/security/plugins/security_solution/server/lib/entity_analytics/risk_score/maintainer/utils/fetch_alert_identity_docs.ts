/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { isEntityTypeCreatableFromSingleDocument } from '@kbn/entity-store/server';

import { field_maps_field_names_ALERT_ENTITY_ID as ALERT_ENTITY_ID } from '@kbn/security-solution-detection-common';
import type { entity_analytics_types_EntityType as EntityType } from '@kbn/security-solution-entity-analytics-common';
import { RISK_SCORING_REQUEST_TIMEOUT } from '../../constants';
import type { ScopedLogger } from './with_log_context';

/** Bounds each `terms`/`top_hits` request; chunks are sequential to limit in-flight responses. */
export const ALERT_IDENTITY_DOCS_CHUNK_SIZE = 500;

/**
 * Where base scoring read a run's EUIDs from: the `kibana.alert.entity.id` field stored on every
 * alert (`stamped`), or, when some alerts have none, a Painless runtime mapping (`derived`).
 */
export type EntityIdSource = 'stamped' | 'derived';

interface FetchAlertIdentityDocsParams {
  esClient: ElasticsearchClient;
  entityType: EntityType;
  alertsIndex: string;
  alertFilters: QueryDslQueryContainer[];
  /** EUIDs (`entity_id`) that scored in this page but have no entity store record. */
  euids: string[];
  /** Where base scoring read this run's EUIDs from; the alert lookup matches by the same source. */
  entityIdSource: EntityIdSource;
  logger: ScopedLogger;
  abortSignal?: AbortSignal;
}

interface EuidTermsAggBucket {
  key: string;
  latest: {
    hits: {
      hits: Array<{ _source?: Record<string, unknown> }>;
    };
  };
  first_seen: {
    value_as_string?: string;
  };
}

export interface AlertIdentityDoc {
  source: Record<string, unknown>;
  /** Earliest matching alert timestamp; an upper bound on the entity's true first-seen. */
  firstSeen?: string;
}

/** Fetches the latest non-failure alert and window-bounded first-seen per EUID, matching alerts by the same EUID source base scoring used; non-creatable types return no documents. */
export const fetchAlertIdentityDocs = async ({
  esClient,
  entityType,
  alertsIndex,
  alertFilters,
  euids,
  entityIdSource,
  logger,
  abortSignal,
}: FetchAlertIdentityDocsParams): Promise<Map<string, AlertIdentityDoc>> => {
  const result = new Map<string, AlertIdentityDoc>();
  if (euids.length === 0 || !isEntityTypeCreatableFromSingleDocument(entityType)) {
    return result;
  }

  // Keep the identity field and `alertFilters` aligned with base scoring so each bucket
  // legitimately holds its requested EUID. When some alerts have no stamp, base scoring derives the
  // EUID with a Painless runtime mapping, and so does this query.
  // TODO: Reconsider this coupling after elastic/security-team#18624 is resolved.
  const isStamped = entityIdSource === 'stamped';
  const identityField = isStamped ? ALERT_ENTITY_ID : 'entity_id';
  const runtimeMappings = isStamped
    ? {}
    : {
        runtime_mappings: {
          entity_id: euid.painless.getEuidRuntimeMapping(getBuiltInEntityDefinition(entityType)),
        },
      };

  for (const euidsChunk of chunk(euids, ALERT_IDENTITY_DOCS_CHUNK_SIZE)) {
    if (abortSignal?.aborted) {
      logger.info('Representative alert document fetch aborted between chunks');
      return result;
    }

    try {
      const response = await esClient.search(
        {
          index: alertsIndex,
          size: 0,
          ...runtimeMappings,
          query: {
            bool: {
              filter: [...alertFilters, { terms: { [identityField]: euidsChunk } }],
              must_not: [{ term: { 'event.outcome': 'failure' } }],
            },
          },
          aggs: {
            by_entity_id: {
              terms: {
                field: identityField,
                size: euidsChunk.length,
                // The stamped field holds every entity type's EUIDs for an alert (a host and a user
                // alike), so without `include` the same alerts would also open buckets for EUIDs
                // that were not requested. Exact values, not a regex: EUIDs contain `.` and `@`.
                ...(isStamped ? { include: euidsChunk } : {}),
              },
              aggs: {
                latest: {
                  top_hits: {
                    size: 1,
                    sort: [{ '@timestamp': { order: 'desc' } }],
                    // Creation policy does not read these large fields; exclude them to reduce
                    // each bucket's source.
                    _source: {
                      excludes: [
                        'kibana.alert.rule.parameters',
                        'kibana.alert.ancestors',
                        'kibana.alert.original_event',
                        'kibana.alert.rule.execution.*',
                      ],
                    },
                  },
                },
                first_seen: { min: { field: '@timestamp' } },
              },
            },
          },
        },
        { signal: abortSignal, requestTimeout: RISK_SCORING_REQUEST_TIMEOUT }
      );

      const buckets =
        (response.aggregations as { by_entity_id?: { buckets: EuidTermsAggBucket[] } } | undefined)
          ?.by_entity_id?.buckets ?? [];

      for (const bucket of buckets) {
        const source = bucket.latest.hits.hits[0]?._source;
        if (source) {
          result.set(bucket.key, { source, firstSeen: bucket.first_seen.value_as_string });
        }
      }
    } catch (error) {
      logger.warn(
        `Failed to fetch representative alert documents for ${euidsChunk.length} of ` +
          `${euids.length} missing ${entityType} entities: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  return result;
};

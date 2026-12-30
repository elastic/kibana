/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceMapGroupEdgeResponse } from '@kbn/apm-api-shared';
import { ProcessorEvent } from '@kbn/observability-plugin/common';
import { rangeQuery } from '@kbn/observability-plugin/server';
import {
  EVENT_OUTCOME,
  SERVICE_NAME,
  SPAN_DESTINATION_SERVICE_RESOURCE,
  SPAN_DESTINATION_SERVICE_RESPONSE_TIME_COUNT,
} from '../../../common/es_fields/apm';
import { EventOutcome } from '../../../common/event_outcome';
import { environmentQuery } from '../../../common/utils/environment_query';
import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { getDocumentTypeFilterForServiceDestinationStatistics } from '../../lib/helpers/spans/get_is_using_service_destination_metrics';
import { withApmSpan } from '../../utils/with_apm_span';
import type { GroupEdgeCallBucket, GroupEdgeConnectionInput } from './group_edge_stats';
import {
  MAX_GROUP_EDGE_RESOURCES,
  buildGroupEdgeStats,
  selectGroupEdgeConnections,
} from './group_edge_stats';

/** Composite pages read at most. The query matches every service with every resource. */
export const MAX_GROUP_EDGE_PAGES = 5;

interface GroupEdgePairBucket {
  key: { service?: string | number | null; resource?: string | number | null };
  calls?: { value?: number | null };
  successful?: { count?: { value?: number | null } };
  known?: { count?: { value?: number | null } };
}

interface GroupEdgePairAggregate {
  buckets?: GroupEdgePairBucket[];
  after_key?: Record<string, string | number | null>;
}

interface FetchOptions {
  apmEventClient: APMEventClient;
  start: number;
  end: number;
  environment: string;
  serviceNames: string[];
  resources: string[];
}

async function fetchGroupEdgePage({
  apmEventClient,
  start,
  end,
  environment,
  serviceNames,
  resources,
  after,
}: FetchOptions & {
  after?: GroupEdgePairAggregate['after_key'];
}): Promise<GroupEdgePairAggregate | undefined> {
  const response = await apmEventClient.search('get_service_map_group_edge_stats', {
    apm: {
      events: [ProcessorEvent.metric],
    },
    track_total_hits: false,
    size: 0,
    query: {
      bool: {
        filter: [
          ...getDocumentTypeFilterForServiceDestinationStatistics(true),
          ...rangeQuery(start, end),
          ...environmentQuery(environment),
          { terms: { [SERVICE_NAME]: serviceNames } },
          { terms: { [SPAN_DESTINATION_SERVICE_RESOURCE]: resources } },
        ],
      },
    },
    aggs: {
      pairs: {
        composite: {
          size: MAX_GROUP_EDGE_RESOURCES,
          sources: [
            { service: { terms: { field: SERVICE_NAME } } },
            { resource: { terms: { field: SPAN_DESTINATION_SERVICE_RESOURCE } } },
          ],
          ...(after ? { after } : {}),
        },
        aggs: {
          calls: { sum: { field: SPAN_DESTINATION_SERVICE_RESPONSE_TIME_COUNT } },
          successful: {
            filter: { term: { [EVENT_OUTCOME]: EventOutcome.success } },
            aggs: {
              count: { sum: { field: SPAN_DESTINATION_SERVICE_RESPONSE_TIME_COUNT } },
            },
          },
          known: {
            filter: {
              terms: { [EVENT_OUTCOME]: [EventOutcome.success, EventOutcome.failure] },
            },
            aggs: {
              count: { sum: { field: SPAN_DESTINATION_SERVICE_RESPONSE_TIME_COUNT } },
            },
          },
        },
      },
    },
  });

  return (response.aggregations as { pairs?: GroupEdgePairAggregate } | undefined)?.pairs;
}

/**
 * Reads call counts for the source services and destination resources of one
 * group-edge direction. Counts are summed from service-destination metrics, and
 * the failure rate is weighted by those counts. Reads up to {@link MAX_GROUP_EDGE_PAGES}
 * pages, ordered by service. `firstUnreadService` is where it stopped when more were left.
 */
async function fetchGroupEdgeBuckets(
  options: FetchOptions
): Promise<{ buckets: GroupEdgeCallBucket[]; firstUnreadService?: string }> {
  const buckets: GroupEdgeCallBucket[] = [];
  let after: GroupEdgePairAggregate['after_key'];

  for (let page = 0; page < MAX_GROUP_EDGE_PAGES; page++) {
    const aggregate = await fetchGroupEdgePage({ ...options, after });
    const pageBuckets = aggregate?.buckets ?? [];

    for (const bucket of pageBuckets) {
      const { service: serviceName, resource } = bucket.key;
      if (typeof serviceName !== 'string' || typeof resource !== 'string') {
        continue;
      }
      buckets.push({
        serviceName,
        resource,
        calls: bucket.calls?.value ?? 0,
        successfulCalls: bucket.successful?.count?.value ?? 0,
        knownOutcomeCalls: bucket.known?.count?.value ?? 0,
      });
    }

    after = aggregate?.after_key;
    if (pageBuckets.length < MAX_GROUP_EDGE_RESOURCES || !after) {
      return { buckets };
    }
  }

  return { buckets, firstUnreadService: String(after?.service ?? '') };
}

export function getServiceMapGroupEdge({
  apmEventClient,
  start,
  end,
  environment,
  connections,
}: {
  apmEventClient: APMEventClient;
  start: number;
  end: number;
  environment: string;
  connections: GroupEdgeConnectionInput[];
}): Promise<ServiceMapGroupEdgeResponse> {
  return withApmSpan('get_service_map_group_edge', async () => {
    const selected = selectGroupEdgeConnections(connections);
    const serviceNames = [
      ...new Set(selected.connections.map((connection) => connection.serviceName)),
    ];
    const resources = [
      ...new Set(selected.connections.flatMap((connection) => connection.resources)),
    ];

    const { buckets, firstUnreadService } =
      serviceNames.length > 0 && resources.length > 0
        ? await fetchGroupEdgeBuckets({
            apmEventClient,
            start,
            end,
            environment,
            serviceNames,
            resources,
          })
        : { buckets: [], firstUnreadService: undefined };

    return buildGroupEdgeStats({
      connections: selected.connections,
      buckets,
      start,
      end,
      totalConnections: selected.totalConnections,
      partial: selected.partial,
      firstUnreadService,
    });
  });
}

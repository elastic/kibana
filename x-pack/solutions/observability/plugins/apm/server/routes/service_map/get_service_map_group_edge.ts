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

function bucketValue(value: number | null | undefined): number {
  return value ?? 0;
}

/**
 * Reads call counts for the source services and destination resources of one
 * group-edge direction. Counts are summed from service-destination metrics, and
 * the failure rate is weighted by those counts. One page of at most
 * {@link MAX_GROUP_EDGE_RESOURCES} pairs. A full page with another key means
 * later pairs were left out.
 */
async function fetchGroupEdgeBuckets({
  apmEventClient,
  start,
  end,
  environment,
  serviceNames,
  resources,
}: FetchOptions): Promise<{ buckets: GroupEdgeCallBucket[]; truncated: boolean }> {
  const size = MAX_GROUP_EDGE_RESOURCES;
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
          size,
          sources: [
            { service: { terms: { field: SERVICE_NAME } } },
            { resource: { terms: { field: SPAN_DESTINATION_SERVICE_RESOURCE } } },
          ],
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

  const aggregate = (response.aggregations as { pairs?: GroupEdgePairAggregate } | undefined)
    ?.pairs;
  const page = aggregate?.buckets ?? [];
  const buckets: GroupEdgeCallBucket[] = [];
  for (const bucket of page) {
    const serviceName = bucket.key.service;
    const resource = bucket.key.resource;
    if (typeof serviceName !== 'string' || typeof resource !== 'string') {
      continue;
    }
    buckets.push({
      serviceName,
      resource,
      calls: bucketValue(bucket.calls?.value),
      successfulCalls: bucketValue(bucket.successful?.count?.value),
      knownOutcomeCalls: bucketValue(bucket.known?.count?.value),
    });
  }

  return { buckets, truncated: page.length >= size && aggregate?.after_key != null };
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

    let buckets: GroupEdgeCallBucket[] = [];
    let truncated = false;
    if (serviceNames.length > 0 && resources.length > 0) {
      const fetched = await fetchGroupEdgeBuckets({
        apmEventClient,
        start,
        end,
        environment,
        serviceNames,
        resources,
      });
      buckets = fetched.buckets;
      truncated = fetched.truncated;
    }

    return buildGroupEdgeStats({
      connections: selected.connections,
      buckets,
      start,
      end,
      totalConnections: selected.totalConnections,
      partial: selected.partial || truncated,
    });
  });
}

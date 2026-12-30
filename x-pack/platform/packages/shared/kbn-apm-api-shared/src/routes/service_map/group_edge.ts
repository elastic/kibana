/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema } from '@kbn/zod/v4';
import { environmentSchema } from '@kbn/apm-types';
import { MAX_SERVICE_NAME_LENGTH } from '../../constants';
import { defineRoute } from '../types';
import { rangeSchema } from '../../default_api_types';
import { MAX_RESOURCE_LENGTH } from './connection_params';

/** Connections of one direction sent to the group-edge stats route. */
export const MAX_GROUP_EDGE_CONNECTIONS = 500;
/** Destination resources kept per connection. Same cap as a single edge. */
export const MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION = 100;

const resourceSchema = lazySchema(() => z.string().min(1).max(MAX_RESOURCE_LENGTH));

export interface GroupEdgeConnectionStats {
  /** Position of the connection in the request. */
  index: number;
  /** Span count over the requested range. */
  calls: number;
  /** Calls per minute. */
  throughput: number;
  /** Failed calls divided by calls with a known outcome. Null when none have one. */
  failureRate: number | null;
}

export interface GroupEdgeSummary {
  calls: number;
  throughput: number;
  failureRate: number | null;
}

export interface ServiceMapGroupEdgeResponse {
  /** True when a cap dropped connections, resources, or metric buckets. */
  partial: boolean;
  /** Connections in the request, before the caps. */
  totalConnections: number;
  /** Connections the summary and `stats` include. The others are unknown, not idle. */
  coveredConnections: number;
  summary: GroupEdgeSummary;
  stats: GroupEdgeConnectionStats[];
}

export const serviceMapGroupEdgeRoute = defineRoute<ServiceMapGroupEdgeResponse>()({
  endpoint: 'POST /internal/apm/service-map/group_edge',
  params: lazySchema(() =>
    z.object({
      query: environmentSchema.merge(rangeSchema),
      // Node ids are not sent: the id of a resource group lists every caller, so repeating it per
      // connection can pass the HTTP payload limit. The stats refer to a connection by position.
      body: z.object({
        connections: z
          .array(
            z.object({
              serviceName: z.string().min(1).max(MAX_SERVICE_NAME_LENGTH),
              resources: z
                .array(resourceSchema)
                .min(1)
                .max(MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION),
            })
          )
          .max(MAX_GROUP_EDGE_CONNECTIONS),
      }),
    })
  ),
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema } from '@kbn/zod/v4';
import type { NodeStats } from '@kbn/apm-types';
import { environmentSchema, latencyAggregationTypeSchema } from '@kbn/apm-types';
import { MAX_SERVICE_NAME_LENGTH } from '../../constants';
import { defineRoute } from '../types';
import { rangeSchema, offsetSchema } from '../../default_api_types';
import { connectionDependenciesSchema } from './connection_params';

/** Sources of one dependency query. A group edge sends one name per member service. */
export const MAX_DEPENDENCY_SERVICE_NAMES = 100;

export interface ServiceMapServiceDependencyInfoResponse {
  currentPeriod: NodeStats;
  previousPeriod: NodeStats | undefined;
}

export const serviceMapDependencyNodeRoute = defineRoute<ServiceMapServiceDependencyInfoResponse>()(
  {
    endpoint: 'GET /internal/apm/service-map/dependency',
    params: lazySchema(() =>
      z.object({
        query: z
          .object({
            dependencies: connectionDependenciesSchema,
          })
          .merge(
            z
              .object({
                sourceServiceName: z.string(),
                // Several sources of one group edge. Used instead of `sourceServiceName`.
                serviceNames: z
                  .array(z.string().min(1).max(MAX_SERVICE_NAME_LENGTH))
                  .max(MAX_DEPENDENCY_SERVICE_NAMES),
              })
              .partial()
          )
          .merge(z.object({ latencyAggregationType: latencyAggregationTypeSchema }).partial())
          .merge(environmentSchema)
          .merge(rangeSchema)
          .merge(offsetSchema),
      })
    ),
  }
);

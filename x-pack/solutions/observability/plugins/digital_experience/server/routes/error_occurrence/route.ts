/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { getBackendTraceIndices, getBackendTracesOfRequests } from '../../lib/otel/backend_spans';
import type { JsErrorOccurrenceResponse } from '../../../common/types/errors';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  documentFilteredApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { onCluster } from '../network/otel/with_backend_spans';
import { getErrorOccurrence, isValidCursor } from './get_error_occurrence';

export const APPLICATION_ERROR_OCCURRENCE_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/errors/{fingerprint}/occurrence';

export const errorOccurrenceRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_ERROR_OCCURRENCE_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    documentFilteredApplicationTabRouteParams.extend({
      path: documentFilteredApplicationTabRouteParams.shape.path.extend({
        fingerprint: z
          .string()
          .max(64)
          .regex(/^[0-9a-f]{64}$/),
      }),
      query: documentFilteredApplicationTabRouteParams.shape.query
        .safeExtend({
          direction: z.enum(['first', 'latest', 'previous', 'next']),
          cursor: z.string().max(128).refine(isValidCursor).optional(),
        })
        .refine(
          ({ direction, cursor }) => direction === 'first' || direction === 'latest' || !!cursor,
          {
            message: 'Previous and next require a cursor',
            path: ['cursor'],
          }
        ),
    })
  ),
  handler: async (resources): Promise<JsErrorOccurrenceResponse> => {
    const search = await toApplicationSearch(resources);
    const result = await getErrorOccurrence(
      search,
      resources.params.path.fingerprint,
      resources.params.query
    );
    const { occurrence } = result;
    if (!occurrence?.traceId) return result;
    const { traceId, timestamp, cluster } = occurrence;
    const traces = await getBackendTracesOfRequests({
      esClient: search.esClient,
      logger: resources.logger,
      getBackendIndices: async () => {
        const indices = await getBackendTraceIndices(
          resources.plugins.apmDataAccess,
          (await resources.context.core).savedObjects.client
        );
        // An occurrence read from a remote cluster was traced there, so its spans are too.
        return cluster ? onCluster(indices, cluster) : indices;
      },
      requests: [{ traceId, startTime: timestamp, durationMs: 0 }],
      description: 'the error trace',
      cluster,
    });
    const backend = traces?.get(traceId);
    return backend
      ? {
          ...result,
          occurrence: {
            ...occurrence,
            backendSpanCount: backend.spanCount,
            openableInApm: backend.openableInApm,
            traceIndices: backend.traceIndices,
          },
        }
      : result;
  },
});

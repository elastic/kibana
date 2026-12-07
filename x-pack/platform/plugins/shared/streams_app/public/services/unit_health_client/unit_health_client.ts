/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isHttpFetchError } from '@kbn/server-route-repository-client';
import type { StreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import type { StreamsUnit } from '@kbn/streams-schema';

// `as const` keeps the literal type, which the route repository client uses to type the call.
const UNIT_HEALTH_ENDPOINT = 'GET /internal/streams/unit/{id}/_health' as const;

export type UnitLiveness = StreamsUnit.HealthResponse['liveness'];

export interface UnitHealthClient {
  /**
   * The liveness of the unit, or null when the unit was never saved (a 404). Rejects for any other
   * failure, and when the signal aborts.
   */
  fetchHealth: (options: { signal: AbortSignal }) => Promise<UnitLiveness | null>;
}

export const isNotFoundError = (error: unknown): boolean =>
  isHttpFetchError(error) && error.body?.statusCode === 404;

export const createUnitHealthClient = ({
  streamsRepositoryClient,
  unitId,
}: {
  streamsRepositoryClient: StreamsRepositoryClient;
  unitId: string;
}): UnitHealthClient => ({
  fetchHealth: async ({ signal }) => {
    try {
      const { liveness } = await streamsRepositoryClient.fetch(UNIT_HEALTH_ENDPOINT, {
        params: { path: { id: unitId } },
        signal,
      });
      return liveness;
    } catch (error) {
      if (!signal.aborted && isNotFoundError(error)) {
        return null;
      }
      throw error;
    }
  },
});

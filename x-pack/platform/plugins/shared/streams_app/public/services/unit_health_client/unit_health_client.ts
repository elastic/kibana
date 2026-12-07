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

/** The liveness of the unit, or `none` when the unit was never saved (a 404). */
export type UnitHealthResult =
  | { kind: 'liveness'; liveness: StreamsUnit.HealthResponse['liveness'] }
  | { kind: 'none' };

export interface UnitHealthClient {
  /** Rejects for any failure except a 404, and rejects when the signal aborts. */
  fetchHealth: (options: { signal: AbortSignal }) => Promise<UnitHealthResult>;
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
      return { kind: 'liveness', liveness };
    } catch (error) {
      if (!signal.aborted && isNotFoundError(error)) {
        return { kind: 'none' };
      }
      throw error;
    }
  },
});

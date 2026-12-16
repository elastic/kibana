/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ListResponse } from '@kbn/entity-inventory-plugin/common';
import type { EntityInventoryApiClient } from '../inventory_api/client';
import { TIMINGS_FIXTURE } from '../application/performance_overlay/__fixtures__/list_diagnostics';
import {
  buildAlertCountsFixture,
  buildListResponseFixture,
  TYPES_RESPONSE_FIXTURE,
} from './inventory_data';

const createAbortError = (): Error => {
  const error = new Error('The request was aborted');
  error.name = 'AbortError';
  return error;
};

export const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) {
    throw createAbortError();
  }
};

/** The response with fixture alert counts when the request asks for them, as the route does. */
export const withRequestedAlertCounts = (
  response: ListResponse,
  { includeAlertCounts }: { includeAlertCounts?: boolean }
): ListResponse =>
  includeAlertCounts
    ? { ...response, alertCounts: buildAlertCountsFixture(response.rows) }
    : response;

/** Client over static fixtures, for tests only; the app reads the routes through the HTTP client. */
export const createFixtureEntityInventoryApiClient = (): EntityInventoryApiClient => ({
  getTypes: async ({ signal }) => {
    throwIfAborted(signal);
    return TYPES_RESPONSE_FIXTURE;
  },
  getEntities: async (type, request, { signal }) => {
    throwIfAborted(signal);
    const response = buildListResponseFixture(type);
    if (!response) {
      throw new Error(`Entity type "${type}" not found`);
    }
    return withRequestedAlertCounts(response, request);
  },
  getFilterValues: async (_body, { signal }) => {
    throwIfAborted(signal);
    return {
      values: [],
      invalidSelections: [],
      truncated: false,
      errors: [],
      timings: TIMINGS_FIXTURE,
    };
  },
  getEntityDetails: async (_type, _request, { signal }) => {
    throwIfAborted(signal);
    return {
      timeseries: {},
      truncated: false,
      queries: [],
      probes: [],
      timings: {
        definitionMs: 0,
        planningMs: 0,
        probesMs: 0,
        queriesMs: 0,
        processingMs: 0,
        totalMs: 0,
      },
      unsupportedMetrics: [],
    };
  },
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetailsResponse, ListResponse } from '@kbn/entity-inventory-plugin/common';
import type {
  ListCallDiagnostics,
  PerformanceRecorder,
} from '../application/performance_overlay/performance_recorder';
import type { EntityInventoryApiClient, EntityInventoryRequestOptions } from './client';

const toListDiagnostics = ({
  queries,
  probes,
  timings,
  truncated,
  rows,
  unavailableColumns,
  alertCountsBySystem,
}: ListResponse): ListCallDiagnostics => ({
  queries,
  probes,
  timings,
  truncated,
  unavailableColumns,
  alertCountsQuery: alertCountsBySystem?.classic.query ?? null,
  alertCountsV2Query: alertCountsBySystem?.v2?.query ?? null,
  rowCount: rows.length,
});

const toDetailsDiagnostics = ({
  queries,
  probes,
  timings,
  truncated,
}: DetailsResponse): ListCallDiagnostics => ({ queries, probes, timings, truncated });

/** The server's total, for a response that reports its `timings`; null for one that does not. */
const getServerMs = (response: unknown): number | null => {
  if (typeof response !== 'object' || response === null || !('timings' in response)) {
    return null;
  }
  const { timings } = response;
  return typeof timings === 'object' &&
    timings !== null &&
    'totalMs' in timings &&
    typeof timings.totalMs === 'number'
    ? timings.totalMs
    : null;
};

/** The sources whose values may be missing, for a response that lists its `errors`. */
const getErrorCount = (response: unknown): number | null => {
  if (typeof response !== 'object' || response === null || !('errors' in response)) {
    return null;
  }
  const { errors } = response;
  return Array.isArray(errors)
    ? errors.filter((error) => error?.kind === 'failed' || error?.kind === 'partial').length
    : null;
};

const toErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Decorates the client so each call is timed into the recorder while `isRecording()` is true;
 * otherwise a call goes straight to the client.
 */
export const withPerformanceRecording = (
  client: EntityInventoryApiClient,
  recorder: PerformanceRecorder,
  isRecording: () => boolean
): EntityInventoryApiClient => {
  const timed = async <T>(
    route: string,
    { signal }: EntityInventoryRequestOptions,
    call: () => Promise<T>,
    toList: (response: T) => ListCallDiagnostics | null,
    toServerMs: (response: T, list: ListCallDiagnostics | null) => number | null = (
      _response,
      list
    ) => list?.timings.totalMs ?? null
  ): Promise<T> => {
    const startedAt = Date.now();
    const start = performance.now();
    try {
      const response = await call();
      const list = toList(response);
      recorder.record({
        route,
        startedAt,
        browserMs: performance.now() - start,
        status: 'ok',
        serverMs: toServerMs(response, list),
        errorMessage: null,
        errorCount: getErrorCount(response),
        list,
      });
      return response;
    } catch (error) {
      // An aborted call is a superseded request, recorded as such rather than as a failure.
      recorder.record({
        route,
        startedAt,
        browserMs: performance.now() - start,
        status: signal?.aborted ? 'aborted' : 'error',
        serverMs: null,
        errorMessage: toErrorMessage(error),
        list: null,
      });
      throw error;
    }
  };

  return {
    getTypes: (options) =>
      isRecording()
        ? timed(
            'types',
            options,
            () => client.getTypes(options),
            () => null
          )
        : client.getTypes(options),
    getEntities: (type, request, options) =>
      isRecording()
        ? timed(
            `${type}/_list`,
            options,
            () => client.getEntities(type, request, options),
            toListDiagnostics
          )
        : client.getEntities(type, request, options),
    getFilterValues: (body, options) =>
      isRecording()
        ? timed(
            `${body.attribute}/_values`,
            options,
            () => client.getFilterValues(body, options),
            () => null,
            getServerMs
          )
        : client.getFilterValues(body, options),
    getEntityDetails: (type, request, options) =>
      isRecording()
        ? timed(
            `${type}/_details`,
            options,
            () => client.getEntityDetails(type, request, options),
            toDetailsDiagnostics
          )
        : client.getEntityDetails(type, request, options),
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as EsErrors } from '@elastic/elasticsearch';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isEsCannotExecuteScriptError } from './identify_es_error';
import { getBulkUpdateStatusCode, getMsearchStatusCode, isClusterBlockException } from './errors';

/**
 * Every reason Task Manager reports Elasticsearch-driven backpressure for. All but `task_run_es_errors`
 * are errors on Task Manager's own requests that make it back off; `task_run_es_errors` only reports it.
 */
export const BACKPRESSURE_REASONS = [
  'cluster_block',
  'too_many_requests',
  'es_unavailable',
  'script_error',
  'msearch_5xx',
  'bulk_5xx',
  'general_error',
  'task_run_es_errors',
] as const;

/** Why Task Manager reports Elasticsearch-driven backpressure: an error that makes it back off (reduce capacity / lengthen the poll interval), or `task_run_es_errors` for task runs failing on Elasticsearch. */
export type BackpressureReason = (typeof BACKPRESSURE_REASONS)[number];

const TASK_RUN_ES_PRESSURE_REASONS: ReadonlySet<BackpressureReason> = new Set([
  'es_unavailable',
  'too_many_requests',
]);

const MAX_CAUSE_DEPTH = 5;

const getEsResponseStatusCode = (error: Error): number | undefined =>
  error instanceof EsErrors.ResponseError ? error.statusCode : undefined;

const isEsTransportUnavailableError = (error: Error): boolean =>
  error instanceof EsErrors.TimeoutError ||
  error instanceof EsErrors.ConnectionError ||
  error instanceof EsErrors.NoLivingConnectionsError;

/** Classifies an error into the backpressure reason it triggers, or `null` if Task Manager would not back off (checked most- to least-specific). */
export function getBackpressureReason(error: Error): BackpressureReason | null {
  if (isClusterBlockException(error)) {
    return 'cluster_block';
  }
  const esResponseStatusCode = getEsResponseStatusCode(error);
  if (
    SavedObjectsErrorHelpers.isTooManyRequestsError(error) ||
    getMsearchStatusCode(error) === 429 ||
    getBulkUpdateStatusCode(error) === 429 ||
    esResponseStatusCode === 429
  ) {
    return 'too_many_requests';
  }
  if (
    SavedObjectsErrorHelpers.isEsUnavailableError(error) ||
    esResponseStatusCode === 503 ||
    isEsTransportUnavailableError(error)
  ) {
    return 'es_unavailable';
  }
  if (isEsCannotExecuteScriptError(error)) {
    return 'script_error';
  }
  const msearchStatusCode = getMsearchStatusCode(error);
  if (msearchStatusCode !== undefined && msearchStatusCode >= 500) {
    return 'msearch_5xx';
  }
  const bulkUpdateStatusCode = getBulkUpdateStatusCode(error);
  if (bulkUpdateStatusCode !== undefined && bulkUpdateStatusCode >= 500) {
    return 'bulk_5xx';
  }
  if (
    SavedObjectsErrorHelpers.isGeneralError(error) ||
    (esResponseStatusCode !== undefined && esResponseStatusCode >= 500)
  ) {
    return 'general_error';
  }
  return null;
}

/** Whether a task run failed because Elasticsearch timed out, was unavailable or rejected the request, checking the error and its `cause` chain. */
export function isTaskRunEsPressureError(error: Error): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth++) {
    const reason = getBackpressureReason(current);
    if (reason !== null && TASK_RUN_ES_PRESSURE_REASONS.has(reason)) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { TrailResolution } from '@kbn/alertzero-common';

const INDEX_NOT_FOUND_TYPE = 'index_not_found_exception';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const numberAt = (value: unknown, key: string): number | undefined => {
  if (!isRecord(value)) return undefined;
  const found = value[key];
  return typeof found === 'number' ? found : undefined;
};

/**
 * The HTTP status of an error, whatever client raised it: an Elasticsearch `ResponseError`
 * (`statusCode`, a getter over `meta.statusCode`), its raw `meta.statusCode`, or a Boom error
 * (`output.statusCode`), in that order.
 */
export const getErrorStatusCode = (error: unknown): number | undefined => {
  if (!isRecord(error)) return undefined;
  return (
    numberAt(error, 'statusCode') ??
    numberAt(error.meta, 'statusCode') ??
    numberAt(error.output, 'statusCode')
  );
};

export const isForbidden = (error: unknown): boolean => getErrorStatusCode(error) === 403;

/**
 * A 404 for a missing index. The Elasticsearch client sets `meta.body.error.type` to
 * `index_not_found_exception` (and copies that type into `message`, see `ResponseError` in
 * `@elastic/transport`), so either names it; any other 404 is not an index problem.
 */
export const isIndexNotFound = (error: unknown): boolean => {
  if (getErrorStatusCode(error) !== 404 || !isRecord(error)) return false;
  const body = isRecord(error.meta) ? error.meta.body : undefined;
  const bodyError = isRecord(body) ? body.error : undefined;
  if (isRecord(bodyError) && bodyError.type === INDEX_NOT_FOUND_TYPE) return true;
  return typeof error.message === 'string' && error.message.includes(INDEX_NOT_FOUND_TYPE);
};

/**
 * What a failed read of a hop the trail cannot do without means for the caller: forbidden (403) or
 * not found (a missing index) is a typed `unavailable` resolution, logged. Any other error is
 * `undefined`, and the caller rethrows it unchanged (the route layer maps it to a 500).
 */
export const unavailableFromReadError = (
  error: unknown,
  what: string,
  logger: Logger
): TrailResolution | undefined => {
  if (isForbidden(error)) {
    logger.warn(`Trail: not allowed to read ${what}: ${error}`);
    return { kind: 'unavailable', reason: 'forbidden' };
  }
  if (isIndexNotFound(error)) {
    logger.warn(`Trail: ${what} does not exist: ${error}`);
    return { kind: 'unavailable', reason: 'not_found' };
  }
  return undefined;
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors, type estypes } from '@elastic/elasticsearch';

const isPartialUpdateBody = (body: unknown): body is estypes.UpdateByQueryResponse =>
  typeof body === 'object' &&
  body !== null &&
  'updated' in body &&
  typeof body.updated === 'number' &&
  body.updated > 0 &&
  'failures' in body &&
  Array.isArray(body.failures) &&
  body.failures.length > 0;

/**
 * Returns the result of an update that changed a part of the alerts, or `undefined` for any other error.
 * Elasticsearch answers such an update with the status of the failure, so the client throws.
 */
export const getPartialUpdateResult = (err: unknown): estypes.UpdateByQueryResponse | undefined =>
  err instanceof errors.ResponseError && isPartialUpdateBody(err.body) ? err.body : undefined;

/** Use in `.catch`: returns the result of a partial update and throws any other error again. */
export const recoverPartialUpdate = (err: unknown): estypes.UpdateByQueryResponse => {
  const partialResult = getPartialUpdateResult(err);
  if (!partialResult) {
    throw err;
  }
  return partialResult;
};

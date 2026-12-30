/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import { isRetryableEsClientError } from '@kbn/core-elasticsearch-server-utils';

/**
 * One step of a state action machine. Same shape as the actions of Core's state action machine
 * runner, which passes the machine's signal so that aborting it cancels the request.
 */
export type Action<R> = (signal?: AbortSignal) => Promise<R>;

/**
 * Failures a machine is expected to handle, returned rather than thrown. Any other error is
 * thrown, and the runner hands it to the machine as a failed result.
 */
export type ExpectedFailure =
  /** A transient Elasticsearch error, or a checkpoint that is not assigned yet. */
  | { readonly type: 'retryable_error'; readonly error: Error }
  | { readonly type: 'index_not_found' };

const isIndexNotFound = (error: Error): boolean =>
  error instanceof esErrors.ResponseError &&
  error.statusCode === 404 &&
  error.body?.error?.type === 'index_not_found_exception';

/** Returns the expected failure an error stands for, or rethrows it. */
export const toExpectedFailure = (error: unknown): ExpectedFailure => {
  if (error instanceof Error && isIndexNotFound(error)) {
    return { type: 'index_not_found' };
  }
  if (error instanceof esErrors.ElasticsearchClientError && isRetryableEsClientError(error)) {
    return { type: 'retryable_error', error };
  }
  throw error;
};

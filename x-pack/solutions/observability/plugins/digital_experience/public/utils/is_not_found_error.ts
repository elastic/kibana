/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IHttpFetchError } from '@kbn/core/public';

/** Whether a failed API request was answered with a 404, as the HTTP client reports it. */
export const isNotFoundError = (error: unknown): boolean =>
  (error as IHttpFetchError | undefined)?.response?.status === 404;

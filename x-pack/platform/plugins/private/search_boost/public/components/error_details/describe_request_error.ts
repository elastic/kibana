/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isHttpFetchError } from '@kbn/core-http-browser';
import type { ErrorDetailsFailure } from './error_details';

const getBodyMessage = (body: unknown): string | undefined =>
  typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string'
    ? body.message
    : undefined;

/** Describes a failed request for the error details: its response's status and the server's message. */
export const describeRequestError = (error: Error, name?: string): ErrorDetailsFailure => {
  if (!isHttpFetchError(error)) {
    return { name, reason: error.message };
  }
  const { response, body } = error;
  return {
    name,
    // Over HTTP/2, responses have no status text, so the code can stand alone.
    status: response ? `${response.status} ${response.statusText}`.trim() : undefined,
    reason: getBodyMessage(body) ?? error.message,
  };
};

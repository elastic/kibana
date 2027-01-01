/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** A fetch that got an HTTP error status, kept so callers can tell a missing file from an outage. */
export class HttpStatusError extends Error {
  constructor(
    public readonly status: number,
    statusText: string,
    /** What the server answered, for callers that read an error code from it; never in the message. */
    public readonly body?: string
  ) {
    super(`${status} ${statusText}`);
    this.name = 'HttpStatusError';
  }
}

/** Whether a fetch failed because the file doesn't exist, rather than because it couldn't be read. */
export const isNotFound = (error: unknown): boolean =>
  error instanceof HttpStatusError && (error.status === 404 || error.status === 410);

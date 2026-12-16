/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The `message` of an HTTP error's response body, which carries the reason the route gave. */
const getBodyMessage = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null || !('body' in error)) {
    return undefined;
  }
  const { body } = error;
  if (typeof body !== 'object' || body === null || !('message' in body)) {
    return undefined;
  }

  return typeof body.message === 'string' && body.message !== '' ? body.message : undefined;
};

/** A failed read's message, for a callout: the route's own reason first, then the error's. */
export const toMessage = (error: unknown): string =>
  getBodyMessage(error) ?? (error instanceof Error ? error.message : String(error));
